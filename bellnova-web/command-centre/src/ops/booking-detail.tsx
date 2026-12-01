'use client';

import {
  Button,
  Card,
  DataTable,
  DescriptionList,
  LiveStatusBar,
  Notice,
  StatusBadge,
  Timeline,
} from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import type { components } from '@/api/schema';
import { isApiError, unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import type { FeedEvent } from '@/live/live-feed';
import { useLiveData } from '@/live/use-live-data';
import { ApiErrorPanel } from '@/ui/api-error-panel';
import {
  formatClock,
  formatDateTime,
  formatDistance,
  humanize,
  shortId,
  statusTone,
} from './format';

type BookingTimeline = components['schemas']['BookingTimelineResponse'];
type RecordedDetail = components['schemas']['DispatchBookingDetailResponse'];

const serverTimeOf = (booking: BookingTimeline) => booking.generatedAt;

/**
 * One booking: status, route, assignment, timeline and offers, kept current by the live channel.
 *
 * Privacy: this live view carries NO free text and never reads patient data. Patient contact and every
 * free-text note (hospital reference, landmark, reasons) are loaded only when the person presses
 * "Show patient contact and notes"; the backend records each such view in the audit log.
 */
export function BookingDetail({ bookingId }: { bookingId: string }) {
  const { api } = useSession();

  const load = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/dispatch/bookings/{bookingId}/timeline', {
          params: { path: { bookingId } },
        }),
      ),
    [api, bookingId],
  );
  const isThisBooking = useCallback(
    (event: FeedEvent) => event.name === 'booking.status' && event.payload.bookingId === bookingId,
    [bookingId],
  );
  const live = useLiveData({ load, isRelevant: isThisBooking, serverTimeOf });
  const stale = live.state === 'stale';

  if (live.data === null) {
    if (isApiError(live.error) && live.error.status === 404) {
      return (
        <>
          <h1>Booking not found</h1>
          <Notice kind="warning" role="alert">
            This booking does not exist, or you cannot see it.
          </Notice>
          <BackLink />
        </>
      );
    }
    return live.error ? (
      <>
        <h1>Booking</h1>
        <ApiErrorPanel error={live.error} />
        <BackLink />
      </>
    ) : (
      <>
        <h1>Booking</h1>
        <p role="status" aria-live="polite">
          Loading booking…
        </p>
      </>
    );
  }

  const booking = live.data;
  return (
    <>
      <BackLink />
      <h1>
        Booking {booking.reference}{' '}
        <StatusBadge tone={statusTone(booking.displayStatus)}>
          {humanize(booking.status)}
        </StatusBadge>
      </h1>
      <p>
        <Link href={`/dispatch/${booking.id}`}>Open in the dispatch console</Link>
      </p>
      <LiveStatusBar
        state={live.state}
        updatedText={live.updatedText}
        pollSeconds={live.pollSeconds}
      />
      {live.error ? <ApiErrorPanel error={live.error} /> : null}

      <div className="page-grid page-grid-2" data-stale={stale ? 'true' : undefined}>
        <Card>
          <h2>Trip</h2>
          <DescriptionList
            items={[
              {
                term: 'Requested by',
                description: booking.channel === 'HOSPITAL' ? 'Hospital desk' : 'Patient or family',
              },
              { term: 'Service', description: booking.serviceCategory },
              { term: 'Pickup', description: booking.pickup.address },
              { term: 'Destination', description: booking.destination.address },
              {
                term: 'Ambulance',
                description: booking.assignedVehicleId
                  ? `Assigned (vehicle ${shortId(booking.assignedVehicleId)})`
                  : 'Not assigned yet',
              },
              ...(booking.noEligibleAmbulanceSince
                ? [
                    {
                      term: 'No eligible ambulance since',
                      description: formatDateTime(booking.noEligibleAmbulanceSince),
                    },
                  ]
                : []),
            ]}
          />
        </Card>

        <Card>
          <h2>Patient contact and notes</h2>
          <RecordedDetailsPanel bookingId={bookingId} />
        </Card>
      </div>

      <h2>Timeline</h2>
      <Card>
        <Timeline
          label="Booking timeline, oldest first"
          items={booking.timeline.map((entry, index) => ({
            id: `${entry.at}-${index}`,
            title: <strong>{humanize(entry.to)}</strong>,
            time: formatClock(entry.at),
            dateTime: entry.at,
          }))}
        />
      </Card>

      <h2>Ambulance offers</h2>
      <Offers offers={booking.offers} stale={stale} />
    </>
  );
}

function BackLink() {
  return (
    <p>
      <Link href="/">← Back to live operations</Link>
    </p>
  );
}

function Offers({ offers, stale }: { offers: BookingTimeline['offers']; stale: boolean }) {
  if (offers.length === 0) {
    return <p className="live-updated">No offers have been made yet.</p>;
  }
  return (
    <DataTable caption="Offers made to ambulances, oldest first" stale={stale}>
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col">Ambulance</th>
          <th scope="col">Distance</th>
          <th scope="col">Outcome</th>
          <th scope="col">Offered</th>
        </tr>
      </thead>
      <tbody>
        {offers.map((o) => (
          <tr key={o.id}>
            <td>{o.rank ?? '—'}</td>
            <td>{shortId(o.vehicleId)}</td>
            <td>{formatDistance(o.distanceM)}</td>
            <td>
              <StatusBadge
                tone={
                  o.status === 'ACCEPTED' ? 'success' : o.status === 'OFFERED' ? 'info' : 'neutral'
                }
              >
                {humanize(o.status)}
              </StatusBadge>{' '}
              {o.isOverride ? <StatusBadge tone="warning">Supervisor override</StatusBadge> : null}
            </td>
            <td>{formatClock(o.offeredAt)}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

/**
 * Patient contact and every free-text note stay hidden until asked for. Each reveal calls the audited
 * detail endpoint, which records one audit entry with the person's name.
 */
function RecordedDetailsPanel({ bookingId }: { bookingId: string }) {
  const { api } = useSession();
  const [detail, setDetail] = useState<RecordedDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function reveal() {
    setBusy(true);
    setError(null);
    try {
      setDetail(
        unwrap(
          await api.GET('/api/v1/dispatch/bookings/{bookingId}', {
            params: { path: { bookingId } },
          }),
        ),
      );
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (detail) {
    const notes = [
      ...(detail.hospitalReference
        ? [{ term: 'Hospital reference', description: detail.hospitalReference }]
        : []),
      ...(detail.pickup.landmark
        ? [{ term: 'Landmark', description: detail.pickup.landmark }]
        : []),
      ...(detail.statusReason ? [{ term: 'Status reason', description: detail.statusReason }] : []),
      ...detail.timeline
        .filter((t) => t.reason)
        .map((t) => ({
          term: `${humanize(t.to)} at ${formatClock(t.at)}`,
          description: t.reason as string,
        })),
      ...detail.offers
        .filter((o) => o.overrideReason || o.declineReason)
        .map((o) => ({
          term: `Offer ${shortId(o.vehicleId)}`,
          description: (o.overrideReason ?? o.declineReason) as string,
        })),
    ];
    return (
      <>
        <DescriptionList
          items={[
            { term: 'Name', description: detail.patient.name ?? '—' },
            { term: 'Phone', description: detail.patient.contactPhone },
            { term: 'Mobility needs', description: detail.patient.mobilityNeeds ?? '—' },
            { term: 'Notes', description: detail.patient.notes ?? '—' },
          ]}
        />
        <h3>Notes recorded on this booking</h3>
        {notes.length > 0 ? (
          <DescriptionList items={notes} />
        ) : (
          <p className="live-updated">No notes or reasons recorded.</p>
        )}
      </>
    );
  }
  return (
    <>
      <p>Hidden by default. Showing it is recorded in the audit log with your name.</p>
      {error ? <ApiErrorPanel error={error} /> : null}
      <Button variant="secondary" onClick={() => void reveal()} disabled={busy}>
        {busy ? 'Loading…' : 'Show patient contact and notes'}
      </Button>
    </>
  );
}
