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
import { AuditService } from '../audit/audit.service';
import { ComplianceService } from './compliance.service';
import { addDays } from './compliance-rules';
import type { SubjectType } from './fleet.entities';

export interface SweepResult {
  today: string;
  expired: { subjectType: SubjectType; subjectId: string; organizationId: string }[];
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

/** Serialises sweeps across application instances. */
const SWEEP_LOCK_KEY = 7_420_022;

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

  /** `actorUserId` null = scheduled system run. */
  async sweep(actorUserId: string | null): Promise<SweepResult> {
    const today = this.compliance.today();
    return this.dataSource.transaction(async (tx) => {
      const [{ locked }] = await tx.query<{ locked: boolean }[]>(
        'SELECT pg_try_advisory_xact_lock($1) AS locked',
        [SWEEP_LOCK_KEY],
      );
      if (!locked) return { today, expired: [] };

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
      if (expired.length > 0)
        this.logger.log(`Expiry sweep marked ${expired.length} resource(s) EXPIRED`);
      return { today, expired };
    });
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

  /** Verified documents expiring within `withinDays` (DRD §4.3 expiry dashboard). */
  async expiringDocuments(
    withinDays: number,
    organizationId?: string,
  ): Promise<ExpiringDocument[]> {
    const today = this.compliance.today();
    const until = addDays(today, withinDays);
    const params: unknown[] = [today, until];
    let orgFilter = '';
    if (organizationId) {
      params.push(organizationId);
      orgFilter = 'AND d.organization_id = $3';
    }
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
          AND d.expiry_date BETWEEN $1::date AND $2::date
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
