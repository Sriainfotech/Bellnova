'use client';

import {
  Button,
  Card,
  DataTable,
  Dialog,
  LiveStatusBar,
  Notice,
  StatusBadge,
  TextArea,
} from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { components } from '@/api/schema';
import { isApiError, unwrap } from '@/api/errors';
import { PERMISSION } from '@/auth/permissions';
import { useSession } from '@/auth/session-provider';
import { formatDuration } from '@/live/freshness';
import type { FeedEvent } from '@/live/live-feed';
import { useLiveFeed } from '@/live/live-provider';
import { useLiveData } from '@/live/use-live-data';
import { getMapAdapter, type MapMarker } from '@/map/adapter';
import { formatDistance, humanize, statusTone } from '@/ops/format';
import { ApiErrorPanel } from '@/ui/api-error-panel';
import { useIdempotentAction, type ActionState } from './use-idempotent-action';

type Report = components['schemas']['CandidateReportResponse'];
type Candidate = components['schemas']['CandidateResponse'];

const serverTimeOf = (report: Report) => report.generatedAt;

/** How many not-eligible ambulances get a name drawn on the map (the rest are plain markers). */
const LABELLED_EXCLUDED = 12;

type Position = { lat: number; lng: number; at: string };

/**
 * The dispatch console for ONE booking.
 *
 * ADR-001: nothing here decides eligibility, ranking or which action is allowed. The candidates, their
 * ranks, breakdowns and every exclusion reason, and the list of actions the booking's state allows, are
 * the backend's answers, shown as received and in the order received. The screen only hides controls the
 * person's permissions do not include (the server still refuses them with 403, and that is handled).
 */
export function DispatchConsole({ bookingId }: { bookingId: string }) {
  const { api, can } = useSession();
  const { subscribe } = useLiveFeed();
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [positions, setPositions] = useState<Record<string, Position>>({});
  const [overrideTarget, setOverrideTarget] = useState<Candidate | null>(null);
  const [reassignOpen, setReassignOpen] = useState(false);

  const load = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/dispatch/bookings/{bookingId}/candidate-report', {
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

  // Live positions: moving ambulances update on the map and in their GPS age without re-ranking.
  useEffect(
    () =>
      subscribe((event) => {
        if (event.name !== 'vehicle.position') return;
        const { vehicleId, lat, lng, at } = event.payload;
        setPositions((previous) => ({ ...previous, [vehicleId]: { lat, lng, at } }));
      }),
    [subscribe],
  );

  const refreshAfterConflict = useCallback(() => void live.reload(), [live]);

  // ---- actions (each with its own Idempotency-Key, see useIdempotentAction) ----
  const offer = useIdempotentAction<null, components['schemas']['OfferActionResponse']>({
    send: async (_payload, key) =>
      unwrap(
        await api.POST('/api/v1/dispatch/bookings/{bookingId}/retry-search', {
          params: { path: { bookingId }, header: { 'Idempotency-Key': key } },
        }),
      ),
    onDone: (result) => {
      setLastResult(
        result.offered
          ? 'The booking was offered to the best available ambulance.'
          : 'No eligible ambulance was available. The booking stays in search.',
      );
      void live.reload();
    },
    onConflict: refreshAfterConflict,
  });

  const reassign = useIdempotentAction<string, components['schemas']['BookingSummaryResponse']>({
    send: async (reason, key) =>
      unwrap(
        await api.POST('/api/v1/dispatch/bookings/{bookingId}/reassign', {
          params: { path: { bookingId }, header: { 'Idempotency-Key': key } },
          body: { reason },
        }),
      ),
    onDone: () => {
      setLastResult('The ambulance was released and the booking is searching again.');
      setReassignOpen(false);
      void live.reload();
    },
    onConflict: refreshAfterConflict,
  });

  const override = useIdempotentAction<
    { vehicleId: string; reason: string },
    components['schemas']['OverrideActionResponse']
  >({
    send: async (payload, key) =>
      unwrap(
        await api.POST('/api/v1/dispatch/bookings/{bookingId}/override', {
          params: { path: { bookingId }, header: { 'Idempotency-Key': key } },
          body: payload,
        }),
      ),
    onDone: () => {
      setLastResult(
        'The booking was offered to the ambulance you chose. Your reason is in the audit log.',
      );
      setOverrideTarget(null);
      void live.reload();
    },
    onConflict: refreshAfterConflict,
  });

  // A conflict message stays visible after the refresh, so the person sees WHY the view changed.
  const conflict =
    [offer.state, reassign.state, override.state].find((state) => state.phase === 'conflict')
      ?.message ?? null;

  const markers = useMemo<MapMarker[]>(() => {
    const report = live.data;
    if (!report) return [];
    const out: MapMarker[] = [
      {
        id: 'pickup',
        label: `Pickup ${report.booking.reference}`,
        lat: report.booking.pickup.lat,
        lng: report.booking.pickup.lng,
        kind: 'pickup',
      },
    ];
    let labelledExcluded = 0;
    for (const c of report.candidates) {
      const live = positions[c.vehicleId];
      const lat = live?.lat ?? c.latitude;
      const lng = live?.lng ?? c.longitude;
      if (lat === null || lng === null) continue;
      const excluded = !c.eligible;
      if (excluded) labelledExcluded += 1;
      out.push({
        id: c.vehicleId,
        label: c.registrationNumber,
        lat,
        lng,
        kind: c.eligible ? 'eligible' : 'excluded',
        badge: c.rank === null ? undefined : String(c.rank),
        stale: c.gpsStale && !live,
        labelled: !excluded || labelledExcluded <= LABELLED_EXCLUDED,
      });
    }
    return out;
  }, [live.data, positions]);

  if (live.data === null) {
    if (isApiError(live.error) && live.error.status === 404) {
      return (
        <>
          <h1>Booking not found</h1>
          <Notice kind="warning" role="alert">
            This booking does not exist, or you cannot see it.
          </Notice>
          <p>
            <Link href="/dispatch">← Back to the dispatch list</Link>
          </p>
        </>
      );
    }
    return live.error ? (
      <>
        <h1>Dispatch console</h1>
        <ApiErrorPanel error={live.error} />
      </>
    ) : (
      <>
        <h1>Dispatch console</h1>
        <p role="status" aria-live="polite">
          Loading candidates…
        </p>
      </>
    );
  }

  const report = live.data;
  const actions = report.availableActions as string[];
  const canManage = can(PERMISSION.dispatchManage);
  const canOverride = can(PERMISSION.dispatchOverride);
  const elapsedSinceRead = live.syncedAt !== null && !stale ? (live.now - live.syncedAt) / 1000 : 0;
  const serverNowMs =
    live.serverTime !== null && live.syncedAt !== null
      ? Date.parse(live.serverTime) + (live.now - live.syncedAt)
      : null;
  const MapView = getMapAdapter().View;

  /** GPS age: from a live position's server time when we have one, else the report's age plus time since. */
  const gpsAge = (c: Candidate): number | null => {
    const livePosition = positions[c.vehicleId];
    if (livePosition && serverNowMs !== null) {
      return Math.max(0, (serverNowMs - Date.parse(livePosition.at)) / 1000);
    }
    return c.gpsAgeSeconds === null ? null : c.gpsAgeSeconds + elapsedSinceRead;
  };

  return (
    <>
      <p>
        <Link href="/dispatch">← Back to the dispatch list</Link>
      </p>
      <h1>
        Dispatch console: {report.booking.reference}{' '}
        <StatusBadge tone={statusTone(report.booking.displayStatus)}>
          {humanize(report.booking.status)}
        </StatusBadge>
      </h1>
      <p>
        <Link href={`/bookings/${report.booking.id}`}>Open the booking details and timeline</Link>
      </p>
      <LiveStatusBar
        state={live.state}
        updatedText={live.updatedText}
        pollSeconds={live.pollSeconds}
      />
      {live.error ? <ApiErrorPanel error={live.error} /> : null}

      {conflict ? (
        <Notice kind="warning" role="alert">
          <strong>Another dispatcher changed this booking first.</strong> {conflict}. The view below
          has been refreshed; check it before acting again.
        </Notice>
      ) : null}
      {lastResult ? <Notice kind="success">{lastResult}</Notice> : null}

      <div className="page-grid page-grid-2" data-stale={stale ? 'true' : undefined}>
        <Card>
          <h2>Actions</h2>
          <p>
            Pickup: <strong>{report.booking.pickup.address}</strong> · Service:{' '}
            <strong>{report.booking.serviceCategory}</strong>
          </p>
          <Actions
            actions={actions}
            status={report.booking.status}
            canManage={canManage}
            offer={offer.state}
            onOffer={() => {
              setLastResult(null);
              offer.run(null);
            }}
            onRetryOffer={offer.retry}
            onReassign={() => {
              setLastResult(null);
              reassign.reset();
              setReassignOpen(true);
            }}
          />
          <h3>How ambulances are ranked</h3>
          <p>{report.rankingRule}</p>
          <p className="live-updated">
            Search radius {report.searchRadiusKm} km. A location older than{' '}
            {report.locationStaleSeconds} seconds counts as out of date.
          </p>
        </Card>
        <Card>
          <h2>Map</h2>
          <MapView
            label={`Pickup ${report.booking.reference} and the ambulances on shift`}
            markers={markers}
          />
        </Card>
      </div>

      <h2>Ambulances on shift</h2>
      <CandidateTable
        candidates={report.candidates}
        stale={stale}
        gpsAge={gpsAge}
        canOverride={canOverride && actions.includes('OVERRIDE')}
        onOverride={(candidate) => {
          setLastResult(null);
          override.reset();
          setOverrideTarget(candidate);
        }}
      />

      <ReasonDialog
        open={reassignOpen}
        title="Reassign the booking"
        description="The assigned ambulance is released and the search starts again. This is recorded in the audit log."
        confirmLabel="Reassign"
        action={reassign}
        onClose={() => {
          setReassignOpen(false);
          reassign.reset();
        }}
        onSubmit={(reason) => reassign.run(reason)}
      />
      <ReasonDialog
        open={overrideTarget !== null}
        title="Override the ranking"
        description={
          overrideTarget
            ? `Offer booking ${report.booking.reference} to ambulance ${overrideTarget.registrationNumber} (${overrideTarget.organizationName}) instead of letting the ranking choose.`
            : ''
        }
        confirmLabel="Send offer"
        action={override}
        onClose={() => {
          setOverrideTarget(null);
          override.reset();
        }}
        onSubmit={(reason) =>
          overrideTarget && override.run({ vehicleId: overrideTarget.vehicleId, reason })
        }
      />
    </>
  );
}

function Actions({
  actions,
  status,
  canManage,
  offer,
  onOffer,
  onRetryOffer,
  onReassign,
}: {
  actions: string[];
  status: string;
  canManage: boolean;
  offer: ActionState;
  onOffer: () => void;
  onRetryOffer: () => void;
  onReassign: () => void;
}) {
  if (actions.length === 0) {
    return (
      <p>
        No dispatch action is available while the booking is <strong>{humanize(status)}</strong>.
      </p>
    );
  }
  return (
    <>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {actions.includes('OFFER') && canManage ? (
          <Button
            onClick={onOffer}
            disabled={offer.phase === 'sending' || offer.phase === 'unconfirmed'}
          >
            {offer.phase === 'sending' ? 'Offering…' : 'Offer to the best available ambulance'}
          </Button>
        ) : null}
        {actions.includes('REASSIGN') && canManage ? (
          <Button variant="secondary" onClick={onReassign}>
            Reassign…
          </Button>
        ) : null}
      </div>
      {actions.includes('OVERRIDE') ? (
        <p className="live-updated">
          Supervisors can also send the booking to a chosen ambulance from the table.
        </p>
      ) : null}
      <ActionFeedback state={offer} onRetry={onRetryOffer} />
    </>
  );
}

/** What happened to the last action: not answered, refused, or failed. (Success and conflicts are shown above.) */
function ActionFeedback({ state, onRetry }: { state: ActionState; onRetry: () => void }) {
  if (state.phase === 'unconfirmed') {
    return (
      <Notice kind="warning" role="alert">
        <strong>No answer from the server.</strong> The action may or may not have been applied.
        Press “Try again”: the request is repeated safely with the same key, so it cannot be applied
        twice.{' '}
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      </Notice>
    );
  }
  if (state.phase === 'failed') return <ApiErrorPanel error={state.error} />;
  return null;
}

type ActionHandle = { state: ActionState; retry: () => void; hasUnconfirmed: boolean };

function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  action,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  action: ActionHandle;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  return (
    <Dialog open={open} title={title} onClose={onClose}>
      {/* The form is only mounted while the dialog is open, so the reason starts empty each time. */}
      <ReasonForm
        description={description}
        confirmLabel={confirmLabel}
        action={action}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    </Dialog>
  );
}

function ReasonForm({
  description,
  confirmLabel,
  action,
  onClose,
  onSubmit,
}: {
  description: string;
  confirmLabel: string;
  action: ActionHandle;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const sending = action.state.phase === 'sending';
  const locked = sending || action.hasUnconfirmed; // an unconfirmed request must be repeated exactly
  return (
    <>
      <p>{description}</p>
      <TextArea
        label="Reason (required)"
        hint="Recorded in the audit log with your name."
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        readOnly={locked}
        maxLength={500}
      />
      <ActionFeedback state={action.state} onRetry={action.retry} />
      {action.state.phase === 'conflict' ? (
        <Notice kind="warning" role="alert">
          {action.state.message}. The booking changed, so this action was not applied. Close this
          window and review the refreshed view.
        </Notice>
      ) : null}
      <div className="dialog-actions">
        <Button
          onClick={() => onSubmit(reason.trim())}
          disabled={locked || reason.trim().length === 0 || action.state.phase === 'conflict'}
        >
          {sending ? 'Sending…' : confirmLabel}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {action.state.phase === 'conflict' ? 'Close' : 'Cancel'}
        </Button>
      </div>
    </>
  );
}

function CandidateTable({
  candidates,
  stale,
  gpsAge,
  canOverride,
  onOverride,
}: {
  candidates: Candidate[];
  stale: boolean;
  gpsAge: (c: Candidate) => number | null;
  canOverride: boolean;
  onOverride: (c: Candidate) => void;
}) {
  if (candidates.length === 0) {
    return <p className="live-updated">No ambulance is on shift.</p>;
  }
  return (
    <DataTable
      caption="Ambulances on shift: ranked first, then the ones the backend excluded"
      stale={stale}
    >
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col">Ambulance</th>
          <th scope="col">Distance</th>
          <th scope="col">Ranking breakdown</th>
          <th scope="col">Location (GPS)</th>
          <th scope="col">Result</th>
          {canOverride ? <th scope="col">Supervisor</th> : null}
        </tr>
      </thead>
      <tbody>
        {candidates.map((c) => {
          const age = gpsAge(c);
          return (
            <tr key={c.vehicleId} data-testid="candidate-row">
              <td>{c.rank ?? '—'}</td>
              <th scope="row">
                {c.registrationNumber}
                <div className="live-updated">
                  {c.organizationName} · {c.serviceCategory} · {humanize(c.availability)}
                </div>
              </th>
              <td>{formatDistance(c.distanceM)}</td>
              <td>
                {c.rank === null
                  ? 'Not ranked'
                  : c.eligibleAhead === 0
                    ? 'Best-ranked'
                    : `${c.eligibleAhead} eligible ahead · ${formatDistance(c.metresBehindBest)} farther than the best`}
              </td>
              <td>
                {age === null ? 'No location' : `${formatDuration(age)} ago`}{' '}
                {c.gpsStale ? <StatusBadge tone="warning">Out of date</StatusBadge> : null}
              </td>
              <td>
                {c.eligible ? (
                  <StatusBadge tone="success">Eligible</StatusBadge>
                ) : (
                  <>
                    <StatusBadge tone="danger">Excluded</StatusBadge>
                    <ul className="reason-list">
                      {c.exclusionReasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </>
                )}
              </td>
              {canOverride ? (
                <td>
                  {c.eligible ? (
                    <Button
                      variant="secondary"
                      onClick={() => onOverride(c)}
                      aria-label={`Override: send to ${c.registrationNumber}`}
                    >
                      Override…
                    </Button>
                  ) : (
                    '—'
                  )}
                </td>
              ) : null}
            </tr>
          );
        })}
      </tbody>
    </DataTable>
  );
}
