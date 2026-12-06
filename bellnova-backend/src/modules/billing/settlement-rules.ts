/**
 * Settlement rules in one place (D-21, P5-D2 to P5-D6): the cycle state machine, which batches an action
 * touches, who may decide, and the payout arithmetic. Pure functions: no database, no clock. Services call
 * these and answer 409 / 403 with the sentence returned here.
 */

export type CycleStatus = 'OPEN' | 'CALCULATED' | 'APPROVED' | 'PAID';
export const CYCLE_STEPS: readonly CycleStatus[] = ['OPEN', 'CALCULATED', 'APPROVED', 'PAID'];

export type BatchStatus = 'DRAFT' | 'APPROVED' | 'PAID';

export interface BatchFacts {
  id: string;
  status: BatchStatus;
  held: boolean;
}

export type CycleAction = 'CALCULATE' | 'APPROVE' | 'PAY';

const ALLOWED_FROM: Record<CycleAction, readonly CycleStatus[]> = {
  // Calculating again while CALCULATED is allowed: it only adds partners that have no batch yet.
  CALCULATE: ['OPEN', 'CALCULATED'],
  APPROVE: ['CALCULATED'],
  PAY: ['APPROVED'],
};

export const NEXT_CYCLE_STATUS: Record<CycleAction, CycleStatus> = {
  CALCULATE: 'CALCULATED',
  APPROVE: 'APPROVED',
  PAY: 'PAID',
};

const ACTION_WORDS: Record<CycleAction, string> = {
  CALCULATE: 'calculated',
  APPROVE: 'approved',
  PAY: 'paid',
};

export const canApplyToCycle = (action: CycleAction, status: CycleStatus): boolean =>
  ALLOWED_FROM[action].includes(status);

/** The 409 sentence, or null when the action is allowed. */
export function cycleRefusal(action: CycleAction, status: CycleStatus): string | null {
  if (canApplyToCycle(action, status)) return null;
  const needed = ALLOWED_FROM[action].join(' or ');
  return `A cycle can only be ${ACTION_WORDS[action]} while it is ${needed}; this one is ${status}.`;
}

/** What a cycle approval touches: DRAFT batches that are not on hold. */
export const approvableBatches = <T extends BatchFacts>(batches: readonly T[]): T[] =>
  batches.filter((b) => b.status === 'DRAFT' && !b.held);

/** What a cycle payout touches: APPROVED batches that are not on hold. */
export const payableBatches = <T extends BatchFacts>(batches: readonly T[]): T[] =>
  batches.filter((b) => b.status === 'APPROVED' && !b.held);

export interface CycleDates {
  periodStart: string;
  periodEnd: string;
  payoutDate: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isIsoDate = (value: string): boolean => {
  if (!ISO.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
};

/** Finance chooses every date; there is no default. Returns a sentence, or null when they are fine. */
export function cycleDatesProblem(d: CycleDates, today: string): string | null {
  for (const name of ['periodStart', 'periodEnd', 'payoutDate'] as const) {
    if (!isIsoDate(d[name])) return `${name} must be a date written YYYY-MM-DD.`;
  }
  if (d.periodEnd < d.periodStart) return 'The period cannot end before it starts.';
  if (d.periodEnd > today) return 'The period cannot end in the future.';
  if (d.payoutDate < d.periodEnd) return 'The payout date cannot be before the end of the period.';
  return null;
}

/** What is paid to the partner: the settled entries plus the (signed) adjustments. */
export const payoutOf = (totalPayablePaise: number, adjustmentPaise: number): number =>
  totalPayablePaise + adjustmentPaise;

/** An adjustment is a non-zero whole number of paise and must leave something to pay. */
export function adjustmentProblem(
  totalPayablePaise: number,
  currentAdjustmentPaise: number,
  amountPaise: number,
): string | null {
  if (!Number.isInteger(amountPaise) || amountPaise === 0) {
    return 'An adjustment must be a non-zero amount in whole paise.';
  }
  if (payoutOf(totalPayablePaise, currentAdjustmentPaise + amountPaise) <= 0) {
    return 'The adjustment would leave nothing to pay to the partner.';
  }
  return null;
}

export type Decision = 'OK' | 'SELF_DECIDED' | 'REFUSED';

/**
 * Four-eyes (D-14): with maker-checker on, the person who calculated the cycle or created the batch cannot
 * approve it. With it off the action goes ahead and the audit row records `selfDecided`.
 */
export function approvalDecision(
  makerCheckerEnabled: boolean,
  approverUserId: string,
  makerUserId: string | null,
): Decision {
  if (makerUserId === null || approverUserId !== makerUserId) return 'OK';
  return makerCheckerEnabled ? 'REFUSED' : 'SELF_DECIDED';
}

export const FOUR_EYES_MESSAGE =
  'The person who calculated this settlement cannot approve it; ask a second finance person.';

/** An organisation whose status is SUSPENDED is held automatically when a cycle is calculated. */
export const AUTO_HOLD_REASON = 'The partner organisation is suspended.';

export function autoHoldReason(organizationStatus: string): string | null {
  return organizationStatus === 'SUSPENDED' ? AUTO_HOLD_REASON : null;
}
