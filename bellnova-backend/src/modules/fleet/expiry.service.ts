import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { JobRunner, type JobRun } from '../../common/jobs/job-runner';
import { AuditService } from '../audit/audit.service';
import {
  ComplianceService,
  type EligibilityChangedEvent,
  type EligibilityDetail,
} from './compliance.service';
import { addDays } from './compliance-rules';
import type { SubjectType } from './fleet.entities';

export interface SweepResult {
  today: string;
  expired: { subjectType: SubjectType; subjectId: string; organizationId: string }[];
  /** True when another instance held the job lock: nothing was done here. */
  skipped: boolean;
  run: JobRun;
}

export const EXPIRY_SWEEP_JOB = 'compliance.expiry-sweep';

/**
 * A verified document that a later-expiring (or never-expiring) verified document of the same kind replaces
 * is not worth a reminder. Used by the expiry list and by the dashboard count so the two always agree.
 */
export const NOT_SUPERSEDED_SQL = `NOT EXISTS (
  SELECT 1 FROM compliance_documents n
   WHERE n.organization_id = d.organization_id AND n.subject_type = d.subject_type
     AND n.subject_id = d.subject_id AND n.document_type_code = d.document_type_code
     AND n.verification_status = 'VERIFIED' AND n.id <> d.id
     AND (n.expiry_date IS NULL OR n.expiry_date > d.expiry_date))`;

export interface Renewal {
  documentId: string;
  organizationId: string;
  organizationName: string;
  subjectType: SubjectType;
  subjectId: string;
  documentType: string;
  currentExpiry: string;
  renewalExpiry: string | null;
  submittedAt: string;
}

export interface ExpiringDocument {
  documentId: string;
  organizationId: string;
  organizationName: string;
  subjectType: SubjectType;
  subjectId: string;
  documentType: string;
  expiryDate: string;
  daysRemaining: number;
}

/** For each subject type: the table holding its status and the column of its ID. */
const SUBJECT_TABLES: Record<SubjectType, { table: string; idColumn: string }> = {
  PARTNER: { table: 'partner_profiles', idColumn: 'organization_id' },
  VEHICLE: { table: 'vehicles', idColumn: 'id' },
  CREW: { table: 'crew_compliance', idColumn: 'membership_id' },
};

/**
 * Moves APPROVED resources to EXPIRED when a required document is no longer
 * valid (DRD §4.1 "Expired"). Dispatch eligibility is always computed live, so
 * the sweep keeps stored statuses and dashboards accurate; it is not the only
 * safeguard.
 */
@Injectable()
export class ExpiryService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ExpiryService.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly compliance: ComplianceService,
    private readonly audit: AuditService,
    private readonly jobs: JobRunner,
  ) {}

  onApplicationBootstrap(): void {
    const minutes = this.config.get('COMPLIANCE_EXPIRY_SWEEP_INTERVAL_MINUTES', { infer: true });
    if (minutes <= 0) return;
    this.timer = setInterval(() => {
      this.sweep(null).catch((error: unknown) =>
        this.logger.error(
          `Expiry sweep failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        ),
      );
    }, minutes * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * `actorUserId` null = scheduled system run. Runs on one instance at a time and leaves a `job_runs` row
   * (E3.03); a run that finds the lock taken reports `skipped` instead of doing the work twice.
   */
  async sweep(actorUserId: string | null): Promise<SweepResult> {
    const today = this.compliance.today();
    let events: EligibilityChangedEvent[] = [];
    const result = await this.jobs.run(
      EXPIRY_SWEEP_JOB,
      actorUserId === null ? 'SCHEDULED' : 'MANUAL',
      async () => {
        const outcome = await this.performSweep(actorUserId, today);
        events = outcome.events;
        return {
          value: outcome.expired,
          summary: {
            evaluatedOn: today,
            expiredSubjects: outcome.expired.length,
            eligibilityChanges: outcome.events.length,
          },
        };
      },
    );
    // Published after the transaction committed, so a rolled-back sweep publishes nothing.
    await this.compliance.publishEligibilityChanges(events);
    return {
      today,
      expired: result.skipped ? [] : result.value,
      skipped: result.skipped,
      run: result.run,
    };
  }

  private async performSweep(
    actorUserId: string | null,
    today: string,
  ): Promise<{ expired: SweepResult['expired']; events: EligibilityChangedEvent[] }> {
    // Eligibility is computed live, so a document that passes its date makes a vehicle ineligible the moment
    // the date passes. The event is published when the sweep notices: it compares the day the previous
    // sweep evaluated with today.
    const previous = await this.jobs.lastCompleted(EXPIRY_SWEEP_JOB);
    const lastDay = previous?.summary?.evaluatedOn;
    const previousDay =
      typeof lastDay === 'string' && lastDay <= today ? lastDay : addDays(today, -1);

    return this.dataSource.transaction(async (tx) => {
      const scopes = await this.eligibilityScopes(tx, previousDay, today);
      const before = new Map<string, Map<string, EligibilityDetail>>();
      for (const [organizationId, scope] of scopes) {
        before.set(
          organizationId,
          await this.compliance.snapshotEligibility(tx, organizationId, scope, previousDay),
        );
      }

      const expired: SweepResult['expired'] = [];
      for (const subjectType of Object.keys(SUBJECT_TABLES) as SubjectType[]) {
        for (const row of await this.expireType(tx, subjectType, today)) {
          expired.push({ subjectType, ...row });
          await this.audit.record(
            {
              action: 'compliance.expired',
              entityType: subjectType.toLowerCase(),
              entityId: row.subjectId,
              organizationId: row.organizationId,
              actorUserId,
              reason: 'A required document is no longer valid',
              metadata: { previousStatus: 'APPROVED', status: 'EXPIRED', evaluatedOn: today },
            },
            tx,
          );
        }
      }

      const events: EligibilityChangedEvent[] = [];
      for (const [organizationId, scope] of scopes) {
        const after = await this.compliance.snapshotEligibility(tx, organizationId, scope);
        events.push(
          ...(await this.compliance.recordEligibilityChanges(
            tx,
            organizationId,
            before.get(organizationId) ?? new Map<string, EligibilityDetail>(),
            after,
            actorUserId,
          )),
        );
      }
      if (expired.length > 0)
        this.logger.log(`Expiry sweep marked ${expired.length} resource(s) EXPIRED`);
      return { expired, events };
    });
  }

  /**
   * Organisations with a verified document that was still valid on `previousDay` and is expired today, with the
   * vehicles it can affect. A partner document affects every vehicle of the partner.
   */
  private async eligibilityScopes(
    tx: EntityManager,
    previousDay: string,
    today: string,
  ): Promise<Map<string, { vehicleIds: string[] } | 'ALL'>> {
    const rows = await tx.query<
      { organization_id: string; subject_type: SubjectType; subject_id: string }[]
    >(
      `SELECT DISTINCT d.organization_id, d.subject_type, d.subject_id
         FROM compliance_documents d
        WHERE d.verification_status = 'VERIFIED'
          AND d.expiry_date >= $1::date AND d.expiry_date < $2::date`,
      [previousDay, today],
    );
    const scopes = new Map<string, { vehicleIds: string[] } | 'ALL'>();
    for (const row of rows) {
      if (row.subject_type === 'CREW') continue;
      const current = scopes.get(row.organization_id);
      if (row.subject_type === 'PARTNER') {
        scopes.set(row.organization_id, 'ALL');
      } else if (current !== 'ALL') {
        scopes.set(row.organization_id, {
          vehicleIds: [...(current?.vehicleIds ?? []), row.subject_id],
        });
      }
    }
    return scopes;
  }

  /**
   * Single UPDATE per subject type: APPROVED subjects lacking a VERIFIED,
   * unexpired document for some required type become EXPIRED.
   */
  private async expireType(
    tx: EntityManager,
    subjectType: SubjectType,
    today: string,
  ): Promise<{ subjectId: string; organizationId: string }[]> {
    const { table, idColumn } = SUBJECT_TABLES[subjectType];
    const raw = await tx.query<unknown>(
      `UPDATE ${table} s
          SET compliance_status = 'EXPIRED',
              status_reason = 'A required document is no longer valid',
              updated_at = now()
        WHERE s.compliance_status = 'APPROVED'
          AND EXISTS (
            SELECT 1 FROM document_types dt
             WHERE dt.subject_type = $1 AND dt.is_required
               AND NOT EXISTS (
                 SELECT 1 FROM compliance_documents d
                  WHERE d.subject_type = $1
                    AND d.subject_id = s.${idColumn}
                    AND d.document_type_code = dt.code
                    AND d.verification_status = 'VERIFIED'
                    AND (d.expiry_date IS NULL OR d.expiry_date >= $2::date)))
        RETURNING s.${idColumn} AS subject_id, s.organization_id`,
      [subjectType, today],
    );
    // For UPDATE ... RETURNING TypeORM's postgres driver returns [rows, rowCount].
    const rows = (Array.isArray(raw) && Array.isArray(raw[0]) ? raw[0] : raw) as {
      subject_id: string;
      organization_id: string;
    }[];
    return rows.map((r) => ({ subjectId: r.subject_id, organizationId: r.organization_id }));
  }

  /**
   * Verified documents expiring within `withinDays` (DRD §4.3 expiry dashboard). With `includeExpired` the
   * list also holds documents whose date has passed (negative `daysRemaining`). A document that a later
   * verified one replaces is left out.
   */
  async expiringDocuments(
    withinDays: number,
    options: { organizationId?: string; includeExpired?: boolean } = {},
  ): Promise<ExpiringDocument[]> {
    const today = this.compliance.today();
    const until = addDays(today, withinDays);
    const params: unknown[] = [today, until];
    let orgFilter = '';
    if (options.organizationId) {
      params.push(options.organizationId);
      orgFilter = 'AND d.organization_id = $3';
    }
    const lowerBound = options.includeExpired ? '' : 'AND d.expiry_date >= $1::date';
    const rows = await this.dataSource.query<
      {
        id: string;
        organization_id: string;
        organization_name: string;
        subject_type: SubjectType;
        subject_id: string;
        document_type_code: string;
        expiry_date: string;
        days_remaining: number;
      }[]
    >(
      `SELECT d.id, d.organization_id, o.name AS organization_name, d.subject_type, d.subject_id,
              d.document_type_code, to_char(d.expiry_date, 'YYYY-MM-DD') AS expiry_date,
              (d.expiry_date - $1::date) AS days_remaining
         FROM compliance_documents d
         JOIN organizations o ON o.id = d.organization_id
        WHERE d.verification_status = 'VERIFIED'
          AND d.expiry_date <= $2::date ${lowerBound}
          AND ${NOT_SUPERSEDED_SQL}
          ${orgFilter}
        ORDER BY d.expiry_date, d.created_at
        LIMIT 500`,
      params,
    );
    return rows.map((r) => ({
      documentId: r.id,
      organizationId: r.organization_id,
      organizationName: r.organization_name,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      documentType: r.document_type_code,
      expiryDate: r.expiry_date,
      daysRemaining: Number(r.days_remaining),
    }));
  }

  /** Renewals submitted while the current document is still valid and waiting for a reviewer (E3.04). */
  async renewals(): Promise<Renewal[]> {
    const today = this.compliance.today();
    const rows = await this.dataSource.query<
      {
        id: string;
        organization_id: string;
        organization_name: string;
        subject_type: SubjectType;
        subject_id: string;
        document_type_code: string;
        current_expiry: string;
        renewal_expiry: string | null;
        created_at: Date;
      }[]
    >(
      `SELECT r.id, r.organization_id, o.name AS organization_name, r.subject_type, r.subject_id,
              r.document_type_code, to_char(c.expiry_date, 'YYYY-MM-DD') AS current_expiry,
              to_char(r.expiry_date, 'YYYY-MM-DD') AS renewal_expiry, r.created_at
         FROM compliance_documents r
         JOIN organizations o ON o.id = r.organization_id
         JOIN LATERAL (
           SELECT max(v.expiry_date) AS expiry_date FROM compliance_documents v
            WHERE v.organization_id = r.organization_id AND v.subject_type = r.subject_type
              AND v.subject_id = r.subject_id AND v.document_type_code = r.document_type_code
              AND v.verification_status = 'VERIFIED' AND v.expiry_date >= $1::date
         ) c ON c.expiry_date IS NOT NULL
        WHERE r.verification_status = 'PENDING'
        ORDER BY c.expiry_date, r.created_at
        LIMIT 500`,
      [today],
    );
    return rows.map((r) => ({
      documentId: r.id,
      organizationId: r.organization_id,
      organizationName: r.organization_name,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      documentType: r.document_type_code,
      currentExpiry: r.current_expiry,
      renewalExpiry: r.renewal_expiry,
      submittedAt: new Date(r.created_at).toISOString(),
    }));
  }

  /** The newest runs of the expiry sweep, scheduled and manual, newest first (E3.03). */
  sweepRuns(limit = 10): Promise<JobRun[]> {
    return this.jobs.recentRuns(EXPIRY_SWEEP_JOB, limit);
  }

  /** Work waiting for reviewers across all fleet partners. */
  async reviewQueue(): Promise<{
    resources: {
      subjectType: SubjectType;
      subjectId: string;
      organizationId: string;
      organizationName: string;
      submittedAt: string;
    }[];
    documents: {
      documentId: string;
      organizationId: string;
      organizationName: string;
      subjectType: SubjectType;
      subjectId: string;
      documentType: string;
      fileCount: number;
      addedAt: string;
    }[];
  }> {
    const resources = await this.dataSource.query<
      {
        subject_type: SubjectType;
        subject_id: string;
        organization_id: string;
        organization_name: string;
        updated_at: Date;
      }[]
    >(
      `SELECT 'PARTNER' AS subject_type, p.organization_id AS subject_id, p.organization_id,
              o.name AS organization_name, p.updated_at
         FROM partner_profiles p JOIN organizations o ON o.id = p.organization_id
        WHERE p.compliance_status = 'PENDING'
       UNION ALL
       SELECT 'VEHICLE', v.id, v.organization_id, o.name, v.updated_at
         FROM vehicles v JOIN organizations o ON o.id = v.organization_id
        WHERE v.compliance_status = 'PENDING'
       UNION ALL
       SELECT 'CREW', c.membership_id, c.organization_id, o.name, c.updated_at
         FROM crew_compliance c JOIN organizations o ON o.id = c.organization_id
        WHERE c.compliance_status = 'PENDING'
       ORDER BY updated_at
       LIMIT 500`,
    );
    const documents = await this.dataSource.query<
      {
        id: string;
        organization_id: string;
        organization_name: string;
        subject_type: SubjectType;
        subject_id: string;
        document_type_code: string;
        file_count: string;
        created_at: Date;
      }[]
    >(
      `SELECT d.id, d.organization_id, o.name AS organization_name, d.subject_type, d.subject_id,
              d.document_type_code,
              (SELECT count(*) FROM compliance_document_files f WHERE f.document_id = d.id)::text AS file_count,
              d.created_at
         FROM compliance_documents d JOIN organizations o ON o.id = d.organization_id
        WHERE d.verification_status = 'PENDING'
        ORDER BY d.created_at
        LIMIT 500`,
    );
    return {
      resources: resources.map((r) => ({
        subjectType: r.subject_type,
        subjectId: r.subject_id,
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        submittedAt: new Date(r.updated_at).toISOString(),
      })),
      documents: documents.map((d) => ({
        documentId: d.id,
        organizationId: d.organization_id,
        organizationName: d.organization_name,
        subjectType: d.subject_type,
        subjectId: d.subject_id,
        documentType: d.document_type_code,
        fileCount: Number(d.file_count),
        addedAt: new Date(d.created_at).toISOString(),
      })),
    };
  }
}
