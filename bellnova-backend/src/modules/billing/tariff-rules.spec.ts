import {
  canApply,
  NEXT_STATUS,
  publishVerdict,
  refusal,
  signOffProblem,
  TARIFF_STATUSES,
  versionOf,
  versionStatus,
  type PublishFacts,
} from './tariff-rules';

const facts = (over: Partial<PublishFacts> = {}): PublishFacts => ({
  status: 'APPROVED',
  effectiveFrom: '2027-04-01',
  signoffReference: 'CLIENT-MAIL-7',
  createdByUserId: 'maker',
  publisherUserId: 'checker',
  today: '2027-04-01',
  makerCheckerEnabled: true,
  ...over,
});

describe('tariff state machine', () => {
  it('walks DRAFT -> PENDING_SIGNOFF -> APPROVED -> ACTIVE -> RETIRED', () => {
    expect(canApply('SUBMIT', 'DRAFT')).toBe(true);
    expect(NEXT_STATUS.SUBMIT).toBe('PENDING_SIGNOFF');
    expect(canApply('SIGN_OFF', 'PENDING_SIGNOFF')).toBe(true);
    expect(NEXT_STATUS.SIGN_OFF).toBe('APPROVED');
    expect(canApply('PUBLISH', 'APPROVED')).toBe(true);
    expect(NEXT_STATUS.PUBLISH).toBe('ACTIVE');
    expect(canApply('RETIRE', 'ACTIVE')).toBe(true);
    expect(NEXT_STATUS.RETIRE).toBe('RETIRED');
  });

  it('never skips a step', () => {
    for (const status of TARIFF_STATUSES) {
      expect(canApply('PUBLISH', status)).toBe(status === 'APPROVED');
      expect(canApply('SIGN_OFF', status)).toBe(status === 'PENDING_SIGNOFF');
      expect(canApply('SUBMIT', status)).toBe(status === 'DRAFT');
      expect(canApply('EDIT', status)).toBe(status === 'DRAFT');
    }
  });

  it('cannot retire what is already retired', () => {
    expect(canApply('RETIRE', 'RETIRED')).toBe(false);
    expect(refusal('RETIRE', 'RETIRED')).toContain('already retired');
  });

  it('gives a sentence that names the current state', () => {
    expect(refusal('PUBLISH', 'DRAFT')).toContain('DRAFT');
    expect(refusal('PUBLISH', 'APPROVED')).toBeNull();
  });
});

describe('sign-off', () => {
  it('needs a reference and a real date', () => {
    expect(signOffProblem({ reference: 'CLIENT-MAIL-7', effectiveFrom: '2027-04-01' })).toBeNull();
    expect(signOffProblem({ reference: '  ', effectiveFrom: '2027-04-01' })).toContain('reference');
    expect(signOffProblem({ reference: 'x', effectiveFrom: '01/04/2027' })).toContain('date');
    expect(signOffProblem({ reference: 'x', effectiveFrom: '2027-13-45' })).toContain('date');
    expect(signOffProblem({ reference: 'x'.repeat(201), effectiveFrom: '2027-04-01' })).toContain(
      'too long',
    );
  });
});

describe('publish verdict (maker-checker)', () => {
  it('lets a second person publish an approved plan on its effective date', () => {
    expect(publishVerdict(facts())).toEqual({ problem: null, selfDecided: false });
  });

  it('refuses the maker with 403 when maker-checker is on', () => {
    const v = publishVerdict(facts({ publisherUserId: 'maker' }));
    expect(v.problem?.status).toBe(403);
    expect(v.problem?.message).toContain('second finance user');
  });

  it('lets the maker publish when maker-checker is off, and says so', () => {
    expect(publishVerdict(facts({ publisherUserId: 'maker', makerCheckerEnabled: false }))).toEqual(
      {
        problem: null,
        selfDecided: true,
      },
    );
  });

  it('refuses before the effective date with 409 and the date', () => {
    const v = publishVerdict(facts({ today: '2027-03-31' }));
    expect(v.problem?.status).toBe(409);
    expect(v.problem?.message).toContain('2027-04-01');
  });

  it('refuses anything that is not approved', () => {
    for (const status of ['DRAFT', 'PENDING_SIGNOFF', 'ACTIVE', 'RETIRED'] as const) {
      expect(publishVerdict(facts({ status })).problem?.status).toBe(409);
    }
  });

  it('refuses an approved plan that lost its sign-off facts', () => {
    expect(publishVerdict(facts({ signoffReference: null })).problem?.status).toBe(409);
    expect(publishVerdict(facts({ effectiveFrom: null })).problem?.status).toBe(409);
  });

  it('treats a plan with no recorded maker as made by someone else', () => {
    expect(publishVerdict(facts({ createdByUserId: null })).problem).toBeNull();
  });
});

describe('versions', () => {
  it('groups plans by label and gives an unlabelled plan its own version', () => {
    expect(versionOf({ id: 'a', versionLabel: 'FY27' })).toBe('FY27');
    expect(versionOf({ id: 'a', versionLabel: null })).toBe('plan:a');
  });

  it('reports one state, or MIXED while a step is half applied', () => {
    expect(versionStatus(['APPROVED', 'APPROVED'])).toBe('APPROVED');
    expect(versionStatus(['APPROVED', 'PENDING_SIGNOFF'])).toBe('MIXED');
  });
});
