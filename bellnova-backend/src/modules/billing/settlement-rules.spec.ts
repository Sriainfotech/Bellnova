import {
  adjustmentProblem,
  approvableBatches,
  approvalDecision,
  autoHoldReason,
  canApplyToCycle,
  cycleDatesProblem,
  cycleRefusal,
  payableBatches,
  payoutOf,
  type BatchFacts,
} from './settlement-rules';

describe('cycle state machine', () => {
  it('moves Open → Calculated → Approved → Paid and nothing else', () => {
    expect(canApplyToCycle('CALCULATE', 'OPEN')).toBe(true);
    expect(canApplyToCycle('APPROVE', 'CALCULATED')).toBe(true);
    expect(canApplyToCycle('PAY', 'APPROVED')).toBe(true);
    expect(canApplyToCycle('APPROVE', 'OPEN')).toBe(false);
    expect(canApplyToCycle('PAY', 'CALCULATED')).toBe(false);
    expect(canApplyToCycle('CALCULATE', 'APPROVED')).toBe(false);
    expect(canApplyToCycle('PAY', 'PAID')).toBe(false);
  });

  it('allows calculating again while Calculated (it only adds partners that have no batch)', () => {
    expect(canApplyToCycle('CALCULATE', 'CALCULATED')).toBe(true);
  });

  it('names the state in the refusal, and says nothing when the action is allowed', () => {
    expect(cycleRefusal('PAY', 'CALCULATED')).toMatch(/paid.*APPROVED.*CALCULATED/);
    expect(cycleRefusal('APPROVE', 'CALCULATED')).toBeNull();
  });
});

describe('what a hold excludes', () => {
  const batches: BatchFacts[] = [
    { id: 'a', status: 'DRAFT', held: false },
    { id: 'b', status: 'DRAFT', held: true },
    { id: 'c', status: 'APPROVED', held: false },
    { id: 'd', status: 'APPROVED', held: true },
    { id: 'e', status: 'PAID', held: false },
  ];

  it('approval touches DRAFT batches that are not held', () => {
    expect(approvableBatches(batches).map((b) => b.id)).toEqual(['a']);
  });

  it('payout touches APPROVED batches that are not held', () => {
    expect(payableBatches(batches).map((b) => b.id)).toEqual(['c']);
  });
});

describe('cycle dates (finance chooses every one; there is no default)', () => {
  const ok = { periodStart: '2026-11-01', periodEnd: '2026-11-30', payoutDate: '2026-12-02' };

  it('accepts a period that has ended with a payout date on or after it', () => {
    expect(cycleDatesProblem(ok, '2026-12-04')).toBeNull();
    expect(cycleDatesProblem({ ...ok, payoutDate: '2026-11-30' }, '2026-12-04')).toBeNull();
  });

  it('refuses a backwards or future period and an early payout date', () => {
    expect(cycleDatesProblem({ ...ok, periodEnd: '2026-10-31' }, '2026-12-04')).toMatch(
      /before it starts/,
    );
    expect(cycleDatesProblem({ ...ok, periodEnd: '2026-12-05' }, '2026-12-04')).toMatch(/future/);
    expect(cycleDatesProblem({ ...ok, payoutDate: '2026-11-29' }, '2026-12-04')).toMatch(
      /payout date/,
    );
  });

  it('refuses text that is not a date', () => {
    expect(cycleDatesProblem({ ...ok, periodStart: '01/11/2026' }, '2026-12-04')).toMatch(
      /YYYY-MM-DD/,
    );
    expect(cycleDatesProblem({ ...ok, payoutDate: '2026-02-31x' }, '2026-12-04')).toMatch(
      /YYYY-MM-DD/,
    );
  });

  it('refuses a day that is not on the calendar', () => {
    expect(cycleDatesProblem({ ...ok, periodStart: '2026-02-30' }, '2026-12-04')).toMatch(
      /YYYY-MM-DD/,
    );
    expect(cycleDatesProblem({ ...ok, payoutDate: '2026-13-01' }, '2026-12-04')).toMatch(
      /YYYY-MM-DD/,
    );
  });
});

describe('payout arithmetic', () => {
  it('adds signed adjustments to the settled total', () => {
    expect(payoutOf(100_000, 0)).toBe(100_000);
    expect(payoutOf(100_000, -2_500)).toBe(97_500);
    expect(payoutOf(100_000, 4_000)).toBe(104_000);
  });

  it('refuses zero, fractions, and an adjustment that leaves nothing to pay', () => {
    expect(adjustmentProblem(100_000, 0, 0)).toMatch(/non-zero/);
    expect(adjustmentProblem(100_000, 0, 10.5)).toMatch(/whole paise/);
    expect(adjustmentProblem(100_000, 0, -100_000)).toMatch(/nothing to pay/);
    expect(adjustmentProblem(100_000, -60_000, -40_000)).toMatch(/nothing to pay/);
    expect(adjustmentProblem(100_000, -60_000, -39_999)).toBeNull();
    expect(adjustmentProblem(100_000, 0, 5_000)).toBeNull();
  });
});

describe('four-eyes', () => {
  it('lets a different person approve', () => {
    expect(approvalDecision(true, 'u2', 'u1')).toBe('OK');
  });

  it('refuses the maker when maker-checker is on, and records a self decision when it is off', () => {
    expect(approvalDecision(true, 'u1', 'u1')).toBe('REFUSED');
    expect(approvalDecision(false, 'u1', 'u1')).toBe('SELF_DECIDED');
  });

  it('has nobody to compare with when the maker is unknown', () => {
    expect(approvalDecision(true, 'u1', null)).toBe('OK');
  });
});

describe('automatic hold', () => {
  it('holds a suspended partner and nobody else', () => {
    expect(autoHoldReason('SUSPENDED')).toMatch(/suspended/);
    expect(autoHoldReason('ACTIVE')).toBeNull();
  });
});
