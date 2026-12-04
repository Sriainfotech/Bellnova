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
import { DomainEvents, type DomainEvent } from '../../common/events/domain-events';
import {
  documentFacts,
  type EligibilityFact,
  type EligibilityStatus,
  eligibilityStatusOf,
  missingDocumentTypes,
  missingEquipment,
  nextStatus,
  REASON_REQUIRED,
  type ReasonCode,
  reasonText,
  type ReviewDecision,
  type SubjectKind,
  todayIn,
  unresolvedSubmittedDocuments,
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
    private readonly events: DomainEvents,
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
      // "Review started" is a marker on a PENDING partner, not a status (D-08): any change clears it.
      await manager
        .getRepository(PartnerProfile)
        .update(
          { organizationId: ref.id },
          { ...values, reviewStartedAt: null, reviewStartedByUserId: null },
        );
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
  ): Promise<{ id: string; name: string }[]> {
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
    return required.filter((i) => missingIds.has(i.id)).map((i) => ({ id: i.id, name: i.name }));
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
        ...missing.map((item) => `Required equipment not recorded as present: ${item.name}`),
      );
    }
    // Partners and crew: every document they submitted must be verified (prototype rule, D-08).
    if (subject.ref.type !== 'VEHICLE') {
      const unresolved = unresolvedSubmittedDocuments(docs, today).filter(
        (type) => !required.includes(type),
      );
      blockers.push(...unresolved.map((type) => `${type}: submitted document is not verified`));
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

    return this.withEligibilityTracking(
      organizationId,
      this.eligibilityScopeOf(ref),
      actorUserId,
      async (tx) => {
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
            metadata: {
              previousStatus: subject.status,
              status: target,
              actorRoles: await this.actorRoles(tx, actorUserId),
              policyVersion: await this.latestPolicyVersion(tx),
            },
          },
          tx,
        );
        return target;
      },
    );
  }

  /**
   * Marks that a reviewer has started on a PENDING partner (prototype "Under review"). A marker, not a
   * status (D-08): any status change clears it. Calling it again keeps the first reviewer.
   */
  async startReview(
    organizationId: string,
    actorUserId: string,
  ): Promise<{ reviewStartedAt: string; reviewStartedByUserId: string }> {
    await this.assertNoConflictOfInterest(organizationId, actorUserId);
    return this.dataSource.transaction(async (tx) => {
      const subject = await this.resolveSubject(
        tx,
        organizationId,
        { type: 'PARTNER', id: organizationId },
        { lock: true },
      );
      if (subject.status !== 'PENDING') {
        throw new ConflictException(
          `Review can only start while status is PENDING (${subject.status})`,
        );
      }
      const repo = tx.getRepository(PartnerProfile);
      const profile = await repo.findOneOrFail({ where: { organizationId } });
      if (!profile.reviewStartedAt) {
        profile.reviewStartedAt = new Date();
        profile.reviewStartedByUserId = actorUserId;
        await repo.save(profile);
        await this.audit.record(
          {
            action: 'compliance.review_started',
            entityType: 'partner',
            entityId: organizationId,
            organizationId,
            actorUserId,
            metadata: { actorRoles: await this.actorRoles(tx, actorUserId) },
          },
          tx,
        );
      }
      return {
        reviewStartedAt: profile.reviewStartedAt.toISOString(),
        reviewStartedByUserId: profile.reviewStartedByUserId as string,
      };
    });
  }

  /**
   * What a reviewer may do with a subject right now, decided here so the console holds no business
   * logic. APPROVE is listed only when nothing blocks it; the blockers are returned for display.
   */
  async reviewReadiness(
    organizationId: string,
    ref: SubjectRef,
  ): Promise<{
    status: ComplianceStatus;
    allowedDecisions: ReviewDecision[];
    approvalBlockers: string[];
  }> {
    const manager = this.dataSource.manager;
    const subject = await this.resolveSubject(manager, organizationId, ref);
    const decisions: ReviewDecision[] = ['APPROVE', 'RETURN', 'REJECT', 'SUSPEND', 'REINSTATE'];
    const approvalBlockers = nextStatus(subject.status, 'APPROVE')
      ? await this.approvalBlockers(manager, subject)
      : [];
    const allowedDecisions = decisions.filter(
      (d) => nextStatus(subject.status, d) && (d !== 'APPROVE' || approvalBlockers.length === 0),
    );
    return { status: subject.status, allowedDecisions, approvalBlockers };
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
  // Eligibility (one rule set for dispatch and for the console API, contract C-1)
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
    const details = await this.vehicleEligibilityDetails(
      this.dataSource.manager,
      organizationId,
      vehicles,
    );
    const result = new Map<string, Eligibility>();
    for (const [id, detail] of details) result.set(id, toLegacy(detail.facts));
    return result;
  }

  /** Eligibility status and reasons for vehicles of one partner, using the given transaction. */
  async vehicleEligibilityDetails(
    manager: EntityManager,
    organizationId: string,
    vehicles: Vehicle[],
    /** Evaluate as of this day (YYYY-MM-DD) instead of today. Used by the expiry sweep. */
    asOf?: string,
  ): Promise<Map<string, EligibilityDetail>> {
    const result = new Map<string, EligibilityDetail>();
    if (vehicles.length === 0) return result;
    const today = asOf ?? this.today();
    const partner = await this.partnerFacts(manager, organizationId, today);
    const required = await this.requiredDocumentTypes(manager, 'VEHICLE');
    const docs = await manager.getRepository(ComplianceDocument).find({
      where: { organizationId, subjectType: 'VEHICLE', subjectId: In(vehicles.map((v) => v.id)) },
    });

    for (const vehicle of vehicles) {
      const facts: EligibilityFact[] = [...partner];
      if (vehicle.complianceStatus === 'SUSPENDED') {
        facts.push({
          code: 'VEHICLE_BLOCKED',
          subject: 'VEHICLE',
          status: vehicle.complianceStatus,
        });
      } else if (vehicle.complianceStatus !== 'APPROVED') {
        facts.push({
          code: 'VEHICLE_NOT_APPROVED',
          subject: 'VEHICLE',
          status: vehicle.complianceStatus,
        });
      }
      const own = docs.filter((d) => d.subjectId === vehicle.id);
      facts.push(...documentFacts('VEHICLE', required, own, today));
      const equipment = await this.missingVehicleEquipment(
        manager,
        vehicle.id,
        vehicle.serviceCategoryCode,
      );
      facts.push(
        ...equipment.map((item) => ({
          code: 'EQUIPMENT_MISSING' as const,
          subject: 'VEHICLE' as const,
          equipmentItemId: item.id,
          equipmentName: item.name,
        })),
      );
      result.set(vehicle.id, {
        vehicleId: vehicle.id,
        organizationId,
        status: eligibilityStatusOf(vehicle.complianceStatus, facts),
        facts,
      });
    }
    return result;
  }

  /** The eligibility API body (E2.13, E2.14). Never says anything about availability. */
  async eligibilityOfVehicle(
    organizationId: string,
    vehicleId: string,
  ): Promise<EligibilityResult> {
    await this.assertFleetPartner(organizationId);
    const vehicle = await this.dataSource
      .getRepository(Vehicle)
      .findOne({ where: { id: vehicleId, organizationId } });
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    const details = await this.vehicleEligibilityDetails(this.dataSource.manager, organizationId, [
      vehicle,
    ]);
    return toResult(details.get(vehicle.id) as EligibilityDetail);
  }

  async crewEligibility(
    organizationId: string,
    crew: { membershipId: string; status: ComplianceStatus }[],
  ): Promise<Map<string, Eligibility>> {
    const result = new Map<string, Eligibility>();
    if (crew.length === 0) return result;
    const manager = this.dataSource.manager;
    const today = this.today();
    const partner = await this.partnerFacts(manager, organizationId, today);
    const required = await this.requiredDocumentTypes(manager, 'CREW');
    const docs = await manager.getRepository(ComplianceDocument).find({
      where: {
        organizationId,
        subjectType: 'CREW',
        subjectId: In(crew.map((c) => c.membershipId)),
      },
    });
    for (const member of crew) {
      const facts: EligibilityFact[] = [...partner];
      if (member.status !== 'APPROVED') {
        facts.push({ code: 'CREW_NOT_APPROVED', subject: 'CREW', status: member.status });
      }
      const own = docs.filter((d) => d.subjectId === member.membershipId);
      facts.push(...documentFacts('CREW', required, own, today));
      result.set(member.membershipId, toLegacy(facts));
    }
    return result;
  }

  /**
   * Combined live eligibility of vehicle + on-duty driver pairs, used by the
   * dispatch module before every offer and again on acceptance.
   * Keyed by vehicle ID. The driver must still hold an ACTIVE DRIVER_EMT
   * membership of the same fleet partner.
   */
  async dispatchEligibility(
    pairs: { organizationId: string; vehicleId: string; driverMembershipId: string }[],
  ): Promise<Map<string, Eligibility>> {
    const result = new Map<string, Eligibility>();
    if (pairs.length === 0) return result;

    const vehicles = await this.dataSource
      .getRepository(Vehicle)
      .find({ where: { id: In(pairs.map((p) => p.vehicleId)) } });
    const crewRows = await this.dataSource.query<
      {
        membership_id: string;
        organization_id: string;
        membership_status: string;
        is_driver: boolean;
        compliance_status: ComplianceStatus | null;
      }[]
    >(
      `SELECT m.id AS membership_id, m.organization_id, m.status AS membership_status,
              EXISTS (SELECT 1 FROM membership_roles mr JOIN roles r ON r.id = mr.role_id
                       WHERE mr.membership_id = m.id AND r.code = $2) AS is_driver,
              cc.compliance_status
         FROM organization_memberships m
         LEFT JOIN crew_compliance cc ON cc.membership_id = m.id
        WHERE m.id = ANY($1::uuid[])`,
      [pairs.map((p) => p.driverMembershipId), DRIVER_ROLE],
    );

    for (const organizationId of new Set(pairs.map((p) => p.organizationId))) {
      const orgPairs = pairs.filter((p) => p.organizationId === organizationId);
      const orgVehicles = vehicles.filter(
        (v) => v.organizationId === organizationId && orgPairs.some((p) => p.vehicleId === v.id),
      );
      const vehicleResults = await this.vehicleEligibility(organizationId, orgVehicles);
      const crewResults = await this.crewEligibility(
        organizationId,
        orgPairs.map((p) => ({
          membershipId: p.driverMembershipId,
          status:
            crewRows.find((c) => c.membership_id === p.driverMembershipId)?.compliance_status ??
            'DRAFT',
        })),
      );

      for (const pair of orgPairs) {
        const reasons: string[] = [];
        const vehicle = vehicleResults.get(pair.vehicleId);
        if (!vehicle) reasons.push('Vehicle not found for this fleet partner');
        else reasons.push(...vehicle.blockingReasons);

        const crew = crewRows.find((c) => c.membership_id === pair.driverMembershipId);
        if (!crew || crew.organization_id !== organizationId || !crew.is_driver) {
          reasons.push('Driver: not a Driver/EMT of this fleet partner');
        } else {
          if (crew.membership_status !== 'ACTIVE') {
            reasons.push(`Driver: membership is ${crew.membership_status}`);
          }
          const crewResult = crewResults.get(pair.driverMembershipId);
          // Partner reasons are already included via the vehicle; keep driver-specific ones.
          for (const reason of crewResult?.blockingReasons ?? []) {
            if (!reasons.includes(reason)) reasons.push(`Driver: ${reason}`);
          }
        }
        result.set(pair.vehicleId, { eligible: reasons.length === 0, blockingReasons: reasons });
      }
    }
    return result;
  }

  private async partnerFacts(
    manager: EntityManager,
    organizationId: string,
    today: string,
  ): Promise<EligibilityFact[]> {
    const facts: EligibilityFact[] = [];
    const [org] = await manager.query<{ status: string }[]>(
      'SELECT status FROM organizations WHERE id = $1',
      [organizationId],
    );
    if (org?.status !== 'ACTIVE') {
      facts.push({ code: 'PARTNER_ORGANISATION_SUSPENDED', subject: 'PARTNER' });
    }
    const profile = await manager
      .getRepository(PartnerProfile)
      .findOne({ where: { organizationId } });
    if (!profile) {
      facts.push({ code: 'PARTNER_PROFILE_MISSING', subject: 'PARTNER' });
    } else {
      if (profile.complianceStatus !== 'APPROVED') {
        facts.push({
          code: 'PARTNER_NOT_APPROVED',
          subject: 'PARTNER',
          status: profile.complianceStatus,
        });
      }
      const required = await this.requiredDocumentTypes(manager, 'PARTNER');
      const docs = await this.subjectDocuments(manager, organizationId, {
        type: 'PARTNER',
        id: organizationId,
      });
      facts.push(...documentFacts('PARTNER', required, docs, today));
    }
    return facts;
  }

  // ---------------------------------------------------------------------------
  // Tracking eligibility changes (event after commit + audit inside the transaction)
  // ---------------------------------------------------------------------------

  /**
   * Runs `work` in a transaction and, when the work changes the eligibility of any vehicle in `scope`,
   * writes the audit row `compliance.eligibility_changed` inside the same transaction and publishes
   * `vehicle.eligibility_changed` exactly once per change AFTER the commit (a rolled-back change
   * publishes nothing). `ALL` = every vehicle of the organisation (a partner decision).
   */
  async withEligibilityTracking<T>(
    organizationId: string,
    scope: { vehicleIds: string[] } | 'ALL',
    actorUserId: string | null,
    work: (tx: EntityManager) => Promise<T>,
  ): Promise<T> {
    let events: EligibilityChangedEvent[] = [];
    const result = await this.dataSource.transaction(async (tx) => {
      const before = await this.snapshotEligibility(tx, organizationId, scope);
      const outcome = await work(tx);
      const after = await this.snapshotEligibility(tx, organizationId, scope);
      events = await this.recordEligibilityChanges(tx, organizationId, before, after, actorUserId);
      return outcome;
    });
    await this.publishEligibilityChanges(events);
    return result;
  }

  /**
   * For every vehicle whose status differs between `before` and `after`: the audit row
   * `compliance.eligibility_changed` (inside the caller's transaction) and the event to publish
   * after the commit.
   */
  async recordEligibilityChanges(
    tx: EntityManager,
    organizationId: string,
    before: Map<string, EligibilityDetail>,
    after: Map<string, EligibilityDetail>,
    actorUserId: string | null,
  ): Promise<EligibilityChangedEvent[]> {
    const events: EligibilityChangedEvent[] = [];
    for (const [vehicleId, now] of after) {
      const was = before.get(vehicleId);
      if (!was || was.status === now.status) continue;
      await this.audit.record(
        {
          action: 'compliance.eligibility_changed',
          entityType: 'vehicle',
          entityId: vehicleId,
          organizationId,
          actorUserId,
          metadata: {
            from: was.status,
            to: now.status,
            reasons: now.facts.map((f) => f.code),
          },
        },
        tx,
      );
      events.push({
        type: 'vehicle.eligibility_changed',
        vehicleId,
        organizationId,
        from: was.status,
        to: now.status,
        reasons: now.facts.map(publicReason),
        at: new Date().toISOString(),
      });
    }
    return events;
  }

  /** Publish after the transaction committed: a rolled-back change publishes nothing. */
  async publishEligibilityChanges(events: EligibilityChangedEvent[]): Promise<void> {
    for (const event of events) await this.events.publish(event);
  }

  async snapshotEligibility(
    manager: EntityManager,
    organizationId: string,
    scope: { vehicleIds: string[] } | 'ALL',
    asOf?: string,
  ): Promise<Map<string, EligibilityDetail>> {
    const repo = manager.getRepository(Vehicle);
    const vehicles =
      scope === 'ALL'
        ? await repo.find({ where: { organizationId } })
        : scope.vehicleIds.length === 0
          ? []
          : await repo.find({ where: { organizationId, id: In(scope.vehicleIds) } });
    return this.vehicleEligibilityDetails(manager, organizationId, vehicles, asOf);
  }

  /** Which vehicles a decision on this subject can change the eligibility of. */
  eligibilityScopeOf(ref: SubjectRef): { vehicleIds: string[] } | 'ALL' {
    if (ref.type === 'PARTNER') return 'ALL';
    if (ref.type === 'VEHICLE') return { vehicleIds: [ref.id] };
    return { vehicleIds: [] };
  }

  /** Platform roles of the person acting, recorded in audit metadata (rule 6). */
  async actorRoles(manager: EntityManager, userId: string): Promise<string[]> {
    const rows = await manager.query<{ code: string }[]>(
      `SELECT DISTINCT r.code
         FROM organization_memberships m
         JOIN organizations o ON o.id = m.organization_id AND o.type = 'PLATFORM'
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id
        WHERE m.user_id = $1 AND m.status = 'ACTIVE'
        ORDER BY r.code`,
      [userId],
    );
    return rows.map((r) => r.code);
  }

  /** Latest published compliance policy version, or null while none has been published. */
  async latestPolicyVersion(manager: EntityManager): Promise<number | null> {
    const [row] = await manager.query<{ version: number | null }[]>(
      'SELECT max(version) AS version FROM compliance_policy_versions',
    );
    return row?.version ?? null;
  }
}

/** Dispatch and the legacy `blockingReasons` field keep their sentences. */
const toLegacy = (facts: readonly EligibilityFact[]): Eligibility => ({
  eligible: facts.length === 0,
  blockingReasons: facts.map(reasonText),
});

export type EligibilityChangedEvent = Extract<DomainEvent, { type: 'vehicle.eligibility_changed' }>;

export interface EligibilityDetail {
  vehicleId: string;
  organizationId: string;
  status: EligibilityStatus;
  facts: EligibilityFact[];
}

export interface EligibilityReasonView {
  code: ReasonCode;
  subject: SubjectKind;
  documentTypeCode?: string;
  equipmentItemId?: string;
}

export interface EligibilityResult {
  vehicleId: string;
  status: EligibilityStatus;
  reasons: EligibilityReasonView[];
  computedAt: string;
}

/** The machine-readable reason: codes and identifiers only. */
export const publicReason = (fact: EligibilityFact): EligibilityReasonView => ({
  code: fact.code,
  subject: fact.subject,
  ...(fact.documentTypeCode ? { documentTypeCode: fact.documentTypeCode } : {}),
  ...(fact.equipmentItemId ? { equipmentItemId: fact.equipmentItemId } : {}),
});

const toResult = (detail: EligibilityDetail): EligibilityResult => ({
  vehicleId: detail.vehicleId,
  status: detail.status,
  reasons: detail.facts.map(publicReason),
  computedAt: new Date().toISOString(),
});
