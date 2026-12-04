import type { Tone } from '@bellnova/ui';

/**
 * Plain-language wording for the codes the Phase 3 screens receive. Presentation only: which statuses,
 * channels and adapter modes exist is decided by the backend.
 */

/** "membership_template.test_sent" or "SUPER_ADMIN" in words: "Membership template test sent". */
export function humanize(code: string): string {
  const words = code.replace(/[._]+/g, ' ').trim().toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : '';
}

// --- Organisations -----------------------------------------------------------------------------

export const ORG_STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  SETUP_PENDING: 'Being set up',
};

export const orgStatusTone = (status: string): Tone =>
  status === 'ACTIVE' ? 'success' : status === 'SUSPENDED' ? 'danger' : 'info';

export const ADMIN_STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
};

// --- Expiry buckets (A-06) ---------------------------------------------------------------------

export type ExpiryBucket = 'expired' | 'week' | 'fortnight' | 'month';

export const EXPIRY_BUCKETS: readonly { id: ExpiryBucket; label: string }[] = [
  { id: 'expired', label: 'Expired' },
  { id: 'week', label: 'Within 7 days' },
  { id: 'fortnight', label: 'Within 15 days' },
  { id: 'month', label: 'Within 30 days' },
];

/** Which A-06 group a document belongs to; null when it is further away than 30 days. */
export function expiryBucket(daysRemaining: number): ExpiryBucket | null {
  if (daysRemaining < 0) return 'expired';
  if (daysRemaining <= 7) return 'week';
  if (daysRemaining <= 15) return 'fortnight';
  if (daysRemaining <= 30) return 'month';
  return null;
}

export function daysLeftText(daysRemaining: number): string {
  if (daysRemaining < 0) {
    const ago = Math.abs(daysRemaining);
    return `Expired ${ago} ${ago === 1 ? 'day' : 'days'} ago`;
  }
  if (daysRemaining === 0) return 'Expires today';
  return `${daysRemaining} ${daysRemaining === 1 ? 'day' : 'days'} left`;
}

export const RUN_OUTCOME_LABEL: Record<string, string> = {
  RUNNING: 'Running',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
  SKIPPED: 'Skipped',
};

export const runOutcomeTone = (outcome: string): Tone =>
  outcome === 'COMPLETED'
    ? 'success'
    : outcome === 'FAILED'
      ? 'danger'
      : outcome === 'SKIPPED'
        ? 'warning'
        : 'info';

export const SUBJECT_TYPE_LABEL: Record<string, string> = {
  PARTNER: 'Partner',
  VEHICLE: 'Vehicle',
  CREW: 'Crew member',
};

// --- Configuration (A-09) ----------------------------------------------------------------------

export const TARGET_LABEL: Record<string, string> = {
  ZONE: 'Service zone',
  CATEGORY: 'Service category',
  SETTING: 'Platform setting',
};

export const ACTION_LABEL: Record<string, string> = {
  CREATE: 'Add',
  UPDATE: 'Change',
};

export const REQUEST_STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: 'Waiting for approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};

export const requestStatusTone = (status: string): Tone =>
  status === 'APPROVED' ? 'success' : status === 'REJECTED' ? 'danger' : 'warning';

export const ZONE_STATUS_LABEL: Record<string, string> = {
  PUBLISHED: 'Published',
  RETIRED: 'Retired',
};

export const SETTING_LABEL: Record<string, string> = {
  OFFER_RESPONSE_TIMEOUT_SECONDS: 'How long a driver has to answer an offer (seconds)',
  DISPATCH_RANKING_WEIGHTS: 'How candidate ambulances are ranked (weights)',
};

export const settingLabel = (key: string): string => SETTING_LABEL[key] ?? humanize(key);

/** A stored setting value in words; nothing is shown as a number until a person has signed one off. */
export function formatSettingValue(value: number | Record<string, number> | undefined): string {
  if (value === undefined) return 'Not set yet';
  if (typeof value === 'number') return String(value);
  return Object.entries(value)
    .map(([name, weight]) => `${humanize(name)}: ${weight}`)
    .join(', ');
}

/** What a change request says it does, for the list: "Add Service zone: Demo East Zone". */
export function describeChange(item: { target: string; action: string; subject: string }): string {
  return `${ACTION_LABEL[item.action] ?? item.action} ${(TARGET_LABEL[item.target] ?? item.target).toLowerCase()}: ${item.subject}`;
}

// --- Notifications (A-11) ----------------------------------------------------------------------

export const CHANNEL_LABEL: Record<string, string> = {
  SMS: 'SMS',
  PUSH: 'Push',
  IN_APP: 'In-app',
  EMAIL: 'Email',
};

export const LANGUAGE_LABEL: Record<string, string> = {
  en: 'English',
  te: 'Telugu',
  hi: 'Hindi',
};

export const TEMPLATE_STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  ACTIVE: 'Active',
  RETIRED: 'Retired',
};

export const templateStatusTone = (status: string): Tone =>
  status === 'ACTIVE' ? 'success' : status === 'DRAFT' ? 'info' : 'neutral';

export const ADAPTER_MODE_LABEL: Record<string, string> = {
  mock: 'Mock: a development stand-in, nothing was really delivered',
  live: 'Sent through the live provider',
  not_configured: 'Provider not configured: nothing was sent',
};

export const DELIVERY_STATUS_LABEL: Record<string, string> = {
  QUEUED: 'Queued',
  SENT: 'Sent',
  FAILED: 'Failed',
  SKIPPED: 'Not sent',
};

export const deliveryTone = (status: string): Tone =>
  status === 'SENT'
    ? 'success'
    : status === 'FAILED'
      ? 'danger'
      : status === 'SKIPPED'
        ? 'warning'
        : 'info';

/** The `{{variable}}` names in a template, in order of first appearance, without repeats. */
export function templateVariables(body: string): string[] {
  return [...new Set([...body.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]!))];
}
