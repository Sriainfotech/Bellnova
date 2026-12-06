import {
  actionNeedsBooking,
  actionNeedsLines,
  actionProblem,
  allowedActions,
  classifyRow,
  RESOLUTION_ACTIONS,
  type PaymentFacts,
} from './reconciliation-rules';

const payment = (over: Partial<PaymentFacts> = {}): PaymentFacts => ({
  id: 'p1',
  bookingId: 'b1',
  status: 'SUCCEEDED',
  amountPaise: 100_000,
  ...over,
});
const row = { providerReference: 'gw_1', amountPaise: 100_000 };

describe('matching a gateway row to a payment', () => {
  it('matches a captured payment with the same reference and amount', () => {
    expect(classifyRow(row, payment())).toEqual({ matchedPaymentId: 'p1', exception: null });
  });

  it('raises UNKNOWN_REFERENCE when there is no such payment', () => {
    const { matchedPaymentId, exception } = classifyRow(row, null);
    expect(matchedPaymentId).toBeNull();
    expect(exception).toMatchObject({
      kind: 'UNKNOWN_REFERENCE',
      bookingId: null,
      paymentAmountPaise: null,
    });
  });

  it('raises NOT_CAPTURED when the payment exists but was never captured', () => {
    for (const status of ['AUTHORISED', 'FAILED']) {
      expect(classifyRow(row, payment({ status })).exception).toMatchObject({
        kind: 'NOT_CAPTURED',
        bookingId: 'b1',
        paymentAmountPaise: 100_000,
      });
    }
  });

  it('raises AMOUNT_MISMATCH and names both amounts, whichever is larger', () => {
    const less = classifyRow({ ...row, amountPaise: 99_000 }, payment()).exception;
    expect(less).toMatchObject({ kind: 'AMOUNT_MISMATCH', paymentAmountPaise: 100_000 });
    expect(less?.details).toContain('990.00');
    expect(less?.details).toContain('1000.00');
    expect(classifyRow({ ...row, amountPaise: 100_001 }, payment()).exception?.kind).toBe(
      'AMOUNT_MISMATCH',
    );
  });

  it('checks capture before amount: an uncaptured payment is not an amount problem', () => {
    expect(
      classifyRow({ ...row, amountPaise: 1 }, payment({ status: 'AUTHORISED' })).exception?.kind,
    ).toBe('NOT_CAPTURED');
  });
});

describe('which resolutions fit which exception', () => {
  it('offers each kind its own actions', () => {
    expect(allowedActions('UNKNOWN_REFERENCE')).toEqual(
      expect.arrayContaining(['LINK_TO_BOOKING', 'ESCALATE_TO_GATEWAY', 'ACKNOWLEDGE']),
    );
    expect(allowedActions('AMOUNT_MISMATCH')).toEqual(
      expect.arrayContaining(['DISPUTE_WITH_GATEWAY', 'ADJUST_LEDGER', 'ACKNOWLEDGE']),
    );
    expect(allowedActions('NOT_CAPTURED')).toEqual(
      expect.arrayContaining(['DISPUTE_WITH_GATEWAY', 'ADJUST_LEDGER', 'ACKNOWLEDGE']),
    );
  });

  it('never offers an action the exception cannot use, and every action is offered somewhere', () => {
    expect(actionProblem('UNKNOWN_REFERENCE', 'ADJUST_LEDGER')).toMatch(/not a way to resolve/);
    expect(actionProblem('AMOUNT_MISMATCH', 'LINK_TO_BOOKING')).toMatch(/choose one of/);
    expect(actionProblem('AMOUNT_MISMATCH', 'ADJUST_LEDGER')).toBeNull();
    for (const action of RESOLUTION_ACTIONS) {
      const offered = (['UNKNOWN_REFERENCE', 'AMOUNT_MISMATCH', 'NOT_CAPTURED'] as const).some(
        (kind) => allowedActions(kind).includes(action),
      );
      expect(offered).toBe(true);
    }
  });

  it('only ADJUST_LEDGER needs ledger lines, and only LINK_TO_BOOKING needs a booking', () => {
    for (const action of RESOLUTION_ACTIONS) {
      expect(actionNeedsLines(action)).toBe(action === 'ADJUST_LEDGER');
      expect(actionNeedsBooking(action)).toBe(action === 'LINK_TO_BOOKING');
    }
  });
});
