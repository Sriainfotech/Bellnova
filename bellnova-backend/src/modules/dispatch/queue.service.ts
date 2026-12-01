import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import type { BookingStatus } from './booking-rules';
import { BookingsService } from './bookings.service';
import { QUEUE_SEGMENTS, segmentsFor, type QueueSegment } from './queue-segments';

export const QUEUE_STATUSES: BookingStatus[] = [
  'CREATED',
  'VALIDATED',
  'SEARCHING',
  'OFFERED',
  'ACCEPTED',
  'EN_ROUTE',
  'ARRIVED',
  'ON_TRIP',
  'AT_DESTINATION',
];
const ACTIVE_BOOKINGS_SAFETY_CAP = 10_000;
const AWAITING: BookingStatus[] = ['CREATED', 'VALIDATED', 'SEARCHING', 'OFFERED'];

/** Read models for the Command Centre queue and its KPIs (Milestone 7b). */
@Injectable()
export class QueueService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly bookings: BookingsService,
    @Inject(ConfigService) private readonly config: AppConfigService,
  ) {}

  private get lateMinutes(): number {
    return this.config.get('ESCALATION_LATE_ARRIVAL_MINUTES', { infer: true });
  }

  /** When each booking was last accepted by an ambulance partner. */
  private async acceptedAt(bookingIds: string[]): Promise<Map<string, Date>> {
    if (bookingIds.length === 0) return new Map();
    const rows = await this.dataSource.query<{ booking_id: string; at: Date }[]>(
      `SELECT booking_id, max(occurred_at) AS at
         FROM booking_status_history
        WHERE to_status = 'ACCEPTED' AND booking_id = ANY($1::uuid[])
        GROUP BY booking_id`,
      [bookingIds],
    );
    return new Map(rows.map((r) => [r.booking_id, new Date(r.at)]));
  }

  /** Active bookings with the segments the backend assigns them. Oldest first. */
  /**
   * One page of the queue, oldest first. Segments and counts are always computed over ALL active
   * bookings (never a truncated list), then the optional segment filter and the page are applied.
   */
  async queue(options: { limit?: number; offset?: number; segment?: string } = {}) {
    const { items } = await this.snapshot();
    const filtered = options.segment
      ? items.filter((b) => (b.segments as string[]).includes(options.segment as string))
      : items;
    const offset = options.offset ?? 0;
    return filtered.slice(offset, offset + (options.limit ?? 100));
  }

  /** The queue plus the (database) time it was read at, so clients can judge freshness from server time. */
  private async snapshot() {
    // The database clock decides "how old" and "how late", exactly as the escalation board does, so the
    // two never disagree because the app server and the database clocks differ a little.
    const [{ now: dbNow }] = await this.dataSource.query<{ now: Date }[]>('SELECT now() AS now');
    const now = new Date(dbNow);
    // A generous safety cap only; paging happens below. Counts must never come from a truncated list.
    const active = await this.bookings.listActive(QUEUE_STATUSES, ACTIVE_BOOKINGS_SAFETY_CAP);
    const accepted = await this.acceptedAt(active.map((b) => b.id));
    const items = active.map((b) => ({
      ...this.bookings.safeSummary(b),
      ageSeconds: Math.round((now.getTime() - b.createdAt.getTime()) / 1000),
      needsAttention: b.searchExhaustedAt !== null,
      segments: segmentsFor(
        {
          channel: b.channel,
          status: b.status,
          searchExhaustedAt: b.searchExhaustedAt,
          acceptedAt: accepted.get(b.id) ?? null,
        },
        now,
        this.lateMinutes,
      ),
    }));
    return { generatedAt: now.toISOString(), items };
  }

  /** KPIs, segment counts and vehicle counts for the dashboard. */
  async overview() {
    const { items: queue, generatedAt } = await this.snapshot();
    const segments = Object.fromEntries(QUEUE_SEGMENTS.map((s) => [s, 0])) as Record<
      QueueSegment,
      number
    >;
    for (const item of queue) for (const s of item.segments) segments[s] += 1;

    const awaiting = queue.filter((b) => AWAITING.includes(b.status));
    const oldestWaiting = awaiting.reduce<number | null>(
      (max, b) => (max === null || b.ageSeconds > max ? b.ageSeconds : max),
      null,
    );

    const [last24h] = await this.dataSource.query<
      {
        completed: string;
        cancelled: string;
        failed: string;
        median_assignment: string | null;
      }[]
    >(
      `SELECT count(*) FILTER (WHERE status = 'COMPLETED')::text AS completed,
              count(*) FILTER (WHERE status = 'CANCELLED')::text AS cancelled,
              count(*) FILTER (WHERE status = 'FAILED')::text AS failed,
              (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (a.at - b2.created_at)))::text
                 FROM (SELECT booking_id, min(occurred_at) AS at
                         FROM booking_status_history
                        WHERE to_status = 'ACCEPTED'
                          AND booking_id IN (SELECT booking_id FROM booking_status_history
                                              WHERE to_status = 'ACCEPTED'
                                                AND occurred_at > now() - interval '24 hours')
                        GROUP BY booking_id) a
                 JOIN bookings b2 ON b2.id = a.booking_id
                WHERE a.at > now() - interval '24 hours') AS median_assignment
         FROM bookings
        WHERE status IN ('COMPLETED', 'CANCELLED', 'FAILED') AND updated_at > now() - interval '24 hours'`,
    );

    const [vehicles] = await this.dataSource.query<
      { online: string; busy: string; stale: string }[]
    >(
      `SELECT count(*) FILTER (WHERE status = 'ONLINE')::text AS online,
              count(*) FILTER (WHERE status = 'BUSY')::text AS busy,
              count(*) FILTER (WHERE last_location_at IS NULL
                                  OR last_location_at < now() - make_interval(secs => $1))::text AS stale
         FROM vehicle_availability
        WHERE status IN ('ONLINE', 'BUSY')`,
      [this.bookings.staleSeconds],
    );

    return {
      generatedAt,
      kpis: {
        activeBookings: queue.length,
        awaitingAssignment: awaiting.length,
        inProgress: queue.length - awaiting.length,
        oldestWaitingSeconds: oldestWaiting,
        completedLast24h: Number(last24h?.completed ?? 0),
        cancelledLast24h: Number(last24h?.cancelled ?? 0),
        failedLast24h: Number(last24h?.failed ?? 0),
        medianAssignmentSecondsLast24h:
          last24h?.median_assignment === null || last24h?.median_assignment === undefined
            ? null
            : Math.round(Number(last24h.median_assignment)),
      },
      segments,
      vehicles: {
        online: Number(vehicles?.online ?? 0),
        busy: Number(vehicles?.busy ?? 0),
        stale: Number(vehicles?.stale ?? 0),
      },
      scheduledBookingsSupported: false,
    };
  }
}
