import type { Tone } from '@bellnova/ui';

/**
 * Plain-language wording for Phase 5 (settlements, reconciliation, reports). Presentation only: which
 * states and actions exist is decided by the backend, and every amount arrives as whole paise.
 */

// --- Settlement cycles (F-07) ------------------------------------------------------------------

export const CYCLE_STEPS = ['OPEN', 'CALCULATED', 'APPROVED', 'PAID'] as const;

export const CYCLE_STATUS_LABEL: Record<string, string> = {
  OPEN: 'Open',
  CALCULATED: 'Calculated',
  APPROVED: 'Approved',
  PAID: 'Paid',
};
export const cycleStatusLabel = (status: string): string => CYCLE_STATUS_LABEL[status] ?? status;

export const cycleStatusTone = (status: string): Tone =>
  status === 'PAID'
    ? 'success'
    : status === 'APPROVED' || status === 'CALCULATED'
      ? 'info'
      : 'warning';

/** What the person does next, in a sentence. */
export const CYCLE_NEXT_STEP: Record<string, string> = {
  OPEN: 'Calculate the cycle to create one batch for each partner that is owed money.',
  CALCULATED:
    'Check each batch. Hold or adjust any that need it, then a second finance person approves the cycle.',
  APPROVED: 'Send the payout through the bank. Batches on hold are left out.',
  PAID: 'Paid. Partners can see this on their statement.',
};
export const cycleNextStep = (status: string): string => CYCLE_NEXT_STEP[status] ?? '';

export const BATCH_STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Waiting for approval',
  APPROVED: 'Approved',
  PAID: 'Paid',
};
export const batchStateLabel = (status: string, held: boolean): string =>
  held && status !== 'PAID' ? 'On hold' : (BATCH_STATUS_LABEL[status] ?? status);

export const batchStateTone = (status: string, held: boolean): Tone =>
  held && status !== 'PAID'
    ? 'danger'
    : status === 'PAID'
      ? 'success'
      : status === 'APPROVED'
        ? 'info'
        : 'warning';

/** "mock" is always said out loud (rule 10): a mock bank moves no money. */
export const PAYOUT_MODE_LABEL: Record<string, string> = {
  mock: 'Mock bank payout (development)',
  live: 'Live bank payout',
  not_configured: 'No bank payout configured',
};
export const payoutModeLabel = (mode: string): string => PAYOUT_MODE_LABEL[mode] ?? mode;

/** 2026-11-30 → "30 Nov 2026" without a time zone shift. */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${Number(match[3])} ${months[Number(match[2]) - 1] ?? match[2]} ${match[1]}`;
}

// --- Reconciliation (F-08) ---------------------------------------------------------------------

export const EXCEPTION_KIND_LABEL: Record<string, string> = {
  UNKNOWN_REFERENCE: 'Unknown payment',
  AMOUNT_MISMATCH: 'Amount differs',
  NOT_CAPTURED: 'Not captured here',
};
export const exceptionKindLabel = (kind: string): string => EXCEPTION_KIND_LABEL[kind] ?? kind;

export const RESOLUTION_LABEL: Record<string, string> = {
  ACKNOWLEDGE: 'Acknowledge (no action needed)',
  DISPUTE_WITH_GATEWAY: 'Dispute with the gateway',
  ADJUST_LEDGER: 'Adjust the ledger',
  LINK_TO_BOOKING: 'Link to a booking',
  ESCALATE_TO_GATEWAY: 'Escalate to the gateway',
};
export const resolutionLabel = (action: string | null | undefined): string =>
  action ? (RESOLUTION_LABEL[action] ?? action) : '—';

// --- Reports (F-09) ----------------------------------------------------------------------------

/** Where a report's own fixed wording goes, kept in one place: what each kind of column holds. */
export type ReportColumnKind = 'text' | 'date' | 'count' | 'paise';
