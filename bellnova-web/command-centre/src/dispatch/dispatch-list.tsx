'use client';

import { DataTable, LiveStatusBar, StatusBadge } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDuration } from '@/live/freshness';
import type { FeedEvent } from '@/live/live-feed';
import { useLiveData } from '@/live/use-live-data';
import { humanize, SEGMENT_LABEL, segmentTone, statusTone } from '@/ops/format';
import { ApiErrorPanel } from '@/ui/api-error-panel';

type Overview = components['schemas']['DispatchOverviewResponse'];

const serverTimeOf = (data: { overview: Overview }) => data.overview.generatedAt;
const isBookingChange = (event: FeedEvent) => event.name === 'booking.status';

/**
 * The bookings a dispatcher can work on, oldest first, each linking to its dispatch console. Which
 * bookings are listed, and in what order, is the backend's decision.
 */
export function DispatchList() {
  const { api } = useSession();
  const load = useCallback(async () => {
    const [queue, overview] = await Promise.all([
      api.GET('/api/v1/dispatch/queue', { params: { query: { limit: 100 } } }),
      api.GET('/api/v1/dispatch/overview'),
    ]);
    return { queue: unwrap(queue), overview: unwrap(overview) };
  }, [api]);
  const live = useLiveData({ load, isRelevant: isBookingChange, serverTimeOf });
  const stale = live.state === 'stale';

  if (live.data === null) {
    return live.error ? (
      <ApiErrorPanel error={live.error} />
    ) : (
      <p role="status" aria-live="polite">
        Loading bookings…
      </p>
    );
  }
  const { queue, overview } = live.data;
  const elapsed = live.syncedAt !== null && !stale ? (live.now - live.syncedAt) / 1000 : 0;

  return (
    <>
      <LiveStatusBar
        state={live.state}
        updatedText={live.updatedText}
        pollSeconds={live.pollSeconds}
      />
      {live.error ? <ApiErrorPanel error={live.error} /> : null}
      {queue.length === 0 ? (
        <p role="status">There are no active bookings.</p>
      ) : (
        <>
          <DataTable caption="Bookings to dispatch, oldest first" stale={stale}>
            <thead>
              <tr>
                <th scope="col">Reference</th>
                <th scope="col">Status</th>
                <th scope="col">Segments</th>
                <th scope="col">Pickup</th>
                <th scope="col">Waiting</th>
                <th scope="col">Console</th>
              </tr>
            </thead>
            <tbody>
              {queue.map((b) => (
                <tr key={b.id} data-testid="dispatch-row">
                  <th scope="row">{b.reference}</th>
                  <td>
                    <StatusBadge tone={statusTone(b.displayStatus)}>
                      {humanize(b.status)}
                    </StatusBadge>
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
                  <td>{b.pickup.address}</td>
                  <td>{formatDuration(b.ageSeconds + elapsed)}</td>
                  <td>
                    <Link href={`/dispatch/${b.id}`} aria-label={`Open console for ${b.reference}`}>
                      Open console
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <p className="live-updated" role="status">
            Showing {queue.length} of {overview.kpis.activeBookings}.{' '}
            {queue.length < overview.kpis.activeBookings ? (
              <>
                The rest are on <Link href="/">Live operations</Link>.
              </>
            ) : null}
          </p>
        </>
      )}
    </>
  );
}
