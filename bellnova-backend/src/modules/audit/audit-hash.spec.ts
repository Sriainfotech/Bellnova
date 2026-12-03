import {
  assertSafeMetadata,
  computeAuditHash,
  type HashableAuditRecord,
  normaliseMetadata,
  stableStringify,
} from './audit-hash';

const record = (overrides: Partial<HashableAuditRecord> = {}): HashableAuditRecord => ({
  id: '0b4f6c2e-1d2a-4f7b-9a3c-5e6d7f8a9b0c',
  occurredAt: new Date('2026-11-27T10:00:00.000Z'),
  actorUserId: '7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f',
  action: 'membership.updated',
  entityType: 'membership',
  entityId: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
  organizationId: 'f0e1d2c3-b4a5-4968-8776-655443322110',
  reason: 'Left the team',
  correlationId: 'corr-0001',
  platformOverride: false,
  metadata: { status: 'SUSPENDED', roles: ['HOSPITAL_DESK_AGENT'] },
  ...overrides,
});

describe('stableStringify', () => {
  it('is independent of object key order (jsonb reorders keys)', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(
      stableStringify({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });
});

describe('computeAuditHash', () => {
  it('is deterministic', () => {
    expect(computeAuditHash(null, record())).toBe(computeAuditHash(null, record()));
  });

  it.each<[string, Partial<HashableAuditRecord>]>([
    ['reason', { reason: 'Something else' }],
    ['actor', { actorUserId: null }],
    ['organisation', { organizationId: null }],
    ['timestamp', { occurredAt: new Date('2026-11-27T10:00:00.001Z') }],
    ['metadata', { metadata: { status: 'ACTIVE', roles: ['HOSPITAL_DESK_AGENT'] } }],
    ['override flag', { platformOverride: true }],
  ])('changes when the %s changes', (_field, change) => {
    expect(computeAuditHash(null, record(change))).not.toBe(computeAuditHash(null, record()));
  });

  it('chains to the previous hash', () => {
    expect(computeAuditHash('a'.repeat(64), record())).not.toBe(computeAuditHash(null, record()));
  });
});

describe('assertSafeMetadata', () => {
  it.each([
    'otp',
    'otpCode',
    'accessToken',
    'refresh_token',
    'phone',
    'mobileNumber',
    'password',
    'email',
  ])('rejects the sensitive key "%s"', (key) => {
    expect(() => assertSafeMetadata({ [key]: 'x' })).toThrow('not allowed');
  });

  it('accepts identifiers and codes', () => {
    expect(() =>
      assertSafeMetadata({ memberUserId: 'id', roles: ['FLEET_OWNER'], status: 'ACTIVE' }),
    ).not.toThrow();
  });
});

describe('normaliseMetadata', () => {
  it('hashes what the database stores: an undefined value never changes the hash', () => {
    const inMemory = { status: 'ACTIVE', requiresExpiry: undefined } as unknown as Record<
      string,
      string
    >;
    const stored = JSON.parse(JSON.stringify(inMemory)) as Record<string, string>;
    expect(computeAuditHash(null, record({ metadata: normaliseMetadata(inMemory) }))).toBe(
      computeAuditHash(null, record({ metadata: stored })),
    );
    expect(normaliseMetadata(inMemory)).toEqual({ status: 'ACTIVE' });
  });
});
