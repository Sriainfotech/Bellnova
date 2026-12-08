import type { DataSource, EntityManager } from 'typeorm';
import { ANALYTICS_TIME_ZONE } from './analytics-rules';

/**
 * The metric catalogue and the one piece of SQL that computes it (P6-D2, P6-D3). The rollup stores what
 * `computeMetrics` returns, and a request for a day that has not been rolled up yet computes it with the same
 * function, so a rolled-up day, a live day and a backfilled day cannot disagree.
 *
 * Every date is an IST calendar day. `dimension_key` and `dimension_value` are '' for a total. Nothing here reads a
 * name, an address, a phone number or free text: only counts, durations, money in paise and ids.
 */

export const MARKER = 'rollup.complete';

export const M = {
  bookingsCreated: 'bookings.created',
  bookingsCompleted: 'bookings.completed',
  bookingsCancelled: 'bookings.cancelled',
  reassignments: 'dispatch.reassignments',
  acceptMedian: 'time_to_accept.median_seconds',
  acceptSamples: 'time_to_accept.samples',
  offers: 'offers.count',
  firstOffers: 'offers.first.count',
  firstOffersAccepted: 'offers.first.accepted',
  escalations: 'incidents.escalations',
  incidentsCreated: 'incidents.created',
  incidentTurnaround: 'incidents.turnaround_median_seconds',
  incidentTurnaroundSamples: 'incidents.turnaround_samples',
  complaintsCreated: 'complaints.created',
  complaintTurnaround: 'complaints.turnaround_median_seconds',
  complaintTurnaroundSamples: 'complaints.turnaround_samples',
  grossValue: 'money.gross_booking_value_paise',
  collections: 'money.collections_paise',
  platformRevenue: 'money.platform_revenue_paise',
  partnerPayable: 'money.partner_payable_paise',
  paymentAttempts: 'payments.attempts',
  paymentFailures: 'payments.failed',
  activeVehicles: 'utilisation.active_vehicles',
  partnerTrips: 'partner.trips',
  partnerOffers: 'partner.offers',
  partnerOffersAccepted: 'partner.offers_accepted',
  partnerRatingSum: 'partner.rating_sum',
  partnerRatingCount: 'partner.rating_count',
  hospitalTransfers: 'hospital.transfers',
  hospitalArrivalMedian: 'hospital.arrival_median_seconds',
  hospitalArrivalSamples: 'hospital.arrival_samples',
} as const;

export interface MetricRow {
  day: string;
  metricKey: string;
  dimensionKey: string;
  dimensionValue: string;
  value: number;
}

interface RawRow {
  day: string;
  k: string;
  dk: string;
  dv: string;
  v: string | number;
}

const TZ = ANALYTICS_TIME_ZONE;
/** The window: from the start of day $1 to the end of day $2, both IST. */
const WINDOW = `(SELECT ($1::date)::timestamp AT TIME ZONE '${TZ}' AS s,
                       (($2::date + 1))::timestamp AT TIME ZONE '${TZ}' AS e) w`;
const DAY = (column: string) => `to_char((${column} AT TIME ZONE '${TZ}')::date, 'YYYY-MM-DD')`;

const QUERIES: readonly string[] = [
  // Bookings created, in total and by category and channel.
  `WITH b AS (
     SELECT ${DAY('b.created_at')} AS day, b.service_category_code AS cat, b.channel
       FROM bookings b, ${WINDOW} WHERE b.created_at >= w.s AND b.created_at < w.e)
   SELECT day, '${M.bookingsCreated}' k, '' dk, '' dv, count(*) v FROM b GROUP BY day
   UNION ALL SELECT day, '${M.bookingsCreated}', 'category', cat, count(*) FROM b GROUP BY day, cat
   UNION ALL SELECT day, '${M.bookingsCreated}', 'channel', channel, count(*) FROM b GROUP BY day, channel`,

  // Completions, cancellations (with the reason code) and reassignments, by the day the event happened.
  `SELECT ${DAY('h.occurred_at')} AS day, '${M.bookingsCompleted}' k, '' dk, '' dv, count(*) v
     FROM booking_status_history h, ${WINDOW}
    WHERE h.to_status = 'COMPLETED' AND h.occurred_at >= w.s AND h.occurred_at < w.e GROUP BY 1
   UNION ALL
   SELECT ${DAY('h.occurred_at')}, '${M.bookingsCancelled}', '', '', count(*)
     FROM booking_status_history h, ${WINDOW}
    WHERE h.to_status = 'CANCELLED' AND h.occurred_at >= w.s AND h.occurred_at < w.e GROUP BY 1
   UNION ALL
   SELECT ${DAY('h.occurred_at')}, '${M.bookingsCancelled}', 'reason', COALESCE(b.cancellation_reason_code, 'UNSPECIFIED'), count(*)
     FROM booking_status_history h JOIN bookings b ON b.id = h.booking_id, ${WINDOW}
    WHERE h.to_status = 'CANCELLED' AND h.occurred_at >= w.s AND h.occurred_at < w.e GROUP BY 1, 4
   UNION ALL
   SELECT ${DAY('h.occurred_at')}, '${M.reassignments}', '', '', count(*)
     FROM booking_status_history h, ${WINDOW}
    WHERE h.metadata ? 'reassignedFromVehicleId' AND h.occurred_at >= w.s AND h.occurred_at < w.e GROUP BY 1`,

  // Median time to accept, for bookings created that day that were accepted.
  `WITH t AS (
     SELECT ${DAY('b.created_at')} AS day, extract(epoch FROM a.at - b.created_at) AS secs
       FROM bookings b
       JOIN LATERAL (SELECT min(occurred_at) AS at FROM booking_status_history
                      WHERE booking_id = b.id AND to_status = 'ACCEPTED') a ON a.at IS NOT NULL,
       ${WINDOW}
      WHERE b.created_at >= w.s AND b.created_at < w.e)
   SELECT day, '${M.acceptMedian}' k, '' dk, '' dv, percentile_cont(0.5) WITHIN GROUP (ORDER BY secs) v FROM t GROUP BY day
   UNION ALL SELECT day, '${M.acceptSamples}', '', '', count(*) FROM t GROUP BY day`,

  // Hospital bookings per hospital, and the median time from Accepted to Arrived.
  `SELECT ${DAY('b.created_at')} AS day, '${M.hospitalTransfers}' k, 'hospital' dk, b.hospital_organization_id::text dv, count(*) v
     FROM bookings b, ${WINDOW}
    WHERE b.channel = 'HOSPITAL' AND b.created_at >= w.s AND b.created_at < w.e GROUP BY 1, 4
   UNION ALL
   SELECT ${DAY('b.created_at')}, '${M.hospitalArrivalMedian}', 'hospital', b.hospital_organization_id::text,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM x.arrived - x.accepted))
     FROM bookings b
     JOIN LATERAL (SELECT min(occurred_at) FILTER (WHERE to_status = 'ACCEPTED') AS accepted,
                          min(occurred_at) FILTER (WHERE to_status = 'ARRIVED') AS arrived
                     FROM booking_status_history WHERE booking_id = b.id) x
       ON x.accepted IS NOT NULL AND x.arrived IS NOT NULL, ${WINDOW}
    WHERE b.channel = 'HOSPITAL' AND b.created_at >= w.s AND b.created_at < w.e GROUP BY 1, 4
   UNION ALL
   SELECT ${DAY('b.created_at')}, '${M.hospitalArrivalSamples}', 'hospital', b.hospital_organization_id::text, count(*)
     FROM bookings b
     JOIN LATERAL (SELECT min(occurred_at) FILTER (WHERE to_status = 'ACCEPTED') AS accepted,
                          min(occurred_at) FILTER (WHERE to_status = 'ARRIVED') AS arrived
                     FROM booking_status_history WHERE booking_id = b.id) x
       ON x.accepted IS NOT NULL AND x.arrived IS NOT NULL, ${WINDOW}
    WHERE b.channel = 'HOSPITAL' AND b.created_at >= w.s AND b.created_at < w.e GROUP BY 1, 4`,

  // Offers by outcome, and the first offer of each booking (the acceptance rate), per day and per partner.
  `WITH o AS (
     SELECT ${DAY('o.offered_at')} AS day, o.status, o.organization_id::text AS org
       FROM dispatch_offers o, ${WINDOW} WHERE o.offered_at >= w.s AND o.offered_at < w.e)
   SELECT day, '${M.offers}' k, 'status' dk, status dv, count(*) v FROM o GROUP BY day, status
   UNION ALL SELECT day, '${M.partnerOffers}', 'org', org, count(*) FROM o GROUP BY day, org
   UNION ALL SELECT day, '${M.partnerOffersAccepted}', 'org', org, count(*) FROM o WHERE status = 'ACCEPTED' GROUP BY day, org`,
  `WITH f AS (
     SELECT DISTINCT ON (o.booking_id) ${DAY('o.offered_at')} AS day, o.status
       FROM dispatch_offers o, ${WINDOW}
      WHERE o.offered_at >= w.s AND o.offered_at < w.e
        AND NOT EXISTS (SELECT 1 FROM dispatch_offers p
                         WHERE p.booking_id = o.booking_id AND p.offered_at < o.offered_at)
      ORDER BY o.booking_id, o.offered_at)
   SELECT day, '${M.firstOffers}' k, '' dk, '' dv, count(*) v FROM f GROUP BY day
   UNION ALL SELECT day, '${M.firstOffersAccepted}', '', '', count(*) FROM f WHERE status = 'ACCEPTED' GROUP BY day`,

  // Quality: incidents and complaints by category (raised that day), escalations, median turnaround.
  `WITH i AS (
     SELECT ${DAY('i.created_at')} AS day, i.category_code AS cat,
            extract(epoch FROM i.resolved_at - i.created_at) AS secs
       FROM incidents i, ${WINDOW} WHERE i.created_at >= w.s AND i.created_at < w.e)
   SELECT day, '${M.incidentsCreated}' k, '' dk, '' dv, count(*) v FROM i GROUP BY day
   UNION ALL SELECT day, '${M.incidentsCreated}', 'category', cat, count(*) FROM i GROUP BY day, cat
   UNION ALL SELECT day, '${M.incidentTurnaround}', 'category', cat, percentile_cont(0.5) WITHIN GROUP (ORDER BY secs)
     FROM i WHERE secs IS NOT NULL GROUP BY day, cat
   UNION ALL SELECT day, '${M.incidentTurnaroundSamples}', 'category', cat, count(*) FROM i WHERE secs IS NOT NULL GROUP BY day, cat`,
  `SELECT ${DAY('i.last_escalated_at')} AS day, '${M.escalations}' k, '' dk, '' dv, count(*) v
     FROM incidents i, ${WINDOW}
    WHERE i.escalation_level > 1 AND i.last_escalated_at >= w.s AND i.last_escalated_at < w.e GROUP BY 1`,
  `WITH c AS (
     SELECT ${DAY('c.created_at')} AS day, c.category AS cat,
            extract(epoch FROM c.resolved_at - c.created_at) AS secs
       FROM complaints c, ${WINDOW} WHERE c.created_at >= w.s AND c.created_at < w.e)
   SELECT day, '${M.complaintsCreated}' k, '' dk, '' dv, count(*) v FROM c GROUP BY day
   UNION ALL SELECT day, '${M.complaintsCreated}', 'category', cat, count(*) FROM c GROUP BY day, cat
   UNION ALL SELECT day, '${M.complaintTurnaround}', 'category', cat, percentile_cont(0.5) WITHIN GROUP (ORDER BY secs)
     FROM c WHERE secs IS NOT NULL GROUP BY day, cat
   UNION ALL SELECT day, '${M.complaintTurnaroundSamples}', 'category', cat, count(*) FROM c WHERE secs IS NOT NULL GROUP BY day, cat`,

  // Money, all in paise: invoices issued, payments by method, ledger movement.
  `SELECT ${DAY('i.issued_at')} AS day, '${M.grossValue}' k, '' dk, '' dv, sum(i.total_paise) v
     FROM invoices i, ${WINDOW} WHERE i.issued_at >= w.s AND i.issued_at < w.e GROUP BY 1`,
  `WITH p AS (
     SELECT ${DAY('COALESCE(p.captured_at, p.created_at)')} AS day, p.method, p.status, p.amount_paise
       FROM payments p, ${WINDOW}
      WHERE COALESCE(p.captured_at, p.created_at) >= w.s AND COALESCE(p.captured_at, p.created_at) < w.e
        AND p.status IN ('SUCCEEDED', 'FAILED'))
   SELECT day, '${M.collections}' k, '' dk, '' dv, sum(amount_paise) v FROM p WHERE status = 'SUCCEEDED' GROUP BY day
   UNION ALL SELECT day, '${M.collections}', 'method', method, sum(amount_paise) FROM p WHERE status = 'SUCCEEDED' GROUP BY day, method
   UNION ALL SELECT day, '${M.paymentAttempts}', 'method', method, count(*) FROM p GROUP BY day, method
   UNION ALL SELECT day, '${M.paymentFailures}', 'method', method, count(*) FROM p WHERE status = 'FAILED' GROUP BY day, method`,
  `SELECT ${DAY('l.occurred_at')} AS day,
          CASE l.account WHEN 'PLATFORM_REVENUE' THEN '${M.platformRevenue}' ELSE '${M.partnerPayable}' END k,
          '' dk, '' dv, sum(l.amount_paise) v
     FROM ledger_entries l, ${WINDOW}
    WHERE l.account IN ('PLATFORM_REVENUE', 'PARTNER_PAYABLE') AND l.occurred_at >= w.s AND l.occurred_at < w.e
    GROUP BY 1, 2`,

  // Supply and partners: vehicles that completed a trip, trips per partner, ratings per partner.
  `WITH done AS (
     SELECT ${DAY('h.occurred_at')} AS day, b.service_category_code AS cat, b.assigned_vehicle_id AS vehicle,
            b.assigned_organization_id::text AS org
       FROM booking_status_history h JOIN bookings b ON b.id = h.booking_id, ${WINDOW}
      WHERE h.to_status = 'COMPLETED' AND h.occurred_at >= w.s AND h.occurred_at < w.e)
   SELECT day, '${M.activeVehicles}' k, 'category' dk, cat dv, count(DISTINCT vehicle) v FROM done WHERE vehicle IS NOT NULL GROUP BY day, cat
   UNION ALL SELECT day, '${M.partnerTrips}', 'org', org, count(*) FROM done WHERE org IS NOT NULL GROUP BY day, org`,
  `WITH r AS (
     SELECT ${DAY('f.created_at')} AS day, b.assigned_organization_id::text AS org, f.rating
       FROM trip_feedback f JOIN bookings b ON b.id = f.booking_id, ${WINDOW}
      WHERE f.created_at >= w.s AND f.created_at < w.e AND b.assigned_organization_id IS NOT NULL)
   SELECT day, '${M.partnerRatingSum}' k, 'org' dk, org dv, sum(rating) v FROM r GROUP BY day, org
   UNION ALL SELECT day, '${M.partnerRatingCount}', 'org', org, count(*) FROM r GROUP BY day, org`,
];

/** Computes every metric for each IST day from `from` to `to` (both included). Read-only. */
export async function computeMetrics(
  db: DataSource | EntityManager,
  from: string,
  to: string,
): Promise<MetricRow[]> {
  const rows: MetricRow[] = [];
  for (const sql of QUERIES) {
    const raw = await db.query<RawRow[]>(sql, [from, to]);
    for (const r of raw) {
      const value = Number(r.v);
      if (!Number.isFinite(value)) continue;
      rows.push({
        day: r.day,
        metricKey: r.k,
        dimensionKey: r.dk,
        dimensionValue: r.dv,
        value,
      });
    }
  }
  return rows;
}
