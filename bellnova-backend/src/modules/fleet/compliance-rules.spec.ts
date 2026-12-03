import {
  addDays,
  type DocumentFacts,
  documentFacts,
  documentProblem,
  eligibilityStatusOf,
  type EligibilityFact,
  reasonText,
  stageOf,
  unresolvedSubmittedDocuments,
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

describe('REJECT (terminal)', () => {
  it('is only possible from PENDING and leads nowhere afterwards', () => {
    expect(nextStatus('PENDING', 'REJECT')).toBe('REJECTED');
    for (const from of ['DRAFT', 'APPROVED', 'SUSPENDED', 'EXPIRED', 'REJECTED'] as const) {
      expect(nextStatus(from, 'REJECT')).toBeNull();
    }
    for (const action of ['SUBMIT', 'APPROVE', 'RETURN', 'SUSPEND', 'REINSTATE'] as const) {
      expect(nextStatus('REJECTED', action)).toBeNull();
    }
  });
});

describe('documentProblem', () => {
  const today = '2026-11-30';

  it('names the most useful reason a required type is not covered', () => {
    expect(documentProblem('VEHICLE_RC', [], today)).toBe('DOCUMENT_MISSING');
    expect(documentProblem('VEHICLE_RC', [doc('VEHICLE_RC', 'PENDING', '2030-01-01')], today)).toBe(
      'DOCUMENT_PENDING_REVIEW',
    );
    expect(
      documentProblem('VEHICLE_RC', [doc('VEHICLE_RC', 'REJECTED', '2030-01-01')], today),
    ).toBe('DOCUMENT_REJECTED');
    expect(
      documentProblem('VEHICLE_RC', [doc('VEHICLE_RC', 'VERIFIED', '2026-11-29')], today),
    ).toBe('DOCUMENT_EXPIRED');
  });

  it('is satisfied by one verified, unexpired document even beside a rejected one', () => {
    const docs = [doc('VEHICLE_RC', 'REJECTED', null), doc('VEHICLE_RC', 'VERIFIED', '2030-01-01')];
    expect(documentProblem('VEHICLE_RC', docs, today)).toBeNull();
  });

  it('builds one fact per uncovered required type, in the order given', () => {
    const facts = documentFacts('VEHICLE', ['VEHICLE_RC', 'VEHICLE_PERMIT'], [], today);
    expect(facts.map((f) => [f.code, f.documentTypeCode])).toEqual([
      ['DOCUMENT_MISSING', 'VEHICLE_RC'],
      ['DOCUMENT_MISSING', 'VEHICLE_PERMIT'],
    ]);
  });
});

describe('eligibilityStatusOf', () => {
  const fact = (
    code: EligibilityFact['code'],
    extra: Partial<EligibilityFact> = {},
  ): EligibilityFact => ({
    code,
    subject: 'VEHICLE',
    ...extra,
  });

  it('is ELIGIBLE with no reasons and BLOCKED when the vehicle is suspended', () => {
    expect(eligibilityStatusOf('APPROVED', [])).toBe('ELIGIBLE');
    expect(
      eligibilityStatusOf('SUSPENDED', [fact('VEHICLE_BLOCKED', { status: 'SUSPENDED' })]),
    ).toBe('BLOCKED');
  });

  it('is PENDING_REVIEW while it waits on a reviewer or first-time set-up', () => {
    expect(
      eligibilityStatusOf('PENDING', [fact('VEHICLE_NOT_APPROVED', { status: 'PENDING' })]),
    ).toBe('PENDING_REVIEW');
    expect(
      eligibilityStatusOf('DRAFT', [fact('DOCUMENT_MISSING'), fact('EQUIPMENT_MISSING')]),
    ).toBe('PENDING_REVIEW');
    expect(eligibilityStatusOf('PENDING', [fact('DOCUMENT_PENDING_REVIEW')])).toBe(
      'PENDING_REVIEW',
    );
  });

  it('is INELIGIBLE when the partner has to fix something', () => {
    expect(eligibilityStatusOf('APPROVED', [fact('DOCUMENT_EXPIRED')])).toBe('INELIGIBLE');
    expect(eligibilityStatusOf('APPROVED', [fact('DOCUMENT_REJECTED')])).toBe('INELIGIBLE');
    expect(
      eligibilityStatusOf('APPROVED', [
        fact('PARTNER_NOT_APPROVED', { subject: 'PARTNER', status: 'SUSPENDED' }),
      ]),
    ).toBe('INELIGIBLE');
    expect(
      eligibilityStatusOf('APPROVED', [
        fact('PARTNER_ORGANISATION_SUSPENDED', { subject: 'PARTNER' }),
      ]),
    ).toBe('INELIGIBLE');
    expect(
      eligibilityStatusOf('REJECTED', [fact('VEHICLE_NOT_APPROVED', { status: 'REJECTED' })]),
    ).toBe('INELIGIBLE');
  });
});

describe('reasonText (dispatch keeps its sentences)', () => {
  it('reproduces the strings dispatch has always returned', () => {
    expect(
      reasonText({ code: 'DOCUMENT_MISSING', subject: 'VEHICLE', documentTypeCode: 'VEHICLE_RC' }),
    ).toBe('VEHICLE_RC: no verified, unexpired document');
    expect(
      reasonText({ code: 'DOCUMENT_EXPIRED', subject: 'PARTNER', documentTypeCode: 'PARTNER_GST' }),
    ).toBe('Partner PARTNER_GST: no verified, unexpired document');
    expect(reasonText({ code: 'VEHICLE_NOT_APPROVED', subject: 'VEHICLE', status: 'DRAFT' })).toBe(
      'Vehicle status is DRAFT',
    );
    expect(reasonText({ code: 'PARTNER_NOT_APPROVED', subject: 'PARTNER', status: 'DRAFT' })).toBe(
      'Partner status is DRAFT',
    );
    expect(reasonText({ code: 'CREW_NOT_APPROVED', subject: 'CREW', status: 'PENDING' })).toBe(
      'Crew status is PENDING',
    );
    expect(
      reasonText({
        code: 'EQUIPMENT_MISSING',
        subject: 'VEHICLE',
        equipmentName: 'Oxygen cylinder',
      }),
    ).toBe('Required equipment not recorded as present: Oxygen cylinder');
  });
});

describe('unresolvedSubmittedDocuments', () => {
  const today = '2026-11-30';

  it('lists every submitted type that is not covered by a verified, unexpired document', () => {
    const docs = [
      doc('PARTNER_GST', 'PENDING', null),
      doc('PARTNER_INCORPORATION', 'VERIFIED', null),
      doc('PARTNER_OWNER_ID', 'REJECTED', null),
      doc('PARTNER_OWNER_ID', 'VERIFIED', null),
    ];
    expect(unresolvedSubmittedDocuments(docs, today)).toEqual(['PARTNER_GST']);
    expect(unresolvedSubmittedDocuments([], today)).toEqual([]);
  });
});

describe('stageOf', () => {
  it('shows what a reviewer thinks in', () => {
    expect(stageOf('PENDING', null, null)).toBe('SUBMITTED');
    expect(stageOf('PENDING', new Date(), null)).toBe('UNDER_REVIEW');
    expect(stageOf('DRAFT', null, 'Upload a clearer scan')).toBe('CORRECTIONS');
    expect(stageOf('DRAFT', null, null)).toBe('DRAFT');
    expect(stageOf('REJECTED', null, 'No')).toBe('REJECTED');
    expect(stageOf('APPROVED', null, null)).toBe('APPROVED');
  });
});
