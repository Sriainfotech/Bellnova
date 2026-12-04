import { adjustmentProblem, columns, isBalanced, reversal, sideOf, totals } from './ledger-rules';
import { splitRevenue } from './fare-calculator';

describe('ledger sides', () => {
  it('puts receivable and cash on the debit side and the rest on credit', () => {
    expect(sideOf('CUSTOMER_RECEIVABLE')).toBe('DEBIT');
    expect(sideOf('CASH_AND_BANK')).toBe('DEBIT');
    expect(sideOf('PLATFORM_REVENUE')).toBe('CREDIT');
    expect(sideOf('PARTNER_PAYABLE')).toBe('CREDIT');
    expect(sideOf('TAX_PAYABLE')).toBe('CREDIT');
  });

  it('shows an amount only on its own side', () => {
    expect(columns({ account: 'CASH_AND_BANK', amountPaise: 500 })).toEqual({
      debitPaise: 500,
      creditPaise: null,
    });
    expect(columns({ account: 'TAX_PAYABLE', amountPaise: -90 })).toEqual({
      debitPaise: null,
      creditPaise: -90,
    });
  });
});

describe('balancing', () => {
  it('balances an invoice posting made by splitRevenue', () => {
    const fare = {
      taxablePaise: 100_000,
      taxPaise: 5_000,
      passThroughPaise: 2_000,
      roundingPaise: 0,
      totalPaise: 107_000,
    };
    const s = splitRevenue(fare, { platformFeePercent: 10, platformFeeFixedPaise: 0 });
    const lines = [
      { account: 'CUSTOMER_RECEIVABLE' as const, amountPaise: fare.totalPaise },
      { account: 'TAX_PAYABLE' as const, amountPaise: s.taxPayablePaise },
      { account: 'PLATFORM_REVENUE' as const, amountPaise: s.platformRevenuePaise },
      { account: 'PARTNER_PAYABLE' as const, amountPaise: s.partnerPayablePaise },
    ];
    expect(isBalanced(lines)).toBe(true);
  });

  it('balances a payment and its refund, and their sum is zero on each side', () => {
    const payment = [
      { account: 'CASH_AND_BANK' as const, amountPaise: 700 },
      { account: 'CUSTOMER_RECEIVABLE' as const, amountPaise: -700 },
    ];
    // A payment moves value between two debit-side accounts: both sides sum to zero.
    expect(isBalanced(payment)).toBe(true);
    expect(totals([...payment, ...reversal(payment)])).toEqual({ debitPaise: 0, creditPaise: 0 });
  });

  it('detects an unbalanced posting', () => {
    expect(
      isBalanced([
        { account: 'CUSTOMER_RECEIVABLE', amountPaise: 1000 },
        { account: 'PLATFORM_REVENUE', amountPaise: 999 },
      ]),
    ).toBe(false);
  });
});

describe('manual adjustment check', () => {
  const ok = [
    { account: 'CUSTOMER_RECEIVABLE' as const, amountPaise: 500 },
    { account: 'PLATFORM_REVENUE' as const, amountPaise: 500 },
  ];

  it('accepts a balanced adjustment with a reason', () => {
    expect(adjustmentProblem(ok, 'Wrong revenue line')).toBeNull();
  });

  it('needs a reason, two lines, known accounts, whole non-zero paise', () => {
    expect(adjustmentProblem(ok, '  ')).toContain('reason');
    expect(adjustmentProblem([ok[0]], 'r')).toContain('two lines');
    expect(adjustmentProblem([{ account: 'NOPE' as never, amountPaise: 1 }, ok[1]], 'r')).toContain(
      'Unknown account',
    );
    expect(adjustmentProblem([{ ...ok[0], amountPaise: 1.5 }, ok[1]], 'r')).toContain('whole');
    expect(adjustmentProblem([{ ...ok[0], amountPaise: 0 }, ok[1]], 'r')).toContain('zero');
  });

  it('refuses an unbalanced adjustment and names both totals', () => {
    const message = adjustmentProblem([ok[0], { ...ok[1], amountPaise: 400 }], 'r');
    expect(message).toContain('500');
    expect(message).toContain('400');
  });
});
