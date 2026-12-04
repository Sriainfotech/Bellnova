import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { RequestContextStore } from '../../common/request-context/request-context';
import { assertSafeMetadata, computeAuditHash, normaliseMetadata } from './audit-hash';
import { AuditLog, type AuditMetadata } from './audit-log.entity';

/** Escapes % and _ so a typed word is matched literally. */
const escapeLike = (q: string): string => q.trim().replace(/[\\%_]/g, '\\$&');
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export interface AuditSearchFilters {
  actor?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  organizationId?: string;
  from?: string;
  to?: string;
  q?: string;
  limit: number;
  beforeSequence?: string;
}

export interface AuditSearchRow {
  log: AuditLog;
  actorName: string | null;
  actorRoles: string[];
  organizationName: string | null;
}

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  organizationId?: string | null;
  /** null = system action (e.g. bootstrap, scheduled job). */
  actorUserId: string | null;
  reason?: string | null;
  platformOverride?: boolean;
  /** Identifiers and codes only. Never personal data, OTPs or tokens. */
  metadata?: AuditMetadata;
}

export interface AuditChainVerification {
  valid: boolean;
  checked: number;
  firstInvalidSequence: string | null;
}

/** Serialises appends so the hash chain has a single linear order. */
const AUDIT_CHAIN_LOCK_KEY = 7_420_011;

@Injectable()
export class AuditService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Appends an audit record. Pass the EntityManager of an open transaction to
   * make the audit record atomic with the business change it describes.
   */
  async record(entry: AuditEntry, manager?: EntityManager): Promise<void> {
    if (manager) {
      await this.append(entry, manager);
      return;
    }
    await this.dataSource.transaction((tx) => this.append(entry, tx));
  }

  private async append(entry: AuditEntry, manager: EntityManager): Promise<void> {
    const metadata = normaliseMetadata(entry.metadata ?? {});
    assertSafeMetadata(metadata);

    await manager.query('SELECT pg_advisory_xact_lock($1)', [AUDIT_CHAIN_LOCK_KEY]);
    const [last] = await manager.query<{ hash: string }[]>(
      'SELECT hash FROM audit_logs ORDER BY sequence DESC LIMIT 1',
    );
    const previousHash = last?.hash ?? null;

    const record = {
      id: randomUUID(),
      occurredAt: new Date(),
      actorUserId: entry.actorUserId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      organizationId: entry.organizationId ?? null,
      reason: entry.reason ?? null,
      correlationId: RequestContextStore.getCorrelationId() ?? null,
      platformOverride: entry.platformOverride ?? false,
      metadata,
    };
    const hash = computeAuditHash(previousHash, record);

    await manager.query(
      `INSERT INTO audit_logs (id, occurred_at, actor_user_id, action, entity_type, entity_id,
         organization_id, reason, correlation_id, platform_override, metadata, previous_hash, hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13)`,
      [
        record.id,
        record.occurredAt,
        record.actorUserId,
        record.action,
        record.entityType,
        record.entityId,
        record.organizationId,
        record.reason,
        record.correlationId,
        record.platformOverride,
        JSON.stringify(record.metadata),
        previousHash,
        hash,
      ],
    );
  }

  /** Lists records of one organisation, newest first (keyset pagination). */
  listForOrganization(
    organizationId: string,
    limit: number,
    beforeSequence?: string,
  ): Promise<AuditLog[]> {
    const query = this.dataSource
      .getRepository(AuditLog)
      .createQueryBuilder('a')
      .where('a.organization_id = :organizationId', { organizationId })
      .orderBy('a.sequence', 'DESC')
      .limit(limit);
    if (beforeSequence) {
      query.andWhere('a.sequence < :beforeSequence', { beforeSequence });
    }
    return query.getMany();
  }

  /**
   * Platform-wide search, newest first (keyset paging by sequence). Each row carries the actor's name and
   * roles: the roles recorded with the action when it has them, otherwise the roles the person holds today.
   */
  async search(filters: AuditSearchFilters): Promise<AuditSearchRow[]> {
    const params: unknown[] = [];
    const where: string[] = [];
    const add = (sql: (n: number) => string, value: unknown): void => {
      params.push(value);
      where.push(sql(params.length));
    };
    if (filters.actor) add((n) => `a.actor_user_id = $${n}`, filters.actor);
    if (filters.action) add((n) => `a.action ILIKE $${n}`, `${escapeLike(filters.action)}%`);
    if (filters.entityType) add((n) => `a.entity_type = $${n}`, filters.entityType);
    if (filters.entityId) add((n) => `a.entity_id = $${n}`, filters.entityId);
    if (filters.organizationId) add((n) => `a.organization_id = $${n}`, filters.organizationId);
    if (filters.from) add((n) => `a.occurred_at >= $${n}::timestamptz`, filters.from);
    if (filters.to) {
      if (DATE_ONLY.test(filters.to)) {
        add((n) => `a.occurred_at < ($${n}::date + 1)::timestamptz`, filters.to);
      } else {
        add((n) => `a.occurred_at <= $${n}::timestamptz`, filters.to);
      }
    }
    if (filters.beforeSequence) add((n) => `a.sequence < $${n}`, filters.beforeSequence);
    if (filters.q?.trim()) {
      add(
        (n) =>
          `(a.action ILIKE $${n} OR a.entity_type ILIKE $${n} OR a.reason ILIKE $${n} OR u.display_name ILIKE $${n})`,
        `%${escapeLike(filters.q)}%`,
      );
    }
    params.push(filters.limit);

    const rows = await this.dataSource.query<
      (Record<string, unknown> & {
        actor_name: string | null;
        current_roles: string[] | null;
        organization_name: string | null;
      })[]
    >(
      `SELECT a.*, u.display_name AS actor_name, o.name AS organization_name,
              (SELECT array_agg(DISTINCT r.code ORDER BY r.code)
                 FROM organization_memberships m
                 JOIN membership_roles mr ON mr.membership_id = m.id
                 JOIN roles r ON r.id = mr.role_id
                WHERE m.user_id = a.actor_user_id AND m.status = 'ACTIVE') AS current_roles
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         LEFT JOIN organizations o ON o.id = a.organization_id
        ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY a.sequence DESC
        LIMIT $${params.length}`,
      params,
    );
    return rows.map((row) => {
      const metadata = (row.metadata ?? {}) as AuditMetadata;
      const recorded = metadata.actorRoles;
      return {
        log: Object.assign(new AuditLog(), {
          sequence: String(row.sequence),
          id: row.id,
          occurredAt: new Date(row.occurred_at as string),
          actorUserId: row.actor_user_id,
          action: row.action,
          entityType: row.entity_type,
          entityId: row.entity_id,
          organizationId: row.organization_id,
          reason: row.reason,
          correlationId: row.correlation_id,
          platformOverride: row.platform_override,
          metadata,
          previousHash: row.previous_hash,
          hash: row.hash,
        }),
        actorName: row.actor_name,
        actorRoles: Array.isArray(recorded) ? recorded : (row.current_roles ?? []),
        organizationName: row.organization_name,
      };
    });
  }

  /** Recomputes the whole hash chain. Detects edited, inserted or removed rows. */
  async verifyChain(batchSize = 1000): Promise<AuditChainVerification> {
    const repo = this.dataSource.getRepository(AuditLog);
    let previousHash: string | null = null;
    let afterSequence = '0';
    let checked = 0;

    for (;;) {
      const batch = await repo
        .createQueryBuilder('a')
        .where('a.sequence > :afterSequence', { afterSequence })
        .orderBy('a.sequence', 'ASC')
        .limit(batchSize)
        .getMany();
      if (batch.length === 0) break;

      for (const row of batch) {
        const expected = computeAuditHash(previousHash, row);
        if (row.previousHash !== previousHash || row.hash !== expected) {
          return { valid: false, checked, firstInvalidSequence: row.sequence };
        }
        previousHash = row.hash;
        afterSequence = row.sequence;
        checked += 1;
      }
    }
    return { valid: true, checked, firstInvalidSequence: null };
  }
}
