import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { RequestContextStore } from '../../common/request-context/request-context';
import { assertSafeMetadata, computeAuditHash, normaliseMetadata } from './audit-hash';
import { AuditLog, type AuditMetadata } from './audit-log.entity';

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
