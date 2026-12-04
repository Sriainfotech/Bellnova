/**
 * Notification events, their allowed template variables, and rendering.
 * Variables deliberately exclude personal and clinical data (MILESTONE_5_PLAN §2).
 */
export const EVENT_VARIABLES = {
  BOOKING_CONFIRMED: ['reference', 'emergencyNumbers'],
  OFFER_RECEIVED: ['reference', 'serviceCategory', 'timeoutSeconds'],
  AMBULANCE_ASSIGNED: ['reference', 'vehicleRegistration'],
  AMBULANCE_ARRIVED: ['reference', 'vehicleRegistration'],
  TRIP_STARTED: ['reference'],
  TRIP_COMPLETED: ['reference'],
  BOOKING_CANCELLED: ['reference'],
  BOOKING_NOT_FULFILLED: ['reference', 'emergencyNumbers'],
  INVOICE_ISSUED: ['reference', 'invoiceNumber', 'amount'],
  PAYMENT_RECEIVED: ['reference', 'amount'],
  PAYMENT_RETRY_LINK: ['reference', 'amount'],
  DOCUMENT_EXPIRING: ['documentType', 'subjectLabel', 'expiryDate', 'daysRemaining'],
  INCIDENT_ALERT: ['reference', 'severity', 'category'],
  INCIDENT_ESCALATED: ['reference', 'severity', 'level'],
  COMPLAINT_RECEIVED: ['reference', 'bookingReference'],
  LOW_RATING_ALERT: ['bookingReference', 'rating'],
  STAFF_INVITED: ['organizationName'],
} as const satisfies Record<string, readonly string[]>;

export type NotificationEvent = keyof typeof EVENT_VARIABLES;
export const NOTIFICATION_EVENTS = Object.keys(EVENT_VARIABLES) as NotificationEvent[];

export const CHANNELS = ['SMS', 'PUSH', 'IN_APP', 'EMAIL'] as const;
export type Channel = (typeof CHANNELS)[number];

export const LANGUAGES = ['en', 'te', 'hi'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Example values for the template editor's preview and test-send. Fictional: no real person or booking. */
export const SAMPLE_VARIABLES: Record<string, string> = {
  reference: 'BN-SAMPLE-0001',
  emergencyNumbers: '108, 112',
  serviceCategory: 'BLS',
  timeoutSeconds: '30',
  vehicleRegistration: 'TS09 AB 1234',
  invoiceNumber: 'INV-SAMPLE-0001',
  amount: '₹1,000.00',
  documentType: 'Vehicle insurance',
  subjectLabel: 'TS09 AB 1234',
  expiryDate: '2026-12-31',
  daysRemaining: '7',
  severity: 'HIGH',
  category: 'Vehicle breakdown',
  level: '1',
  bookingReference: 'BN-SAMPLE-0001',
  rating: '2',
  organizationName: 'Sample Hospital',
};

/** Maximum SMS body length we accept for a single template (multi-part SMS allowed). */
export const SMS_MAX_LENGTH = 480;

const PLACEHOLDER = /\{\{\s*([a-zA-Z]+)\s*\}\}/g;

/** Returns the problems with a template body for an event (empty = valid). */
export function validateTemplate(
  event: NotificationEvent,
  channel: Channel,
  body: string,
  title: string | null,
): string[] {
  const allowed = new Set<string>(EVENT_VARIABLES[event]);
  const problems: string[] = [];
  for (const text of [body, title ?? '']) {
    for (const match of text.matchAll(PLACEHOLDER)) {
      if (!allowed.has(match[1])) problems.push(`Unknown variable {{${match[1]}}} for ${event}`);
    }
    if (/\{\{|\}\}/.test(text.replace(PLACEHOLDER, ''))) problems.push('Malformed {{placeholder}}');
  }
  if (channel === 'SMS' && body.length > SMS_MAX_LENGTH) {
    problems.push(`SMS body exceeds ${SMS_MAX_LENGTH} characters`);
  }
  if (channel !== 'SMS' && !title) problems.push(`${channel} templates need a title`);
  return problems;
}

/** Replaces {{variables}}; a missing value renders as an empty string. */
export function render(text: string, variables: Partial<Record<string, string>>): string {
  return text
    .replace(PLACEHOLDER, (_m, name: string) => variables[name] ?? '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** "₹1,234.50" from paise (Indian digit grouping). */
export function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return `₹${rupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
