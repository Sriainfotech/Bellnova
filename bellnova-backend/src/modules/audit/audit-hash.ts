import { createHash } from 'node:crypto';
import type { AuditMetadata } from './audit-log.entity';

/** JSON with object keys sorted recursively, so jsonb round-trips hash identically. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`,
      );
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export interface HashableAuditRecord {
  id: string;
  occurredAt: Date;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  organizationId: string | null;
  reason: string | null;
  correlationId: string | null;
  platformOverride: boolean;
  metadata: AuditMetadata;
}

/**
 * The metadata exactly as the database will store it (JSON). Hashing anything else, for example a value
 * that is "undefined" in memory but absent in the stored JSON, would break the chain for good, because the
 * audit table cannot be corrected afterwards.
 */
export function normaliseMetadata(metadata: AuditMetadata): AuditMetadata {
  return JSON.parse(JSON.stringify(metadata)) as AuditMetadata;
}

/** SHA-256 over the previous hash and every audited field. */
export function computeAuditHash(previousHash: string | null, record: HashableAuditRecord): string {
  const payload = stableStringify([
    previousHash,
    record.id,
    record.occurredAt.toISOString(),
    record.actorUserId,
    record.action,
    record.entityType,
    record.entityId,
    record.organizationId,
    record.reason,
    record.correlationId,
    record.platformOverride,
    record.metadata,
  ]);
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * Keys that must never appear in audit metadata. Audit records must not contain
 * OTPs, tokens, secrets or contact details (master instructions, Task 6).
 */
const FORBIDDEN_METADATA_KEY = /(otp|code|token|secret|password|phone|mobile|email)/i;

export function assertSafeMetadata(metadata: AuditMetadata): void {
  for (const key of Object.keys(metadata)) {
    if (FORBIDDEN_METADATA_KEY.test(key)) {
      throw new Error(`Audit metadata key "${key}" is not allowed (sensitive data)`);
    }
  }
}
