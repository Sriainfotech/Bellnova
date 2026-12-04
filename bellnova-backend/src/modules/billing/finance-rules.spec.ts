import {
  cancellationTaxable,
  CREDIT_NOTE_PREFIX,
  derivePaymentState,
  documentNumber,
  HOSPITAL_INVOICE_PREFIX,
  isCapturable,
  parseCancellationRule,
  periodProblem,
  periodsOverlap,
  refundable,
  refundProblem,
  type PaymentStateFacts,
  type RefundFacts,
} from './finance-rules';

describe('document numbering', () => {
  it('pads to six digits per fiscal year, like invoices', () => {
    expect(documentNumber(CREDIT_NOTE_PREFIX, '2026-27', 1)).toBe('CN/2026-27/000001');
    expect(documentNumber(HOSPITAL_INVOICE_PREFIX, '2026-27', 42)).toBe('HI/2026-27/000042');
    expect(documentNumber('CN', '2027-28', 1234567)).toBe('CN/2027-28/1234567');
  });
});

describe('refund check', () => {
  const base: RefundFacts = {
    amountPaise: 300,
    paymentAmountPaise: 1000,
    paymentRefundedPaise: 600,
    paymentStatus: 'SUCCEEDED',
    collectedBy: null,
  };

  it('allows up to the refundable amount, not a paisa more', () => {
    expect(refundable({ amountPaise: 1000, refundedPaise: 600 })).toBe(400);
    expect(refundProblem({ ...base, amountPaise: 400 })).toBeNull();
    expect(refundProblem({ ...base, amountPaise: 401 })).toContain('400 paise');
  });

  it('refuses a non-positive or fractional amount', () => {
    expect(refundProblem({ ...base, amountPaise: 0 })).toContain('positive');
    expect(refundProblem({ ...base, amountPaise: 1.5 })).toContain('positive');
  });

  it('refuses a payment that was never captured, and crew cash', () => {
    expect(refundProblem({ ...base, paymentStatus: 'AUTHORISED' })).toContain('captured');
    expect(refundProblem({ ...base, collectedBy: 'CREW' })).toContain('partner');
  });
});

describe('payment state', () => {
  const facts = (over: Partial<PaymentStateFacts> = {}): PaymentStateFacts => ({
    billingStatus: 'INVOICED',
    paymentStatus: 'UNPAID',
    payerType: 'PATIENT',
    bookingStatus: 'COMPLETED',
    invoiced: true,
    payments: [],
    ...over,
  });
  const payment = (status: 'AUTHORISED' | 'SUCCEEDED' | 'FAILED', over = {}) => ({
    status,
    createdAt: '2027-01-01T10:00:00Z',
    retryLinkSentAt: null,
    ...over,
  });

  it('derives each state from payments and financials', () => {
    expect(
      derivePaymentState(facts({ paymentStatus: 'PAID', payments: [payment('SUCCEEDED')] })),
    ).toBe('CAPTURED');
    expect(derivePaymentState(facts({ payments: [payment('AUTHORISED')] }))).toBe(
      'AWAITING_CAPTURE',
    );
    expect(derivePaymentState(facts({ payments: [payment('FAILED')] }))).toBe('FAILED');
    expect(
      derivePaymentState(
        facts({ payments: [payment('FAILED', { retryLinkSentAt: '2027-01-01T11:00:00Z' })] }),
      ),
    ).toBe('RETRY_SENT');
    expect(derivePaymentState(facts({ paymentStatus: 'REFUNDED' }))).toBe('REFUNDED');
    expect(derivePaymentState(facts({ payerType: 'HOSPITAL', paymentStatus: 'ON_CREDIT' }))).toBe(
      'BILLED_TO_INSTITUTION',
    );
    expect(
      derivePaymentState(
        facts({ billingStatus: 'NOT_BILLABLE', bookingStatus: 'CANCELLED', invoiced: false }),
      ),
    ).toBe('CANCELLED');
    expect(derivePaymentState(facts())).toBe('AWAITING_PAYMENT');
    expect(
      derivePaymentState(
        facts({ billingStatus: 'QUOTE_REQUIRED', bookingStatus: 'CANCELLED', invoiced: false }),
      ),
    ).toBe('CANCELLED');
  });

  it('lets a later success win over an earlier failure', () => {
    expect(
      derivePaymentState(
        facts({ paymentStatus: 'PAID', payments: [payment('FAILED'), payment('SUCCEEDED')] }),
      ),
    ).toBe('CAPTURED');
  });

  it('judges the latest failure for the retry label', () => {
    expect(
      derivePaymentState(
        facts({
          payments: [
            payment('FAILED', { retryLinkSentAt: '2027-01-01T11:00:00Z' }),
            payment('FAILED', { createdAt: '2027-01-02T10:00:00Z' }),
          ],
        }),
      ),
    ).toBe('FAILED');
  });

  it('allows capture only for an authorised payment on a billable booking', () => {
    expect(isCapturable('AUTHORISED', 'INVOICED')).toBe(true);
    expect(isCapturable('AUTHORISED', 'AWAITING_INVOICE')).toBe(true);
    expect(isCapturable('AUTHORISED', 'NOT_BILLABLE')).toBe(false);
    expect(isCapturable('SUCCEEDED', 'INVOICED')).toBe(false);
  });
});

describe('cancellation rule', () => {
  it('refuses when nobody signed a value off', () => {
    expect(parseCancellationRule(null)).toEqual({ error: expect.stringContaining('signed off') });
  });

  it('reads a share of the estimate plus a fixed part, missing parts being zero', () => {
    const rule = parseCancellationRule({ percentOfEstimateBp: 2500, fixedPaise: 5000 });
    expect(rule).toEqual({ percentOfEstimateBp: 2500, fixedPaise: 5000, taxPercent: 0 });
    if ('error' in rule) throw new Error('unreachable');
    expect(cancellationTaxable(rule, 100_000)).toBe(30_000);
    expect(cancellationTaxable({ ...rule, percentOfEstimateBp: 0 }, 100_000)).toBe(5_000);
  });

  it('refuses bad shapes, out-of-range values and a rule that charges nothing', () => {
    expect(parseCancellationRule('x')).toHaveProperty('error');
    expect(parseCancellationRule([])).toHaveProperty('error');
    expect(parseCancellationRule({ percentOfEstimateBp: 10_001 })).toHaveProperty('error');
    expect(parseCancellationRule({ fixedPaise: -1 })).toHaveProperty('error');
    expect(parseCancellationRule({ fixedPaise: 1.5 })).toHaveProperty('error');
    expect(parseCancellationRule({ taxPercent: 101, fixedPaise: 1 })).toHaveProperty('error');
    expect(parseCancellationRule({})).toHaveProperty('error');
  });
});

describe('hospital invoice periods', () => {
  it('detects overlap, including a shared day', () => {
    expect(
      periodsOverlap(
        { start: '2027-01-01', end: '2027-01-31' },
        { start: '2027-01-31', end: '2027-02-28' },
      ),
    ).toBe(true);
    expect(
      periodsOverlap(
        { start: '2027-01-01', end: '2027-01-30' },
        { start: '2027-01-31', end: '2027-02-28' },
      ),
    ).toBe(false);
  });

  it('refuses a backwards period or one that ends in the future', () => {
    expect(periodProblem({ start: '2027-02-01', end: '2027-01-01' }, '2027-03-01')).toContain(
      'start',
    );
    expect(periodProblem({ start: '2027-02-01', end: '2027-03-02' }, '2027-03-01')).toContain(
      'future',
    );
    expect(periodProblem({ start: '2027-02-01', end: '2027-03-01' }, '2027-03-01')).toBeNull();
  });
});
