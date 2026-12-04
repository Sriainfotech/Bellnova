import type { Tone } from '@bellnova/ui';

/**
 * Plain-language wording for the codes the Finance screens receive. Presentation only: which states,
 * accounts and statuses exist, and what each amount is, is decided by the backend. Money arrives as
 * whole paise and is only formatted here, never calculated.
 */

/** 123456 paise → "₹1,234.56" (negative amounts keep their sign). */
export function formatMoney(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const rest = String(abs % 100).padStart(2, '0');
  const grouped = new Intl.NumberFormat('en-IN').format(rupees);
  return `${negative ? '−' : ''}₹${grouped}.${rest}`;
}

/** Rupees typed by a person ("1,250.5") → whole paise, or null when it is not a valid amount. */
export function rupeesToPaise(text: string): number | null {
  const clean = text.replace(/[,\s₹]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ''] = clean.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

// --- Payments (F-04) ---------------------------------------------------------------------------

export const PAYMENT_STATE_LABEL: Record<string, string> = {
  CAPTURED: 'Captured',
  AWAITING_CAPTURE: 'Awaiting capture',
  FAILED: 'Failed',
  RETRY_SENT: 'Retry link sent',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded',
  BILLED_TO_INSTITUTION: 'On hospital invoice',
  AWAITING_PAYMENT: 'Awaiting payment',
  NOT_BILLABLE: 'Not billable',
};

export const paymentStateTone = (state: string): Tone =>
  state === 'CAPTURED'
    ? 'success'
    : state === 'AWAITING_CAPTURE' || state === 'FAILED'
      ? 'warning'
      : state === 'RETRY_SENT'
        ? 'info'
        : 'neutral';

export const paymentStateLabel = (state: string): string => PAYMENT_STATE_LABEL[state] ?? state;

export const PAYMENT_FILTERS = [
  { id: 'ALL', label: 'All' },
  { id: 'NEEDS_ACTION', label: 'Needs action' },
  { id: 'CAPTURED', label: 'Captured' },
  { id: 'FAILED', label: 'Failed' },
  { id: 'REFUNDS', label: 'Refunds' },
] as const;

export const METHOD_LABEL: Record<string, string> = {
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank transfer',
  GATEWAY: 'Online (gateway)',
};
export const methodLabel = (method: string | null | undefined): string =>
  method ? (METHOD_LABEL[method] ?? method) : '—';

export const CHANNEL_LABEL: Record<string, string> = {
  PATIENT: 'Patient app',
  HOSPITAL: 'Hospital',
};
export const channelLabel = (channel: string): string => CHANNEL_LABEL[channel] ?? channel;

export const PAYMENT_RECORD_LABEL: Record<string, string> = {
  AUTHORISED: 'Authorised',
  SUCCEEDED: 'Captured',
  FAILED: 'Failed',
};

/** "mock" is always said out loud so a development stand-in is never mistaken for a live provider. */
export const GATEWAY_MODE_LABEL: Record<string, string> = {
  mock: 'Mock payment gateway (development)',
  live: 'Live payment gateway',
  not_configured: 'No payment gateway configured',
  not_used: 'No gateway involved',
};
export const gatewayModeLabel = (mode: string): string => GATEWAY_MODE_LABEL[mode] ?? mode;

export const ADAPTER_MODE_LABEL: Record<string, string> = {
  mock: 'a mock adapter (nothing was really sent)',
  live: 'the live adapter',
  not_configured: 'no adapter (not configured, nothing was sent)',
};
export const adapterModeLabel = (mode: string): string => ADAPTER_MODE_LABEL[mode] ?? mode;

// --- Tariffs (F-02) ----------------------------------------------------------------------------

export const TARIFF_STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  PENDING_SIGNOFF: 'Pending sign-off',
  APPROVED: 'Approved',
  ACTIVE: 'Published',
  RETIRED: 'Retired',
};
export const tariffStatusLabel = (status: string): string => TARIFF_STATUS_LABEL[status] ?? status;

export const tariffStatusTone = (status: string): Tone =>
  status === 'ACTIVE'
    ? 'success'
    : status === 'APPROVED' || status === 'PENDING_SIGNOFF'
      ? 'info'
      : status === 'DRAFT'
        ? 'warning'
        : 'neutral';

/** The steps of the lifecycle in order, for the progress line. */
export const TARIFF_STEPS = ['DRAFT', 'PENDING_SIGNOFF', 'APPROVED', 'ACTIVE'] as const;

export const SERVICE_CATEGORY_LABEL: Record<string, string> = {
  BLS: 'Basic life support (BLS)',
  ALS: 'Advanced life support (ALS)',
  PATIENT_TRANSPORT: 'Patient transport',
};
export const serviceCategoryLabel = (code: string): string => SERVICE_CATEGORY_LABEL[code] ?? code;

// --- Ledger (F-06) -----------------------------------------------------------------------------

export const LEDGER_ACCOUNT_LABEL: Record<string, string> = {
  CUSTOMER_RECEIVABLE: 'Customer receivable',
  CASH_AND_BANK: 'Cash and bank',
  PLATFORM_REVENUE: 'Platform revenue',
  PARTNER_PAYABLE: 'Partner payable',
  TAX_PAYABLE: 'Tax payable',
};
export const ledgerAccountLabel = (account: string): string =>
  LEDGER_ACCOUNT_LABEL[account] ?? account;

export const ENTRY_TYPE_LABEL: Record<string, string> = {
  INVOICE: 'Invoice',
  PAYMENT: 'Payment',
  REFUND: 'Refund',
  ADJUSTMENT: 'Adjustment',
  SETTLEMENT: 'Settlement',
};
export const entryTypeLabel = (type: string): string => ENTRY_TYPE_LABEL[type] ?? type;

// --- Hospital invoices (F-05) ------------------------------------------------------------------

export const HOSPITAL_INVOICE_STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  ISSUED: 'Issued',
  PAID: 'Paid',
};
export const hospitalInvoiceTone = (status: string): Tone =>
  status === 'PAID' ? 'success' : status === 'ISSUED' ? 'info' : 'warning';

export const PAYMENT_STATUS_LABEL: Record<string, string> = {
  UNPAID: 'Unpaid',
  PART_PAID: 'Part paid',
  PAID: 'Paid',
  ON_CREDIT: 'On hospital credit',
  REFUNDED: 'Refunded',
};
export const paymentStatusLabel = (status: string): string =>
  PAYMENT_STATUS_LABEL[status] ?? status;

export const BILLING_STATUS_LABEL: Record<string, string> = {
  QUOTE_REQUIRED: 'Quote required',
  ESTIMATED: 'Estimated',
  AWAITING_INVOICE: 'Awaiting invoice',
  INVOICED: 'Invoiced',
  NOT_BILLABLE: 'Not billable',
};
export const billingStatusLabel = (status: string): string =>
  BILLING_STATUS_LABEL[status] ?? status;

/** Like rupeesToPaise, for a ledger line: "-250" is allowed (a negative amount lowers the account). */
export function signedRupeesToPaise(text: string): number | null {
  const trimmed = text.trim();
  const negative = trimmed.startsWith('-');
  const paise = rupeesToPaise(negative ? trimmed.slice(1) : trimmed);
  return paise === null || paise === 0 ? null : negative ? -paise : paise;
}
