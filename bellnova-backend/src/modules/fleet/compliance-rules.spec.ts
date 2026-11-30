import {
  addDays,
  type DocumentFacts,
  missingDocumentTypes,
  missingEquipment,
  nextStatus,
  normaliseRegistration,
  todayIn,
} from './compliance-rules';

const doc = (
  documentTypeCode: string,
  verificationStatus: DocumentFacts['verificationStatus'],
  expiryDate: string | null,
): DocumentFacts => ({ documentTypeCode, verificationStatus, expiryDate });

describe('todayIn', () => {
  it('uses the configured time zone, not UTC', () => {
    // 2026-11-30 20:00 UTC is already 1 December in India (UTC+05:30).
    const instant = new Date('2026-11-30T20:00:00Z');
    expect(todayIn('UTC', instant)).toBe('2026-11-30');
    expect(todayIn('Asia/Kolkata', instant)).toBe('2026-12-01');
  });
});

describe('addDays', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('missingDocumentTypes', () => {
  const required = ['VEHICLE_RC', 'VEHICLE_INSURANCE'];
  const today = '2026-11-30';

  it('reports types without any document', () => {
    expect(missingDocumentTypes(required, [], today, 'submission')).toEqual(required);
  });

  it('accepts pending documents for submission but not for approval', () => {
    const docs = [
      doc('VEHICLE_RC', 'PENDING', '2030-01-01'),
      doc('VEHICLE_INSURANCE', 'VERIFIED', '2027-01-01'),
    ];
    expect(missingDocumentTypes(required, docs, today, 'submission')).toEqual([]);
    expect(missingDocumentTypes(required, docs, today, 'approval')).toEqual(['VEHICLE_RC']);
  });

  it('never counts rejected documents', () => {
    const docs = [
      doc('VEHICLE_RC', 'REJECTED', '2030-01-01'),
      doc('VEHICLE_INSURANCE', 'VERIFIED', null),
    ];
    expect(missingDocumentTypes(required, docs, today, 'submission')).toEqual(['VEHICLE_RC']);
  });

  it('treats a document as valid through its expiry date', () => {
    const onExpiryDay = [
      doc('VEHICLE_RC', 'VERIFIED', today),
      doc('VEHICLE_INSURANCE', 'VERIFIED', today),
    ];
    expect(missingDocumentTypes(required, onExpiryDay, today, 'approval')).toEqual([]);
    expect(missingDocumentTypes(required, onExpiryDay, addDays(today, 1), 'approval')).toEqual(
      required,
    );
  });

  it('keeps coverage when a renewal is pending next to a valid verified document', () => {
    const docs = [
      doc('VEHICLE_RC', 'VERIFIED', '2026-12-05'),
      doc('VEHICLE_RC', 'PENDING', '2031-12-05'),
      doc('VEHICLE_INSURANCE', 'VERIFIED', '2027-06-01'),
    ];
    expect(missingDocumentTypes(required, docs, today, 'approval')).toEqual([]);
  });

  it('ignores documents of other types', () => {
    expect(
      missingDocumentTypes(
        ['VEHICLE_RC'],
        [doc('VEHICLE_PERMIT', 'VERIFIED', null)],
        today,
        'approval',
      ),
    ).toEqual(['VEHICLE_RC']);
  });
});

describe('missingEquipment', () => {
  it('requires each required item to be recorded as present', () => {
    expect(
      missingEquipment(
        ['oxygen', 'stretcher', 'aed'],
        [
          { equipmentItemId: 'oxygen', isPresent: true },
          { equipmentItemId: 'stretcher', isPresent: false },
        ],
      ),
    ).toEqual(['stretcher', 'aed']);
  });

  it('passes when nothing is required (checklist not configured yet)', () => {
    expect(missingEquipment([], [])).toEqual([]);
  });
});

describe('nextStatus', () => {
  it.each([
    ['DRAFT', 'SUBMIT', 'PENDING'],
    ['EXPIRED', 'SUBMIT', 'PENDING'],
    ['PENDING', 'APPROVE', 'APPROVED'],
    ['PENDING', 'RETURN', 'DRAFT'],
    ['APPROVED', 'SUSPEND', 'SUSPENDED'],
    ['SUSPENDED', 'REINSTATE', 'PENDING'],
    ['APPROVED', 'EXPIRE', 'EXPIRED'],
  ] as const)('%s --%s--> %s', (from, action, to) => {
    expect(nextStatus(from, action)).toBe(to);
  });

  it.each([
    ['DRAFT', 'APPROVE'],
    ['APPROVED', 'SUBMIT'],
    ['SUSPENDED', 'APPROVE'],
    ['SUSPENDED', 'SUBMIT'],
    ['DRAFT', 'EXPIRE'],
    ['APPROVED', 'REINSTATE'],
  ] as const)('refuses %s --%s-->', (from, action) => {
    expect(nextStatus(from, action)).toBeNull();
  });
});

describe('normaliseRegistration', () => {
  it('upper-cases and strips spaces and punctuation', () => {
    expect(normaliseRegistration('ts 09 ab-1234')).toBe('TS09AB1234');
  });
});
