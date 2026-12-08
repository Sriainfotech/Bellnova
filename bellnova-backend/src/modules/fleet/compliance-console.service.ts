import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { maskPhone } from '../users/phone';
import { addDays, stageOf } from './compliance-rules';
import { NOT_SUPERSEDED_SQL } from './expiry.service';
import {
  ComplianceService,
  type EligibilityDetail,
  type EligibilityResult,
} from './compliance.service';
import type { ComplianceListQuery, VehicleListQuery } from './dto/compliance-console.dto';
import { DocumentsService } from './documents.service';
import {
  type ComplianceStatus,
  CompliancePolicyVersion,
  CrewCompliance,
  DocumentType,
  PartnerProfile,
  ServiceCategory,
  type SubjectType,
  Vehicle,
  VehicleEquipment,
} from './fleet.entities';

/** Who is looking. `canReview` = holds platform.compliance.review. */
export interface Viewer {
  userId: string;
  canReview: boolean;
}

/** Escape LIKE wildcards so a search for "50%" does not match everything. */
const likePattern = (q: string): string => `%${q.trim().replace(/[\\%_]/g, '\\$&')}%`;

const iso = (value: Date | string | null): string | null =>
  value === null ? null : new Date(value).toISOString();

/** Stable text for a JSON value (object keys sorted) so two snapshots compare reliably. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : 1,
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

const MAX_COMPUTED = 5000;

/**
 * Read models and the policy versions behind the Admin / Finance Console (Phase 2). No rule lives in
 * the web app: eligibility, allowed decisions and approval blockers are all decided here.
 */
@Injectable()
export class ComplianceConsoleService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly compliance: ComplianceService,
    private readonly documents: DocumentsService,
    private readonly audit: AuditService,
  ) {}

  // --- Dashboard (E2.01) -------------------------------------------------------------

  /** Each count is included only when the caller holds the permission behind it. */
  async summary(permissions: ReadonlySet<string>) {
    const summary: {
      orgsToReview?: number;
      documentsPending?: number;
      crewPending?: number;
      expiringWithin30?: number;
      ineligibleOrBlocked?: number;
    } = {};
    const count = async (sql: string, params: unknown[] = []): Promise<number> => {
      const [row] = await this.dataSource.query<{ n: number }[]>(sql, params);
      return Number(row.n);
    };
    if (permissions.has('platform.compliance.review')) {
      summary.orgsToReview = await count(
        `SELECT count(*)::int AS n FROM partner_profiles WHERE compliance_status = 'PENDING'`,
      );
      summary.documentsPending = await count(
        `SELECT count(*)::int AS n FROM compliance_documents WHERE verification_status = 'PENDING'`,
      );
      summary.crewPending = await count(
        `SELECT count(*)::int AS n FROM crew_compliance WHERE compliance_status = 'PENDING'`,
      );
    }
    if (permissions.has('platform.fleet.read')) {
      const today = this.compliance.today();
      summary.expiringWithin30 = await count(
        `SELECT count(*)::int AS n FROM compliance_documents d
          WHERE d.verification_status = 'VERIFIED' AND d.expiry_date BETWEEN $1::date AND $2::date
            AND ${NOT_SUPERSEDED_SQL}`,
        [today, addDays(today, 30)],
      );
      const vehicles = await this.dataSource.getRepository(Vehicle).find({ take: MAX_COMPUTED });
      const details = await this.eligibilityFor(vehicles);
      summary.ineligibleOrBlocked = [...details.values()].filter(
        (d) => d.status === 'INELIGIBLE' || d.status === 'BLOCKED',
      ).length;
    }
    return summary;
  }

  // --- Partners (E2.03, E2.04) -------------------------------------------------------

  async listPartners(query: ComplianceListQuery) {
    const params: unknown[] = [];
    const where = [`o.type = 'FLEET_PARTNER'`];
    if (query.status) {
      params.push(query.status);
      where.push(`COALESCE(p.compliance_status, 'DRAFT') = $${params.length}`);
    }
    if (query.q?.trim()) {
      params.push(likePattern(query.q));
      where.push(`(o.name ILIKE $${params.length} OR p.legal_name ILIKE $${params.length})`);
    }
    const from = `FROM organizations o LEFT JOIN partner_profiles p ON p.organization_id = o.id
                  WHERE ${where.join(' AND ')}`;
    const [{ n: total }] = await this.dataSource.query<{ n: number }[]>(
      `SELECT count(*)::int AS n ${from}`,
      params,
    );
    const rows = await this.dataSource.query<
      {
        id: string;
        name: string;
        operating_city: string | null;
        status: ComplianceStatus;
        status_reason: string | null;
        review_started_at: Date | null;
        onboarding_source: string;
        updated_at: Date | null;
        vehicle_count: number;
        crew_count: number;
        documents_pending: number;
      }[]
    >(
      `SELECT o.id, o.name, p.operating_city, COALESCE(p.compliance_status, 'DRAFT') AS status,
              p.status_reason, p.review_started_at,
              COALESCE(p.onboarding_source, 'FLEET_PORTAL') AS onboarding_source, p.updated_at,
              (SELECT count(*)::int FROM vehicles v WHERE v.organization_id = o.id) AS vehicle_count,
              (SELECT count(*)::int FROM organization_memberships m
                 JOIN membership_roles mr ON mr.membership_id = m.id
                 JOIN roles r ON r.id = mr.role_id AND r.code = 'DRIVER_EMT'
                WHERE m.organization_id = o.id AND m.status <> 'REVOKED') AS crew_count,
              (SELECT count(*)::int FROM compliance_documents d
                WHERE d.organization_id = o.id AND d.verification_status = 'PENDING') AS documents_pending
         ${from}
        ORDER BY (COALESCE(p.compliance_status, 'DRAFT') = 'PENDING') DESC, o.name ASC, o.id ASC
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      params,
    );
    return {
      items: rows.map((r) => ({
        organizationId: r.id,
        name: r.name,
        operatingCity: r.operating_city,
        status: r.status,
        stage: stageOf(r.status, r.review_started_at, r.status_reason),
        onboardingSource: r.onboarding_source,
        submittedAt: r.status === 'PENDING' ? iso(r.updated_at) : null,
        vehicleCount: r.vehicle_count,
        crewCount: r.crew_count,
        documentsPending: r.documents_pending,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async partnerDetail(organizationId: string, viewer: Viewer) {
    await this.compliance.assertFleetPartner(organizationId);
    const [org] = await this.dataSource.query<{ name: string; status: string }[]>(
      'SELECT name, status FROM organizations WHERE id = $1',
      [organizationId],
    );
    const profile = await this.dataSource
      .getRepository(PartnerProfile)
      .findOne({ where: { organizationId } });
    const conflict = await this.isMember(organizationId, viewer.userId);
    const readiness = profile
      ? await this.compliance.reviewReadiness(organizationId, {
          type: 'PARTNER',
          id: organizationId,
        })
      : null;
    const vehicles = await this.dataSource
      .getRepository(Vehicle)
      .find({ where: { organizationId }, order: { registrationNumber: 'ASC' } });
    const details = await this.eligibilityFor(vehicles);
    const rows = await this.documents.list(organizationId, {
      subjectType: 'PARTNER',
      subjectId: organizationId,
    });
    const mayAct = viewer.canReview && !conflict;
    return {
      organizationId,
      name: org.name,
      organizationStatus: org.status,
      stage: profile
        ? stageOf(profile.complianceStatus, profile.reviewStartedAt, profile.statusReason)
        : 'DRAFT',
      profile: profile
        ? {
            legalName: profile.legalName,
            registeredAddress: profile.registeredAddress,
            operatingCity: profile.operatingCity,
            statusReason: profile.statusReason,
            reviewStartedAt: iso(profile.reviewStartedAt),
            reviewStartedByUserId: profile.reviewStartedByUserId,
            onboardingSource: profile.onboardingSource,
            updatedAt: profile.updatedAt.toISOString(),
          }
        : null,
      review: readiness ? this.reviewState(readiness, viewer, conflict) : null,
      canStartReview: mayAct && profile?.complianceStatus === 'PENDING' && !profile.reviewStartedAt,
      documents: await this.documents.present(rows, viewer.userId),
      vehicles: vehicles.map((v) => ({
        vehicleId: v.id,
        registrationNumber: v.registrationNumber,
        serviceCategory: v.serviceCategoryCode,
        complianceStatus: v.complianceStatus,
        eligibility: details.get(v.id)?.status ?? 'PENDING_REVIEW',
      })),
      history: await this.history(organizationId, 'partner', organizationId),
    };
  }

  // --- Vehicles (E2.11, E2.12, E2.13) --------------------------------------------------

  async listVehicles(query: VehicleListQuery) {
    const params: unknown[] = [];
    const where: string[] = [];
    if (query.q?.trim()) {
      params.push(likePattern(query.q.replace(/[\s-]/g, '')));
      const registration = `$${params.length}`;
      params.push(likePattern(query.q));
      where.push(`(v.registration_number ILIKE ${registration} OR o.name ILIKE $${params.length})`);
    }
    const from = `FROM vehicles v JOIN organizations o ON o.id = v.organization_id
                  ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const order = 'ORDER BY o.name ASC, v.registration_number ASC, v.id ASC';

    let ids: string[];
    let total: number;
    let computed: Map<string, EligibilityDetail> | undefined;
    if (query.eligibility) {
      // Eligibility is computed, not stored, so filter after computing (capped).
      const all = await this.dataSource.query<{ id: string }[]>(
        `SELECT v.id ${from} ${order} LIMIT ${MAX_COMPUTED}`,
        params,
      );
      const vehicles = await this.vehiclesByIds(all.map((r) => r.id));
      const details = await this.eligibilityFor(vehicles);
      const matching = vehicles.filter((v) => details.get(v.id)?.status === query.eligibility);
      total = matching.length;
      ids = matching
        .slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
        .map((v) => v.id);
      computed = details;
    } else {
      const [row] = await this.dataSource.query<{ n: number }[]>(
        `SELECT count(*)::int AS n ${from}`,
        params,
      );
      total = row.n;
      const page = await this.dataSource.query<{ id: string }[]>(
        `SELECT v.id ${from} ${order} LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
        params,
      );
      ids = page.map((r) => r.id);
    }

    const vehicles = await this.vehiclesByIds(ids);
    const details = computed ?? (await this.eligibilityFor(vehicles));
    const orgNames = await this.organizationNames(vehicles.map((v) => v.organizationId));
    const requiredCount = (
      await this.compliance.requiredDocumentTypes(this.dataSource.manager, 'VEHICLE')
    ).length;
    const pending = await this.pendingDocumentCounts('VEHICLE', ids);
    return {
      items: vehicles.map((v) => {
        const facts = details.get(v.id)?.facts ?? [];
        const missing = facts.filter((f) => f.subject === 'VEHICLE' && f.documentTypeCode).length;
        return {
          vehicleId: v.id,
          organizationId: v.organizationId,
          organizationName: orgNames.get(v.organizationId) ?? '',
          registrationNumber: v.registrationNumber,
          serviceCategory: v.serviceCategoryCode,
          complianceStatus: v.complianceStatus,
          eligibility: details.get(v.id)?.status ?? 'PENDING_REVIEW',
          documentsRequired: requiredCount,
          documentsVerified: Math.max(0, requiredCount - missing),
          documentsPending: pending.get(v.id) ?? 0,
        };
      }),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async vehicleDetail(vehicleId: string, viewer: Viewer) {
    const vehicle = await this.dataSource
      .getRepository(Vehicle)
      .findOne({ where: { id: vehicleId } });
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    const organizationId = vehicle.organizationId;
    const orgName = (await this.organizationNames([organizationId])).get(organizationId) ?? '';
    const conflict = await this.isMember(organizationId, viewer.userId);
    const readiness = await this.compliance.reviewReadiness(organizationId, {
      type: 'VEHICLE',
      id: vehicleId,
    });
    const rows = await this.documents.list(organizationId, {
      subjectType: 'VEHICLE',
      subjectId: vehicleId,
    });
    const category = await this.dataSource.getRepository(ServiceCategory).findOne({
      where: { code: vehicle.serviceCategoryCode },
      relations: { requiredEquipment: true },
    });
    const recorded = await this.dataSource
      .getRepository(VehicleEquipment)
      .find({ where: { vehicleId } });
    return {
      vehicle: {
        vehicleId,
        organizationId,
        organizationName: orgName,
        registrationNumber: vehicle.registrationNumber,
        serviceCategory: vehicle.serviceCategoryCode,
        make: vehicle.make,
        model: vehicle.model,
        manufactureYear: vehicle.manufactureYear,
        complianceStatus: vehicle.complianceStatus,
        statusReason: vehicle.statusReason,
      },
      documents: await this.documents.present(rows, viewer.userId),
      equipment: (category?.requiredEquipment ?? [])
        .filter((i) => i.isActive)
        .map((i) => ({
          equipmentItemId: i.id,
          name: i.name,
          isPresent: recorded.some((r) => r.equipmentItemId === i.id && r.isPresent),
        })),
      crew: await this.crewOf(organizationId),
      eligibility: await this.compliance.eligibilityOfVehicle(organizationId, vehicleId),
      review: this.reviewState(readiness, viewer, conflict),
      history: await this.history(organizationId, 'vehicle', vehicleId),
    };
  }

  /** E2.13: platform scope. The vehicle decides the organisation, never the caller. */
  async eligibilityOfAnyVehicle(vehicleId: string): Promise<EligibilityResult> {
    const vehicle = await this.dataSource
      .getRepository(Vehicle)
      .findOne({ where: { id: vehicleId } });
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    return this.compliance.eligibilityOfVehicle(vehicle.organizationId, vehicleId);
  }

  // --- Crew (E2.15, E2.16) -------------------------------------------------------------

  async listCrew(query: ComplianceListQuery) {
    const params: unknown[] = [];
    const where = [
      `m.status <> 'REVOKED'`,
      `EXISTS (SELECT 1 FROM membership_roles mr JOIN roles r ON r.id = mr.role_id
               WHERE mr.membership_id = m.id AND r.code = 'DRIVER_EMT')`,
    ];
    if (query.status) {
      params.push(query.status);
      where.push(`COALESCE(cc.compliance_status, 'DRAFT') = $${params.length}`);
    }
    if (query.q?.trim()) {
      params.push(likePattern(query.q));
      where.push(`(u.display_name ILIKE $${params.length} OR o.name ILIKE $${params.length})`);
    }
    const from = `FROM organization_memberships m
                  JOIN organizations o ON o.id = m.organization_id AND o.type = 'FLEET_PARTNER'
                  JOIN users u ON u.id = m.user_id
                  LEFT JOIN crew_compliance cc ON cc.membership_id = m.id
                  WHERE ${where.join(' AND ')}`;
    const [{ n: total }] = await this.dataSource.query<{ n: number }[]>(
      `SELECT count(*)::int AS n ${from}`,
      params,
    );
    const count = (status: string) =>
      `(SELECT count(*)::int FROM compliance_documents d WHERE d.subject_type = 'CREW'
          AND d.subject_id = m.id AND d.verification_status = '${status}')`;
    const rows = await this.dataSource.query<
      {
        membership_id: string;
        organization_id: string;
        organization_name: string;
        display_name: string | null;
        phone_e164: string;
        status: ComplianceStatus;
        verified: number;
        pending: number;
        rejected: number;
      }[]
    >(
      `SELECT m.id AS membership_id, m.organization_id, o.name AS organization_name, u.display_name,
              u.phone_e164, COALESCE(cc.compliance_status, 'DRAFT') AS status,
              ${count('VERIFIED')} AS verified, ${count('PENDING')} AS pending,
              ${count('REJECTED')} AS rejected
         ${from}
        ORDER BY (COALESCE(cc.compliance_status, 'DRAFT') = 'PENDING') DESC,
                 u.display_name ASC NULLS LAST, m.id ASC
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      params,
    );
    return {
      items: rows.map((r) => ({
        membershipId: r.membership_id,
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        displayName: r.display_name,
        phone: maskPhone(r.phone_e164),
        complianceStatus: r.status,
        credentialsVerified: r.verified,
        credentialsPending: r.pending,
        credentialsRejected: r.rejected,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async crewDetail(membershipId: string, viewer: Viewer) {
    const [member] = await this.dataSource.query<
      {
        organization_id: string;
        organization_name: string;
        display_name: string | null;
        phone_e164: string;
        membership_status: string;
      }[]
    >(
      `SELECT m.organization_id, o.name AS organization_name, u.display_name, u.phone_e164,
              m.status AS membership_status
         FROM organization_memberships m
         JOIN organizations o ON o.id = m.organization_id AND o.type = 'FLEET_PARTNER'
         JOIN users u ON u.id = m.user_id
        WHERE m.id = $1
          AND EXISTS (SELECT 1 FROM membership_roles mr JOIN roles r ON r.id = mr.role_id
                       WHERE mr.membership_id = m.id AND r.code = 'DRIVER_EMT')`,
      [membershipId],
    );
    if (!member) throw new NotFoundException('Crew member not found');
    const organizationId = member.organization_id;
    const crew = await this.dataSource
      .getRepository(CrewCompliance)
      .findOne({ where: { membershipId } });
    // A member who has never started has no record yet; a read must not create one.
    const readiness = crew
      ? await this.compliance.reviewReadiness(organizationId, { type: 'CREW', id: membershipId })
      : { status: 'DRAFT' as ComplianceStatus, allowedDecisions: [], approvalBlockers: [] };
    const rows = await this.documents.list(organizationId, {
      subjectType: 'CREW',
      subjectId: membershipId,
    });
    return {
      member: {
        membershipId,
        organizationId,
        organizationName: member.organization_name,
        displayName: member.display_name,
        phone: maskPhone(member.phone_e164),
        membershipStatus: member.membership_status,
        statusReason: crew?.statusReason ?? null,
      },
      credentials: await this.documents.present(rows, viewer.userId),
      review: this.reviewState(
        readiness,
        viewer,
        await this.isMember(organizationId, viewer.userId),
      ),
      history: await this.history(organizationId, 'crew', membershipId),
    };
  }

  // --- Policy versions (E2.22, E2.23) --------------------------------------------------

  async policyVersions() {
    const rows = await this.dataSource
      .getRepository(CompliancePolicyVersion)
      .find({ order: { version: 'DESC' }, take: 50 });
    const latest = rows[0];
    const current = await this.currentSnapshot(this.dataSource.manager);
    const summary = (r: CompliancePolicyVersion) => ({
      version: r.version,
      publishedAt: r.publishedAt.toISOString(),
      reason: r.reason,
      publishedByUserId: r.publishedByUserId,
    });
    return {
      current: latest ? summary(latest) : null,
      dirty: !latest || canonical(latest.snapshot) !== canonical(current),
      versions: rows.map(summary),
    };
  }

  /** Publishes the live requirements as the next version. Applies to new reviews only. */
  async publishPolicy(reason: string, actorUserId: string): Promise<{ version: number }> {
    if (!reason?.trim()) throw new BadRequestException('A reason is required to publish');
    return this.dataSource.transaction(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('compliance_policy_versions'))`);
      const repo = tx.getRepository(CompliancePolicyVersion);
      const [latest] = await repo.find({ order: { version: 'DESC' }, take: 1 });
      const snapshot = await this.currentSnapshot(tx);
      if (latest && canonical(latest.snapshot) === canonical(snapshot)) {
        throw new ConflictException(`Nothing has changed since version ${latest.version}`);
      }
      const version = (latest?.version ?? 0) + 1;
      await repo.save(
        repo.create({ version, snapshot, reason: reason.trim(), publishedByUserId: actorUserId }),
      );
      await this.audit.record(
        {
          action: 'compliance.policy_published',
          entityType: 'compliance_policy',
          entityId: String(version),
          actorUserId,
          reason: reason.trim(),
          metadata: {
            version,
            previousVersion: latest?.version ?? null,
            actorRoles: await this.compliance.actorRoles(tx, actorUserId),
          },
        },
        tx,
      );
      return { version };
    });
  }

  /** The requirements in force: required document types and the equipment each category needs. */
  private async currentSnapshot(manager: EntityManager): Promise<Record<string, unknown>> {
    const types = await manager.getRepository(DocumentType).find({ order: { code: 'ASC' } });
    const categories = await manager
      .getRepository(ServiceCategory)
      .find({ relations: { requiredEquipment: true }, order: { code: 'ASC' } });
    return {
      documentTypes: types.map((t) => ({
        code: t.code,
        subjectType: t.subjectType,
        isRequired: t.isRequired,
        requiresExpiry: t.requiresExpiry,
      })),
      equipmentByCategory: categories.map((c) => ({
        categoryCode: c.code,
        equipmentItemIds: c.requiredEquipment
          .filter((i) => i.isActive)
          .map((i) => i.id)
          .sort(),
      })),
    };
  }

  // --- helpers -------------------------------------------------------------------------

  private reviewState(
    readiness: { status: ComplianceStatus; allowedDecisions: string[]; approvalBlockers: string[] },
    viewer: Viewer,
    conflictOfInterest: boolean,
  ) {
    const mayDecide = viewer.canReview && !conflictOfInterest;
    return {
      status: readiness.status,
      allowedDecisions: mayDecide ? readiness.allowedDecisions : [],
      approvalBlockers: readiness.approvalBlockers,
      conflictOfInterest,
    };
  }

  private async isMember(organizationId: string, userId: string): Promise<boolean> {
    const rows = await this.dataSource.query<unknown[]>(
      `SELECT 1 FROM organization_memberships
        WHERE organization_id = $1 AND user_id = $2 AND status <> 'REVOKED'`,
      [organizationId, userId],
    );
    return rows.length > 0;
  }

  private async vehiclesByIds(ids: string[]): Promise<Vehicle[]> {
    if (ids.length === 0) return [];
    const found = await this.dataSource.getRepository(Vehicle).find({ where: { id: In(ids) } });
    const byId = new Map(found.map((v) => [v.id, v]));
    return ids.flatMap((id) => (byId.has(id) ? [byId.get(id) as Vehicle] : []));
  }

  /**
   * Live eligibility of every vehicle (up to 5,000) for the analytics views (N-01, N-03). Computed from current
   * data, never from a stored status. Says nothing about availability (rule 2). It runs the same per-vehicle
   * evaluation as the vehicle list, so its cost grows with the fleet (known gap G-18).
   */
  async liveEligibility(): Promise<
    { vehicleId: string; organizationId: string; categoryCode: string; status: string }[]
  > {
    const vehicles = await this.dataSource.getRepository(Vehicle).find({ take: MAX_COMPUTED });
    const details = await this.eligibilityFor(vehicles);
    return vehicles.map((v) => ({
      vehicleId: v.id,
      organizationId: v.organizationId,
      categoryCode: v.serviceCategoryCode,
      status: details.get(v.id)?.status ?? 'INELIGIBLE',
    }));
  }

  /** Eligibility for vehicles of any number of partners, one partner at a time. */
  private async eligibilityFor(vehicles: Vehicle[]): Promise<Map<string, EligibilityDetail>> {
    const result = new Map<string, EligibilityDetail>();
    const byOrganization = new Map<string, Vehicle[]>();
    for (const v of vehicles) {
      byOrganization.set(v.organizationId, [...(byOrganization.get(v.organizationId) ?? []), v]);
    }
    for (const [organizationId, own] of byOrganization) {
      const details = await this.compliance.vehicleEligibilityDetails(
        this.dataSource.manager,
        organizationId,
        own,
      );
      for (const [id, detail] of details) result.set(id, detail);
    }
    return result;
  }

  private async organizationNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.dataSource.query<{ id: string; name: string }[]>(
      'SELECT id, name FROM organizations WHERE id = ANY($1::uuid[])',
      [[...new Set(ids)]],
    );
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async pendingDocumentCounts(
    subjectType: SubjectType,
    ids: string[],
  ): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const rows = await this.dataSource.query<{ subject_id: string; n: number }[]>(
      `SELECT subject_id, count(*)::int AS n FROM compliance_documents
        WHERE subject_type = $1 AND subject_id = ANY($2::uuid[]) AND verification_status = 'PENDING'
        GROUP BY subject_id`,
      [subjectType, ids],
    );
    return new Map(rows.map((r) => [r.subject_id, r.n]));
  }

  private async crewOf(organizationId: string) {
    const rows = await this.dataSource.query<
      { membership_id: string; display_name: string | null; status: ComplianceStatus }[]
    >(
      `SELECT m.id AS membership_id, u.display_name, COALESCE(cc.compliance_status, 'DRAFT') AS status
         FROM organization_memberships m
         JOIN users u ON u.id = m.user_id
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id AND r.code = 'DRIVER_EMT'
         LEFT JOIN crew_compliance cc ON cc.membership_id = m.id
        WHERE m.organization_id = $1 AND m.status <> 'REVOKED'
        ORDER BY u.display_name NULLS LAST, m.id`,
      [organizationId],
    );
    return rows.map((r) => ({
      membershipId: r.membership_id,
      displayName: r.display_name,
      complianceStatus: r.status,
    }));
  }

  /** Status history, from the append-only audit log (newest first). */
  private async history(organizationId: string, entityType: string, entityId: string) {
    const rows = await this.dataSource.query<
      {
        occurred_at: Date;
        action: string;
        actor_user_id: string | null;
        reason: string | null;
        from_status: string | null;
        to_status: string | null;
      }[]
    >(
      `SELECT occurred_at, action, actor_user_id, reason,
              COALESCE(metadata->>'previousStatus', metadata->>'from') AS from_status,
              COALESCE(metadata->>'status', metadata->>'to') AS to_status
         FROM audit_logs
        WHERE organization_id = $1 AND entity_type = $2 AND entity_id = $3
          AND action LIKE 'compliance.%'
        ORDER BY sequence DESC
        LIMIT 50`,
      [organizationId, entityType, entityId],
    );
    return rows.map((r) => ({
      at: new Date(r.occurred_at).toISOString(),
      action: r.action,
      actorUserId: r.actor_user_id,
      reason: r.reason,
      from: r.from_status,
      to: r.to_status,
    }));
  }
}
