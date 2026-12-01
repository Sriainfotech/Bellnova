'use client';

import {
  Button,
  DataTable,
  FilterChips,
  LiveStatusBar,
  Notice,
  StatGrid,
  StatTile,
  StatusBadge,
} from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import type { components } from '@/api/schema';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { formatDuration } from '@/live/freshness';
import type { FeedEvent } from '@/live/live-feed';
import { useLiveData } from '@/live/use-live-data';
import { ApiErrorPanel } from '@/ui/api-error-panel';
import { humanize, SEGMENT_LABEL, segmentTone, statusTone } from './format';

type QueueItem = components['schemas']['QueueItemResponse'];
type Overview = components['schemas']['DispatchOverviewResponse'];

const SEGMENT_ORDER = ['EMERGENCY', 'SCHEDULED', 'HOSPITAL', 'UNFULFILLED', 'DELAYED'] as const;
type Segment = (typeof SEGMENT_ORDER)[number];

const serverTimeOf = (data: { overview: Overview }) => data.overview.generatedAt;

// A booking changed: re-read the queue and the numbers. (Other events do not affect this screen.)
const isBookingChange = (event: FeedEvent) => event.name === 'booking.status';

const PAGE_SIZE = 100;

/** The live queue and dashboard. Every number, segment and status comes from the backend. */
export function LiveOperations() {
  const { api } = useSession();
  const [segment, setSegment] = useState('ALL');
  const [limit, setLimit] = useState(PAGE_SIZE);

  const load = useCallback(async () => {
    // The backend filters by segment and pages; counts always cover every active booking.
    const [queue, overview] = await Promise.all([
      api.GET('/api/v1/dispatch/queue', {
        params: { query: { limit, ...(segment === 'ALL' ? {} : { segment: segment as Segment }) } },
      }),
      api.GET('/api/v1/dispatch/overview'),
    ]);
    return { key: `${segment}:${limit}`, queue: unwrap(queue), overview: unwrap(overview) };
  }, [api, segment, limit]);

  const live = useLiveData({ load, isRelevant: isBookingChange, serverTimeOf });
  const stale = live.state === 'stale';

  if (live.data === null) {
    return live.error ? (
      <ApiErrorPanel error={live.error} />
    ) : (
      <p role="status" aria-live="polite">
        Loading live operations…
      </p>
    );
  }

  const { queue, overview } = live.data;
  // Right after a filter change the previous rows are still on screen until the new page arrives:
  // never show them under the new filter.
  const rowsMatchFilter = live.data.key === `${segment}:${limit}`;
  const total =
    segment === 'ALL' ? overview.kpis.activeBookings : overview.segments[segment as Segment];
  const elapsed = live.syncedAt !== null && !stale ? (live.now - live.syncedAt) / 1000 : 0;

  return (
    <>
      <LiveStatusBar
        state={live.state}
        updatedText={live.updatedText}
        pollSeconds={live.pollSeconds}
      />
      {live.error ? <ApiErrorPanel error={live.error} /> : null}

      <Kpis overview={overview} stale={stale} />

      <h2 id="queue-heading">Booking queue</h2>
      <FilterChips
        label="Queue segment"
        value={segment}
        onChange={(value) => {
          setSegment(value);
          setLimit(PAGE_SIZE);
        }}
        options={[
          { value: 'ALL', label: 'All', count: overview.kpis.activeBookings },
          ...SEGMENT_ORDER.map((s) => ({
            value: s,
            label: SEGMENT_LABEL[s] ?? s,
            count: overview.segments[s],
          })),
        ]}
      />
      {segment === 'SCHEDULED' && !overview.scheduledBookingsSupported ? (
        <Notice kind="info">Scheduled bookings are not available in this release.</Notice>
      ) : null}
      {rowsMatchFilter ? (
        <>
          <QueueTable items={queue} elapsedSeconds={elapsed} stale={stale} />
          <p className="live-updated" role="status">
            Showing {queue.length} of {total}.
          </p>
          {queue.length < total ? (
            <Button variant="secondary" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
              Show {Math.min(PAGE_SIZE, total - queue.length)} more
            </Button>
          ) : null}
        </>
      ) : (
        <p role="status" aria-live="polite">
          Loading…
        </p>
      )}
    </>
  );
}

function Kpis({ overview, stale }: { overview: Overview; stale: boolean }) {
  const k = overview.kpis;
  return (
    <section aria-labelledby="kpi-heading" data-stale={stale ? 'true' : undefined}>
      <h2 id="kpi-heading" className="visually-hidden">
        Key numbers
      </h2>
      <StatGrid>
        <StatTile label="Active bookings" value={k.activeBookings} />
        <StatTile label="Awaiting an ambulance" value={k.awaitingAssignment} />
        <StatTile label="In progress" value={k.inProgress} />
        <StatTile
          label="Longest wait"
          value={formatDuration(k.oldestWaitingSeconds)}
          hint="Oldest booking still awaiting an ambulance"
        />
        <StatTile
          label="Unfulfilled"
          value={overview.segments.UNFULFILLED}
          hint="No eligible ambulance found"
          tone={overview.segments.UNFULFILLED > 0 ? 'danger' : undefined}
        />
        <StatTile
          label="Delayed"
          value={overview.segments.DELAYED}
          hint="Late to arrive"
          tone={overview.segments.DELAYED > 0 ? 'warning' : undefined}
        />
        <StatTile
          label="Median time to assign"
          value={formatDuration(k.medianAssignmentSecondsLast24h)}
          hint="Last 24 hours"
        />
        <StatTile label="Completed" value={k.completedLast24h} hint="Last 24 hours" />
        <StatTile
          label="Cancelled or failed"
          value={k.cancelledLast24h + k.failedLast24h}
          hint="Last 24 hours"
        />
        <StatTile label="Ambulances available" value={overview.vehicles.online} />
        <StatTile label="Ambulances on a trip" value={overview.vehicles.busy} />
        <StatTile
          label="No recent location"
          value={overview.vehicles.stale}
          hint="On shift, location out of date"
          tone={overview.vehicles.stale > 0 ? 'warning' : undefined}
        />
      </StatGrid>
    </section>
  );
}

function QueueTable({
  items,
  elapsedSeconds,
  stale,
}: {
  items: QueueItem[];
  elapsedSeconds: number;
  stale: boolean;
}) {
  if (items.length === 0) {
    return (
      <p role="status" className="live-updated">
        {stale ? 'No bookings were listed at the last update.' : 'No bookings in this view.'}
      </p>
    );
  }
  return (
    <DataTable caption="Booking queue, oldest first" stale={stale}>
      <thead>
        <tr>
          <th scope="col">Reference</th>
          <th scope="col">Status</th>
          <th scope="col">Segments</th>
          <th scope="col">Service</th>
          <th scope="col">Pickup</th>
          <th scope="col">Waiting</th>
        </tr>
      </thead>
      <tbody>
        {items.map((b) => (
          <tr key={b.id} data-testid="queue-row">
            <th scope="row">
              <Link href={`/bookings/${b.id}`} aria-label={`Open booking ${b.reference}`}>
                {b.reference}
              </Link>
            </th>
            <td>
              <StatusBadge tone={statusTone(b.displayStatus)}>{humanize(b.status)}</StatusBadge>
            </td>
            <td>
              <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
                {b.segments.map((s) => (
                  <StatusBadge key={s} tone={segmentTone(s)}>
                    {SEGMENT_LABEL[s] ?? s}
                  </StatusBadge>
                ))}
              </span>
            </td>
            <td>{b.serviceCategory}</td>
            <td>{b.pickup.address}</td>
            <td>{formatDuration(b.ageSeconds + elapsedSeconds)}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}
