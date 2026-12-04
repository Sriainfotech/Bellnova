/**
 * Finance rules as pure functions (no I/O). Phase 4, decisions P4-D5 to P4-D10.
 * Nothing here holds a business value: the cancellation rule arrives as data
 * from a signed-off setting, and without one nothing is charged.
 */

/** `BN/2026-27/000001` style number for documents that share the invoice format. */
export const documentNumber = (prefix: string, fiscalYear: string, n: number, width = 6): string =>
  `${prefix}/${fiscalYear}/${String(n).padStart(width, '0')}`;

export const CREDIT_NOTE_PREFIX = 'CN';
export const HOSPITAL_INVOICE_PREFIX = 'HI';

/** How much of a payment can still be refunded. */
export const refundable = (p: { amountPaise: number; refundedPaise: number }): number =>
  p.amountPaise - p.refundedPaise;

export interface RefundFacts {
  amountPaise: number;
  paymentAmountPaise: number;
  paymentRefundedPaise: number;
  paymentStatus: 'AUTHORISED' | 'SUCCEEDED' | 'FAILED';
  collectedBy: 'CREW' | 'PLATFORM' | null;
}

/** Returns why a refund is not allowed (a 409 sentence), or null. */
export function refundProblem(f: RefundFacts): string | null {
  if (!Number.isInteger(f.amountPaise) || f.amountPaise <= 0) {
    return 'The refund amount must be a positive whole number of paise.';
  }
  if (f.paymentStatus !== 'SUCCEEDED') return 'Only a captured payment can be refunded.';
  if (f.collectedBy === 'CREW') {
    return 'Cash collected by the crew is refunded by the partner, not the platform.';
  }
  const left = refundable({
    amountPaise: f.paymentAmountPaise,
    refundedPaise: f.paymentRefundedPaise,
  });
  if (f.amountPaise > left) return `Refund exceeds the refundable amount (${left} paise).`;
  return null;
}

// --- Payment state shown on F-04 (derived, never stored as a copy) -------------------

export type PaymentState =
  | 'CAPTURED'
  | 'AWAITING_CAPTURE'
  | 'FAILED'
  | 'RETRY_SENT'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'BILLED_TO_INSTITUTION'
  | 'AWAITING_PAYMENT'
  | 'NOT_BILLABLE';

export interface PaymentStateFacts {
  billingStatus: string;
  /** booking_financials.payment_status */
  paymentStatus: string;
  payerType: 'PATIENT' | 'HOSPITAL' | null;
  bookingStatus: string;
  invoiced: boolean;
  payments: {
    status: 'AUTHORISED' | 'SUCCEEDED' | 'FAILED';
    createdAt: string;
    retryLinkSentAt: string | null;
  }[];
}

/**
 * One label per booking, worked out from its payments and financials. The order
 * of the checks is the order of importance: money moved, money waiting, a
 * failure that still needs action, then the quiet states.
 */
export function derivePaymentState(f: PaymentStateFacts): PaymentState {
  if (f.paymentStatus === 'REFUNDED') return 'REFUNDED';
  if (f.paymentStatus === 'PAID' || f.paymentStatus === 'PART_PAID') return 'CAPTURED';
  if (f.payments.some((p) => p.status === 'AUTHORISED')) return 'AWAITING_CAPTURE';
  const failed = f.payments.filter((p) => p.status === 'FAILED');
  if (failed.length > 0) {
    const latest = failed.reduce((a, b) => (a.createdAt >= b.createdAt ? a : b));
    return latest.retryLinkSentAt ? 'RETRY_SENT' : 'FAILED';
  }
  if (f.payerType === 'HOSPITAL' && f.invoiced) return 'BILLED_TO_INSTITUTION';
  if (!f.invoiced && f.bookingStatus === 'CANCELLED') return 'CANCELLED';
  if (f.billingStatus === 'NOT_BILLABLE') return 'NOT_BILLABLE';
  return 'AWAITING_PAYMENT';
}

/** Whether staff may capture: an authorised payment on an invoiced or invoice-ready booking. */
export const isCapturable = (status: string, billingStatus: string): boolean =>
  status === 'AUTHORISED' && (billingStatus === 'INVOICED' || billingStatus === 'AWAITING_INVOICE');

// --- Cancellation charge (P4-D9) ------------------------------------------------------

export interface CancellationRule {
  percentOfEstimateBp: number;
  fixedPaise: number;
  taxPercent: number;
}

/** Reads the setting value. Returns a rule or a sentence saying what is wrong with it. */
export function parseCancellationRule(value: unknown): CancellationRule | { error: string } {
  if (value === null || value === undefined) {
    return {
      error: 'No cancellation fee rule has been signed off yet (OQ-019). Nothing can be charged.',
    };
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { error: 'The cancellation fee rule is not in the expected shape.' };
  }
  const v = value as Record<string, unknown>;
  const num = (key: string, max: number, whole: boolean): number | null => {
    const raw = v[key] ?? 0;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > max) return null;
    if (whole && !Number.isInteger(raw)) return null;
    return raw;
  };
  const percentOfEstimateBp = num('percentOfEstimateBp', 10_000, true);
  const fixedPaise = num('fixedPaise', 100_000_000_00, true);
  const taxPercent = num('taxPercent', 100, false);
  if (percentOfEstimateBp === null || fixedPaise === null || taxPercent === null) {
    return { error: 'The cancellation fee rule has a value that is out of range.' };
  }
  if (percentOfEstimateBp === 0 && fixedPaise === 0) {
    return { error: 'The cancellation fee rule charges nothing (both parts are zero).' };
  }
  return { percentOfEstimateBp, fixedPaise, taxPercent };
}

/** Taxable amount of a cancellation charge: a share of the estimate plus a fixed part. */
export function cancellationTaxable(rule: CancellationRule, estimateTotalPaise: number): number {
  return Math.round((estimateTotalPaise * rule.percentOfEstimateBp) / 10_000) + rule.fixedPaise;
}

// --- Hospital invoices (P4-D10) ----------------------------------------------------------

export interface Period {
  start: string;
  end: string;
}

export const periodsOverlap = (a: Period, b: Period): boolean =>
  a.start <= b.end && b.start <= a.end;

export function periodProblem(p: Period, today: string): string | null {
  if (p.start > p.end) return 'The period must start on or before the day it ends.';
  if (p.end > today) return 'A period cannot end in the future.';
  return null;
}
