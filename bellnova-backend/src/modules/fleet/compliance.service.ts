import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import {
  missingDocumentTypes,
  missingEquipment,
  nextStatus,
  REASON_REQUIRED,
  type ReviewDecision,
  todayIn,
} from './compliance-rules';
import {
  ComplianceDocument,
  type ComplianceStatus,
  CrewCompliance,
  DocumentType,
  PartnerProfile,
  ServiceCategory,
  type SubjectType,
  Vehicle,
  VehicleEquipment,
} from './fleet.entities';

export interface SubjectRef {
  type: SubjectType;
  id: string;
}

export interface ResolvedSubject {
  ref: SubjectRef;
  organizationId: string;
  status: ComplianceStatus;
  /** Only for vehicles. */
  serviceCategoryCode?: string;
}

export interface Eligibility {
  eligible: boolean;
  /** Human-readable reasons, e.g. "VEHICLE_INSURANCE missing or not valid". */
  blockingReasons: string[];
}

const DRIVER_ROLE = 'DRIVER_EMT';

/**
 * Compliance workflow and live dispatch eligibility for partners, vehicles and
 * crew. Rules: compliance-rules.ts and docs/milestones/MILESTONE_2_PLAN.md §3.
 */
@Injectable()
export class ComplianceService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  today(): string {
    return todayIn(this.config.get('COMPLIANCE_TIMEZONE', { infer: true }));
  }

  // ---------------------------------------------------------------------------
  // Subject resolution (always scoped to the organisation from the URL)
  // ---------------------------------------------------------------------------

  /** The organisation must exist, be ACTIVE and be a fleet partner. */
  async assertFleetPartner(organizationId: string, manager?: EntityManager): Promise<void> {
    const rows = await (manager ?? this.dataSource).query<{ type: string; status: string }[]>(
      'SELECT type, status FROM organizations WHERE id = $1',
      [organizationId],
    );
    if (rows.length === 0 || rows[0].type !== 'FLEET_PARTNER') {
      throw new NotFoundException('Fleet partner not found');
    }
  }

  async resolveSubject(
    manager: EntityManager,
    organizationId: string,
    ref: SubjectRef,
    options: { lock?: boolean } = {},
  ): Promise<ResolvedSubject> {
    await this.assertFleetPartner(organizationId, manager);
    const lock = options.lock ? ({ mode: 'pessimistic_write' } as const) : undefined;

    switch (ref.type) {
      case 'PARTNER': {
        if (ref.id !== organizationId) throw new NotFoundException('Subject not found');
        const profile = await manager
          .getRepository(PartnerProfile)
          .findOne({ where: { organizationId }, lock });
        if (!profile) throw new NotFoundException('Partner profile has not been created yet');
        return { ref, organizationId, status: profile.complianceStatus };
      }
      case 'VEHICLE': {
        const vehicle = await manager
          .getRepository(Vehicle)
          .findOne({ where: { id: ref.id, organizationId }, lock });
        if (!vehicle) throw new NotFoundException('Subject not found');
        return {
          ref,
          organizationId,
          status: vehicle.complianceStatus,
          serviceCategoryCode: vehicle.serviceCategoryCode,
        };
      }
      case 'CREW': {
        const crew = await this.ensureCrewRecord(manager, organizationId, ref.id);
        if (lock) {
          await manager.query('SELECT 1 FROM crew_compliance WHERE membership_id = $1 FOR UPDATE', [
            ref.id,
          ]);
        }
        return { ref, organizationId, status: crew.complianceStatus };
      }
    }
  }

  /**
   * A crew subject is an ACTIVE membership of this fleet partner holding the
   * DRIVER_EMT role. Its compliance record is created on first use.
   */
  private async ensureCrewRecord(
    manager: EntityManager,
    organizationId: string,
    membershipId: string,
  ): Promise<CrewCompliance> {
    const rows = await manager.query<unknown[]>(
      `SELECT 1 FROM organization_memberships m
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id AND r.code = $3
        WHERE m.id = $1 AND m.organization_id = $2 AND m.status = 'ACTIVE'`,
      [membershipId, organizationId, DRIVER_ROLE],
    );
    if (rows.length === 0) throw new NotFoundException('Subject not found');

    const repo = manager.getRepository(CrewCompliance);
    await repo
      .createQueryBuilder()
      .insert()
      .values({ membershipId, organizationId, complianceStatus: 'DRAFT' })
      .orIgnore()
      .execute();
    return repo.findOneOrFail({ where: { membershipId } });
  }

  private async setStatus(
    manager: EntityManager,
    ref: SubjectRef,
    status: ComplianceStatus,
    reason: string | null,
  ): Promise<void> {
    const values = { complianceStatus: status, statusReason: reason };
    if (ref.type === 'PARTNER') {
      await manager.getRepository(PartnerProfile).update({ organizationId: ref.id }, values);
    } else if (ref.type === 'VEHICLE') {
      await manager.getRepository(Vehicle).update({ id: ref.id }, values);
    } else {
      await manager.getRepository(CrewCompliance).update({ membershipId: ref.id }, values);
    }
  }

  // ---------------------------------------------------------------------------
  // Requirement checks
  // ---------------------------------------------------------------------------

  async requiredDocumentTypes(manager: EntityManager, subjectType: SubjectType): Promise<string[]> {
    const types = await manager
      .getRepository(DocumentType)
      .find({ where: { subjectType, isRequired: true }, order: { code: 'ASC' } });
    return types.map((t) => t.code);
  }

  private subjectDocuments(manager: EntityManager, organizationId: string, ref: SubjectRef) {
    return manager.getRepository(ComplianceDocument).find({
      where: { organizationId, subjectType: ref.type, subjectId: ref.id },
    });
  }

  private async missingVehicleEquipment(
    manager: EntityManager,
    vehicleId: string,
    serviceCategoryCode: string,
  ): Promise<string[]> {
    const category = await manager.getRepository(ServiceCategory).findOne({
      where: { code: serviceCategoryCode },
      relations: { requiredEquipment: true },
    });
    const required = (category?.requiredEquipment ?? []).filter((i) => i.isActive);
    const recorded = await manager.getRepository(VehicleEquipment).find({ where: { vehicleId } });
    const missingIds = new Set(
      missingEquipment(
        required.map((i) => i.id),
        recorded,
      ),
    );
    return required.filter((i) => missingIds.has(i.id)).map((i) => i.name);
  }

  private async approvalBlockers(
    manager: EntityManager,
    subject: ResolvedSubject,
  ): Promise<string[]> {
    const today = this.today();
    const required = await this.requiredDocumentTypes(manager, subject.ref.type);
    const docs = await this.subjectDocuments(manager, subject.organizationId, subject.ref);
    const blockers = missingDocumentTypes(required, docs, today, 'approval').map(
      (type) => `${type}: no verified, unexpired document`,
    );
    if (subject.ref.type === 'VEHICLE' && subject.serviceCategoryCode) {
      const missing = await this.missingVehicleEquipment(
        manager,
        subject.ref.id,
        subject.serviceCategoryCode,
      );
      blockers.push(
        ...missing.map((name) => `Required equipment not recorded as present: ${name}`),
      );
    }
    return blockers;
  }

  // ---------------------------------------------------------------------------
  // Workflow
  // ---------------------------------------------------------------------------

  /** Owner submits a DRAFT or EXPIRED resource for review. */
  async submit(
    organizationId: string,
    ref: SubjectRef,
    actorUserId: string,
  ): Promise<ComplianceStatus> {
    return this.dataSource.transaction(async (tx) => {
      const subject = await this.resolveSubject(tx, organizationId, ref, { lock: true });
      const target = nextStatus(subject.status, 'SUBMIT');
      if (!target) {
        throw new ConflictException(`Cannot submit while status is ${subject.status}`);
      }
      const required = await this.requiredDocumentTypes(tx, ref.type);
      const docs = await this.subjectDocuments(tx, organizationId, ref);
      const missing = missingDocumentTypes(required, docs, this.today(), 'submission');
      if (missing.length > 0) {
        throw new BadRequestException({
          message: 'Required documents are missing, rejected or expired',
          details: missing,
        });
      }
      await this.setStatus(tx, ref, target, null);
      await this.audit.record(
        {
          action: 'compliance.submitted',
          entityType: ref.type.toLowerCase(),
          entityId: ref.id,
          organizationId,
          actorUserId,
          metadata: { previousStatus: subject.status, status: target },
        },
        tx,
      );
      return target;
    });
  }

  /** Reviewer decision on a resource. */
  async review(
    organizationId: string,
    ref: SubjectRef,
    decision: ReviewDecision,
    reason: string | undefined,
    actorUserId: string,
  ): Promise<ComplianceStatus> {
    if (REASON_REQUIRED.has(decision) && !reason?.trim()) {
      throw new BadRequestException(`A reason is required to ${decision.toLowerCase()}`);
    }
    await this.assertNoConflictOfInterest(organizationId, actorUserId);

    return this.dataSource.transaction(async (tx) => {
      const subject = await this.resolveSubject(tx, organizationId, ref, { lock: true });
      const target = nextStatus(subject.status, decision);
      if (!target) {
        throw new ConflictException(
          `Cannot ${decision.toLowerCase()} while status is ${subject.status}`,
        );
      }
      if (decision === 'APPROVE') {
        const blockers = await this.approvalBlockers(tx, subject);
        if (blockers.length > 0) {
          throw new BadRequestException({
            message: 'Requirements not met for approval',
            details: blockers,
          });
        }
      }
      await this.setStatus(tx, ref, target, reason?.trim() || null);
      await this.audit.record(
        {
          action: `compliance.${decision.toLowerCase()}`,
          entityType: ref.type.toLowerCase(),
          entityId: ref.id,
          organizationId,
          actorUserId,
          reason: reason?.trim() || null,
          metadata: { previousStatus: subject.status, status: target },
        },
        tx,
      );
      return target;
    });
  }

  /** Reviewers may not review an organisation they belong to. */
  async assertNoConflictOfInterest(organizationId: string, actorUserId: string): Promise<void> {
    const rows = await this.dataSource.query<unknown[]>(
      `SELECT 1 FROM organization_memberships
        WHERE organization_id = $1 AND user_id = $2 AND status <> 'REVOKED'`,
      [organizationId, actorUserId],
    );
    if (rows.length > 0) {
      throw new ForbiddenException('You cannot review an organisation you are a member of');
    }
  }

  // ---------------------------------------------------------------------------
  // Live dispatch eligibility
  // ---------------------------------------------------------------------------

  /**
   * Whether each vehicle may be offered for dispatch right now. Computed from
   * current data (never from a cached status) so an expiry takes effect
   * immediately, even before the next expiry sweep.
   */
  async vehicleEligibility(
    organizationId: string,
    vehicles: Vehicle[],
  ): Promise<Map<string, Eligibility>> {
    const result = new Map<string, Eligibility>();
    if (vehicles.length === 0) return result;
    const manager = this.dataSource.manager;
    const today = this.today();
    const partnerBlockers = await this.partnerBlockers(manager, organizationId, today);
    const required = await this.requiredDocumentTypes(manager, 'VEHICLE');
    const docs = await manager.getRepository(ComplianceDocument).find({
      where: { organizationId, subjectType: 'VEHICLE', subjectId: In(vehicles.map((v) => v.id)) },
    });

    for (const vehicle of vehicles) {
      const reasons = [...partnerBlockers];
      if (vehicle.complianceStatus !== 'APPROVED') {
        reasons.push(`Vehicle status is ${vehicle.complianceStatus}`);
      }
      const own = docs.filter((d) => d.subjectId === vehicle.id);
      reasons.push(
        ...missingDocumentTypes(required, own, today, 'approval').map(
          (type) => `${type}: no verified, unexpired document`,
        ),
      );
      const equipment = await this.missingVehicleEquipment(
        manager,
        vehicle.id,
        vehicle.serviceCategoryCode,
      );
      reasons.push(
        ...equipment.map((name) => `Required equipment not recorded as present: ${name}`),
      );
      result.set(vehicle.id, { eligible: reasons.length === 0, blockingReasons: reasons });
    }
    return result;
  }

  async crewEligibility(
    organizationId: string,
    crew: { membershipId: string; status: ComplianceStatus }[],
  ): Promise<Map<string, Eligibility>> {
    const result = new Map<string, Eligibility>();
    if (crew.length === 0) return result;
    const manager = this.dataSource.manager;
    const today = this.today();
    const partnerBlockers = await this.partnerBlockers(manager, organizationId, today);
    const required = await this.requiredDocumentTypes(manager, 'CREW');
    const docs = await manager.getRepository(ComplianceDocument).find({
      where: {
        organizationId,
        subjectType: 'CREW',
        subjectId: In(crew.map((c) => c.membershipId)),
      },
    });
    for (const member of crew) {
      const reasons = [...partnerBlockers];
      if (member.status !== 'APPROVED') reasons.push(`Crew status is ${member.status}`);
      const own = docs.filter((d) => d.subjectId === member.membershipId);
      reasons.push(
        ...missingDocumentTypes(required, own, today, 'approval').map(
          (type) => `${type}: no verified, unexpired document`,
        ),
      );
      result.set(member.membershipId, { eligible: reasons.length === 0, blockingReasons: reasons });
    }
    return result;
  }

  private async partnerBlockers(
    manager: EntityManager,
    organizationId: string,
    today: string,
  ): Promise<string[]> {
    const reasons: string[] = [];
    const [org] = await manager.query<{ status: string }[]>(
      'SELECT status FROM organizations WHERE id = $1',
      [organizationId],
    );
    if (org?.status !== 'ACTIVE') reasons.push('Fleet partner organisation is suspended');
    const profile = await manager
      .getRepository(PartnerProfile)
      .findOne({ where: { organizationId } });
    if (!profile) {
      reasons.push('Partner profile has not been created');
    } else {
      if (profile.complianceStatus !== 'APPROVED') {
        reasons.push(`Partner status is ${profile.complianceStatus}`);
      }
      const required = await this.requiredDocumentTypes(manager, 'PARTNER');
      const docs = await this.subjectDocuments(manager, organizationId, {
        type: 'PARTNER',
        id: organizationId,
      });
      reasons.push(
        ...missingDocumentTypes(required, docs, today, 'approval').map(
          (type) => `Partner ${type}: no verified, unexpired document`,
        ),
      );
    }
    return reasons;
  }
}
