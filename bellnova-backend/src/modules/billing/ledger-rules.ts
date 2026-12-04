/**
 * Ledger rules as pure functions (no I/O). Phase 4, decision P4-D11.
 *
 * Convention (from Milestone 4): every entry carries a signed amount.
 * CUSTOMER_RECEIVABLE and CASH_AND_BANK are the debit side; PLATFORM_REVENUE,
 * PARTNER_PAYABLE and TAX_PAYABLE are the credit side. A posting balances when
 * the signed amounts of the two sides add up to the same number.
 */
import type { LedgerAccount } from './billing.entities';

export const LEDGER_ACCOUNTS: readonly LedgerAccount[] = [
  'CUSTOMER_RECEIVABLE',
  'CASH_AND_BANK',
  'PLATFORM_REVENUE',
  'PARTNER_PAYABLE',
  'TAX_PAYABLE',
];

export type LedgerSide = 'DEBIT' | 'CREDIT';

const DEBIT_ACCOUNTS: readonly LedgerAccount[] = ['CUSTOMER_RECEIVABLE', 'CASH_AND_BANK'];

export const sideOf = (account: LedgerAccount): LedgerSide =>
  DEBIT_ACCOUNTS.includes(account) ? 'DEBIT' : 'CREDIT';

export interface PostingLine {
  account: LedgerAccount;
  amountPaise: number;
}

export interface Totals {
  debitPaise: number;
  creditPaise: number;
}

export function totals(lines: readonly PostingLine[]): Totals {
  let debitPaise = 0;
  let creditPaise = 0;
  for (const line of lines) {
    if (sideOf(line.account) === 'DEBIT') debitPaise += line.amountPaise;
    else creditPaise += line.amountPaise;
  }
  return { debitPaise, creditPaise };
}

export const isBalanced = (lines: readonly PostingLine[]): boolean => {
  const t = totals(lines);
  return t.debitPaise === t.creditPaise;
};

/** What F-06 shows for one entry: the signed amount, in the column of its own side only. */
export function columns(line: PostingLine): {
  debitPaise: number | null;
  creditPaise: number | null;
} {
  return sideOf(line.account) === 'DEBIT'
    ? { debitPaise: line.amountPaise, creditPaise: null }
    : { debitPaise: null, creditPaise: line.amountPaise };
}

/** Returns the first problem with a manual adjustment, or null. */
export function adjustmentProblem(lines: readonly PostingLine[], reason: string): string | null {
  if (!reason.trim()) return 'A reason is required for a ledger adjustment.';
  if (lines.length < 2) return 'An adjustment needs at least two lines.';
  for (const line of lines) {
    if (!LEDGER_ACCOUNTS.includes(line.account)) return `Unknown account: ${line.account}.`;
    if (!Number.isInteger(line.amountPaise)) return 'Amounts must be whole paise.';
    if (line.amountPaise === 0) return 'A line cannot be zero.';
  }
  if (!isBalanced(lines)) {
    const t = totals(lines);
    return `The adjustment does not balance: debit side ${t.debitPaise} paise, credit side ${t.creditPaise} paise.`;
  }
  return null;
}

/** The lines that undo a set of lines (used by tests and by the refund posting check). */
export const reversal = (lines: readonly PostingLine[]): PostingLine[] =>
  lines.map((l) => ({ account: l.account, amountPaise: -l.amountPaise }));
