/**
 * One definition per KPI (D-23, P6-04): what it counts, over which window, in which time zone, and whether a
 * duration is a median or a mean. The API sends the text with each KPI so the screens show it as help text and
 * hold no definitions of their own. A target or threshold is never part of a definition (rule 3).
 */

export type KpiUnit = 'count' | 'percent' | 'seconds' | 'paise';

export interface KpiDefinition {
  label: string;
  unit: KpiUnit;
  definition: string;
}

const WINDOW =
  'Counted over the selected range of Indian Standard Time (IST) calendar days, ending today. Today is shown as it stands now.';
const MEDIAN =
  'A median: for each day the middle value, then the middle of those days weighted by how many trips each day had.';

export const KPI_DEFINITIONS = {
  'bookings.created': {
    label: 'Bookings',
    unit: 'count',
    definition: `Bookings created, by the IST day they were created. ${WINDOW}`,
  },
  'bookings.completed': {
    label: 'Completed trips',
    unit: 'count',
    definition: `Bookings that reached Completed, by the IST day they completed. ${WINDOW}`,
  },
  'bookings.completion_rate': {
    label: 'Completion rate',
    unit: 'percent',
    definition: `Completed trips divided by bookings created in the range, as a percentage. A trip created earlier can complete in the range, so the figure can pass 100 for a very short range. ${WINDOW}`,
  },
  'bookings.cancelled': {
    label: 'Cancellations',
    unit: 'count',
    definition: `Bookings that were cancelled, by the IST day of the cancellation. ${WINDOW}`,
  },
  'time_to_accept.median_seconds': {
    label: 'Median time to accept',
    unit: 'seconds',
    definition: `Time from a booking being created to the first moment it was Accepted by a crew, for bookings created in the range that were accepted. ${MEDIAN} ${WINDOW}`,
  },
  'offers.first_acceptance': {
    label: 'Offer acceptance (first offer)',
    unit: 'percent',
    definition: `Of the first offer made for each booking, the share the crew accepted. Later offers for the same booking are not counted here. ${WINDOW}`,
  },
  'dispatch.reassignments': {
    label: 'Reassignments',
    unit: 'count',
    definition: `Times a dispatcher moved a booking to another vehicle after assignment, by IST day. ${WINDOW}`,
  },
  'incidents.escalations': {
    label: 'Escalations',
    unit: 'count',
    definition: `Incidents that were escalated to a higher level, by the IST day of the last escalation. ${WINDOW}`,
  },
  'money.gross_booking_value_paise': {
    label: 'Gross booking value',
    unit: 'paise',
    definition: `Total of invoices issued, in whole paise, by the IST day of issue. It rests on the tariff in force, which may still be a placeholder. ${WINDOW}`,
  },
  'partners.active': {
    label: 'Active partners',
    unit: 'count',
    definition: 'Fleet partners that are Approved right now. A live count, not tied to the range.',
  },
  'vehicles.eligible': {
    label: 'Eligible vehicles',
    unit: 'count',
    definition:
      'Vehicles that pass every compliance rule right now. Eligible means allowed to be offered trips; it does not mean online or free. A live count, not tied to the range.',
  },
  'money.collections_paise': {
    label: 'Collections',
    unit: 'paise',
    definition: `Payments that succeeded, in whole paise, by the IST day of the payment. Cash held by the crew is included as recorded. ${WINDOW}`,
  },
  'money.platform_revenue_paise': {
    label: 'Platform fee',
    unit: 'paise',
    definition: `Net movement on the platform revenue account of the ledger, in whole paise, by the IST day of the entry. ${WINDOW}`,
  },
  'money.partner_payable_paise': {
    label: 'Partner payable',
    unit: 'paise',
    definition: `Net movement on the partner payable account of the ledger, in whole paise, by the IST day of the entry. Payouts reduce it. ${WINDOW}`,
  },
  'payments.failure_rate': {
    label: 'Failure rate',
    unit: 'percent',
    definition: `Failed payments divided by all payments that succeeded or failed, per method. Authorised-only payments are not counted. ${WINDOW}`,
  },
  'complaints.created': {
    label: 'Complaints',
    unit: 'count',
    definition: `Complaints raised, by category and the IST day they were raised. The complaint text is never shown here. ${WINDOW}`,
  },
  'incidents.created': {
    label: 'Incidents',
    unit: 'count',
    definition: `Incidents reported, by category and the IST day they were reported. ${WINDOW}`,
  },
  turnaround: {
    label: 'Median turnaround',
    unit: 'seconds',
    definition: `Time from being raised to being resolved, for items raised in the range that are resolved. Open items are not counted. ${MEDIAN} ${WINDOW}`,
  },
  'partners.acceptance': {
    label: 'Acceptance',
    unit: 'percent',
    definition: `Offers the partner's crews accepted divided by offers made to them, for offers made in the range. ${WINDOW}`,
  },
  'partners.rating': {
    label: 'Average rating',
    unit: 'count',
    definition: `Mean of the 1 to 5 star ratings patients gave for trips the partner served, for ratings given in the range. Shown with the number of ratings. ${WINDOW}`,
  },
  'partners.payable_balance_paise': {
    label: 'Payable (ledger)',
    unit: 'paise',
    definition:
      'What the partner is owed right now: the sum of its partner payable entries in the ledger, in whole paise. Not tied to the range. Only people who may read finance see it.',
  },
  'hospitals.arrival_median_seconds': {
    label: 'Median time to arrive',
    unit: 'seconds',
    definition: `Time from a hospital booking being Accepted to the crew Arriving, for bookings created in the range. ${MEDIAN} No on-time target has been signed off, so no on-time percentage is shown. ${WINDOW}`,
  },
  'vehicles.active': {
    label: 'Vehicles on trips',
    unit: 'count',
    definition: `Different vehicles that completed at least one trip, by category and IST day, added up over the range as vehicle-days. ${WINDOW}`,
  },
} as const satisfies Record<string, KpiDefinition>;

export type KpiKey = keyof typeof KPI_DEFINITIONS;

export interface Kpi {
  key: string;
  label: string;
  unit: KpiUnit;
  value: number | null;
  definition: string;
}

export function kpi(key: KpiKey, value: number | null): Kpi {
  const d: KpiDefinition = KPI_DEFINITIONS[key];
  return { key, label: d.label, unit: d.unit, value, definition: d.definition };
}
