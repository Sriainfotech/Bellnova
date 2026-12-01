import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '@/api/schema';
import type { Connection } from '@/live/freshness';
import type { FeedEvent, LiveFeed } from '@/live/live-feed';
import { LiveProvider } from '@/live/live-provider';

type Report = components['schemas']['CandidateReportResponse'];
type Candidate = components['schemas']['CandidateResponse'];

const get = vi.fn();
const post = vi.fn();
let permissions: string[] = [];
const session = {
  api: { GET: get, POST: post },
  can: (permission: string) => permissions.includes(permission),
};
vi.mock('@/auth/session-provider', () => ({ useSession: () => session }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { DispatchConsole } from './dispatch-console';

const ok = (data: unknown) => ({ data, response: new Response(null, { status: 200 }) });
const fail = (status: number, body: object) => ({
  error: { statusCode: status, ...body },
  response: new Response(null, { status }),
});

function fakeFeed(initial: Connection = 'live') {
  const listeners = new Set<(e: FeedEvent) => void>();
  const feed = {
    start: vi.fn(),
    stop: vi.fn(),
    getConnection: () => initial,
    onConnection: () => () => undefined,
    onEvent: (l: (e: FeedEvent) => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  } as unknown as LiveFeed;
  return { feed, emit: (e: FeedEvent) => listeners.forEach((l) => l(e)) };
}

const BOOKING_ID = '11111111-1111-4111-8111-111111111111';

const candidate = (overrides: Partial<Candidate>): Candidate => ({
  vehicleId: 'v-default',
  registrationNumber: 'TS09XX0000',
  serviceCategory: 'BLS',
  organizationId: 'org-1',
  organizationName: 'Demo Fleet',
  availability: 'ONLINE',
  latitude: 17.387,
  longitude: 78.4867,
  lastLocationAt: '2026-12-01T10:00:00.000Z',
  gpsAgeSeconds: 20,
  gpsStale: false,
  distanceM: 250,
  eligible: true,
  rank: 1,
  eligibleAhead: 0,
  metresBehindBest: 0,
  exclusionReasons: [],
  ...overrides,
});

// Deliberately NOT in registration or distance order: the screen must show the backend's order.
const candidates: Candidate[] = [
  candidate({ vehicleId: 'v-near', registrationNumber: 'TS09AA0001', rank: 1 }),
  candidate({
    vehicleId: 'v-second',
    registrationNumber: 'TS09AA0002',
    rank: 2,
    distanceM: 2100,
    eligibleAhead: 1,
    metresBehindBest: 1850,
  }),
  candidate({
    vehicleId: 'v-als',
    registrationNumber: 'TS09AA0003',
    serviceCategory: 'ALS',
    eligible: false,
    rank: null,
    eligibleAhead: null,
    metresBehindBest: null,
    exclusionReasons: ['Service category ALS does not match the requested BLS'],
  }),
  candidate({
    vehicleId: 'v-stale',
    registrationNumber: 'TS09AA0004',
    eligible: false,
    rank: null,
    eligibleAhead: null,
    metresBehindBest: null,
    gpsStale: true,
    gpsAgeSeconds: 600,
    exclusionReasons: [
      'Location is out of date (older than 120 seconds)',
      'Has an open offer for a booking',
    ],
  }),
];

const report = (overrides: Partial<Report> = {}): Report => ({
  generatedAt: '2026-12-01T10:00:20.000Z',
  booking: {
    id: BOOKING_ID,
    reference: 'BN8K3F2Q',
    status: 'SEARCHING',
    displayStatus: 'SEARCHING',
    serviceCategory: 'BLS',
    pickup: { lat: 17.385, lng: 78.4867, address: '12 Example Road' },
  },
  rankingRule: 'Nearest eligible ambulance first; ties are broken by vehicle id.',
  searchRadiusKm: 50,
  locationStaleSeconds: 120,
  availableActions: ['OFFER', 'OVERRIDE'],
  candidates,
  ...overrides,
});

function renderConsole(feed = fakeFeed()) {
  render(
    <LiveProvider feed={feed.feed}>
      <DispatchConsole bookingId={BOOKING_ID} />
    </LiveProvider>,
  );
  return feed;
}

const keyOf = (call: unknown[]) =>
  (call[1] as { params: { header: { 'Idempotency-Key': string } } }).params.header[
    'Idempotency-Key'
  ];

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  permissions = ['platform.dispatch.read', 'platform.dispatch.manage'];
  get.mockImplementation(() => Promise.resolve(ok(report())));
});

describe("DispatchConsole: shows the backend's answers", () => {
  it("lists candidates in the backend's order with rank, breakdown, GPS age and EVERY exclusion reason", async () => {
    renderConsole();
    const table = await screen.findByRole('region', { name: /ambulances on shift/i });
    const rows = within(table).getAllByTestId('candidate-row');
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent?.slice(0, 10))).toEqual([
      'TS09AA0001',
      'TS09AA0002',
      'TS09AA0003',
      'TS09AA0004',
    ]);
    expect(rows[0]).toHaveTextContent('Best-ranked');
    expect(rows[0]).toHaveTextContent('Eligible');
    expect(rows[1]).toHaveTextContent('1 eligible ahead · 1.9 km farther than the best');
    expect(rows[2]).toHaveTextContent('Excluded');
    expect(rows[2]).toHaveTextContent('Service category ALS does not match the requested BLS');
    // Both reasons the backend gave for the fourth ambulance, as separate items.
    expect(
      within(rows[3] as HTMLElement)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Location is out of date (older than 120 seconds)',
      'Has an open offer for a booking',
    ]);
    expect(rows[3]).toHaveTextContent('Out of date');
    expect(screen.getByText(/Nearest eligible ambulance first/)).toBeInTheDocument();
  });

  it('shows eligibility exactly as the backend flagged it: no rules of its own', async () => {
    get.mockImplementation(() =>
      Promise.resolve(
        ok(
          report({
            candidates: [
              // A vehicle the web app might "think" is fine (fresh GPS, near) but the backend excluded.
              candidate({
                vehicleId: 'v-x',
                registrationNumber: 'TS09ZZ9999',
                eligible: false,
                rank: null,
                eligibleAhead: null,
                metresBehindBest: null,
                exclusionReasons: ['Vehicle insurance expired on 2026-11-30'],
              }),
            ],
          }),
        ),
      ),
    );
    renderConsole();
    const row = await screen.findByTestId('candidate-row');
    expect(row).toHaveTextContent('Excluded');
    expect(row).toHaveTextContent('Vehicle insurance expired on 2026-11-30');
    expect(row).not.toHaveTextContent('Eligible');
  });

  it('labels the map as a development stand-in and lists the same information as text', async () => {
    renderConsole();
    expect(await screen.findByText('Simulated map')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: /table lists the same information/i }),
    ).toBeInTheDocument();
  });

  it('says so when the booking state allows no action', async () => {
    get.mockImplementation(() =>
      Promise.resolve(
        ok(
          report({
            availableActions: [],
            booking: { ...report().booking, status: 'COMPLETED', displayStatus: 'COMPLETED' },
          }),
        ),
      ),
    );
    renderConsole();
    expect(
      await screen.findByText(/No dispatch action is available while the booking is/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Offer to the best/ })).not.toBeInTheDocument();
  });
});

describe('DispatchConsole: who sees what (the server still enforces it)', () => {
  it('a dispatcher can offer but sees NO override controls at all', async () => {
    renderConsole();
    expect(
      await screen.findByRole('button', { name: 'Offer to the best available ambulance' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Override/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Supervisor' })).not.toBeInTheDocument();
  });

  it('a supervisor sees Override on the eligible ambulances only', async () => {
    permissions = [...permissions, 'platform.dispatch.override'];
    renderConsole();
    await screen.findByRole('columnheader', { name: 'Supervisor' });
    expect(screen.getAllByRole('button', { name: /^Override: send to/ })).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: 'Override: send to TS09AA0003' }),
    ).not.toBeInTheDocument();
  });

  it('hides override when the booking state does not allow it, even for a supervisor', async () => {
    permissions = [...permissions, 'platform.dispatch.override'];
    get.mockImplementation(() => Promise.resolve(ok(report({ availableActions: ['REASSIGN'] }))));
    renderConsole();
    await screen.findByRole('button', { name: 'Reassign…' });
    expect(screen.queryByRole('columnheader', { name: 'Supervisor' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Offer to the best available ambulance' }),
    ).not.toBeInTheDocument();
  });
});

describe('DispatchConsole: offer', () => {
  it('sends the offer with an Idempotency-Key, reports the result, and refreshes the view', async () => {
    post.mockResolvedValue(ok({ offered: true, offerId: 'o1' }));
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Offer to the best available ambulance' }),
    );
    await screen.findByText('The booking was offered to the best available ambulance.');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toBe('/api/v1/dispatch/bookings/{bookingId}/retry-search');
    expect(keyOf(post.mock.calls[0] as unknown[])).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThanOrEqual(2)); // refreshed after acting
  });

  it('says plainly when the backend found no eligible ambulance', async () => {
    post.mockResolvedValue(ok({ offered: false, offerId: null }));
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Offer to the best available ambulance' }),
    );
    expect(await screen.findByText(/No eligible ambulance was available/)).toBeInTheDocument();
  });

  it('uses a NEW key for each new intention', async () => {
    post.mockResolvedValue(ok({ offered: true, offerId: 'o1' }));
    renderConsole();
    const button = await screen.findByRole('button', {
      name: 'Offer to the best available ambulance',
    });
    await userEvent.click(button);
    await screen.findByText('The booking was offered to the best available ambulance.');
    await userEvent.click(button);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(keyOf(post.mock.calls[0] as unknown[])).not.toBe(keyOf(post.mock.calls[1] as unknown[]));
  });

  it('a conflict from another dispatcher shows a clear message and refreshes the view', async () => {
    post.mockResolvedValue(
      fail(409, {
        error: 'CONFLICT',
        message: 'Search can only be retried while SEARCHING (current: OFFERED)',
      }),
    );
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Offer to the best available ambulance' }),
    );
    const alert = await screen.findByText(/Another dispatcher changed this booking first/);
    expect(alert.closest('[role="alert"]')).toHaveTextContent('current: OFFERED');
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThanOrEqual(2)); // the view was refreshed
    expect(post).toHaveBeenCalledTimes(1); // and the offer was NOT sent again
  });

  it('when the answer is lost it does not repeat the action by itself; "Try again" repeats the SAME request with the SAME key', async () => {
    post
      .mockRejectedValueOnce(new TypeError('network lost'))
      .mockResolvedValueOnce(ok({ offered: true, offerId: 'o1' }));
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Offer to the best available ambulance' }),
    );
    await screen.findByText(/No answer from the server/);
    expect(post).toHaveBeenCalledTimes(1); // nothing was repeated on its own
    expect(
      screen.getByRole('button', { name: 'Offer to the best available ambulance' }),
    ).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('The booking was offered to the best available ambulance.');
    expect(post).toHaveBeenCalledTimes(2);
    expect(keyOf(post.mock.calls[1] as unknown[])).toBe(keyOf(post.mock.calls[0] as unknown[]));
  });

  it('a 403 from the backend is shown as "Not permitted", not retried', async () => {
    post.mockResolvedValue(fail(403, { error: 'FORBIDDEN', message: 'Forbidden' }));
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Offer to the best available ambulance' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Not permitted');
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('DispatchConsole: override (supervisor) and reassign', () => {
  beforeEach(() => {
    permissions = [...permissions, 'platform.dispatch.override'];
  });

  it('override needs a reason; it sends the chosen vehicle and the reason with a key', async () => {
    post.mockResolvedValue(
      ok({ offerId: 'o2', vehicleId: 'v-second', expiresAt: '2026-12-01T10:05:00.000Z' }),
    );
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Override: send to TS09AA0002' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Override the ranking' });
    expect(within(dialog).getByText(/TS09AA0002/)).toBeInTheDocument();
    const send = within(dialog).getByRole('button', { name: 'Send offer' });
    expect(send).toBeDisabled(); // no reason yet
    await userEvent.type(within(dialog).getByLabelText('Reason (required)'), '   ');
    expect(send).toBeDisabled(); // blanks are not a reason
    await userEvent.type(
      within(dialog).getByLabelText('Reason (required)'),
      'Crew knows the hospital route',
    );
    await userEvent.click(send);
    await screen.findByText(/Your reason is in the audit log/);
    expect(post).toHaveBeenCalledWith(
      '/api/v1/dispatch/bookings/{bookingId}/override',
      expect.objectContaining({
        body: { vehicleId: 'v-second', reason: 'Crew knows the hospital route' },
      }),
    );
    expect(keyOf(post.mock.calls[0] as unknown[])).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('the backend refusing an override (403) is shown inside the dialog as "Not permitted"', async () => {
    post.mockResolvedValue(fail(403, { error: 'FORBIDDEN', message: 'Forbidden' }));
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Override: send to TS09AA0001' }),
    );
    const dialog = screen.getByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Reason (required)'),
      'Closest to the patient',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send offer' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Not permitted');
    expect(screen.getByRole('dialog')).toBeInTheDocument(); // stays open: nothing was applied
  });

  it("shows the backend's reasons when it refuses to dispatch an ambulance", async () => {
    post.mockResolvedValue(
      fail(400, {
        error: 'BAD_REQUEST',
        message: 'An ineligible vehicle can never be dispatched',
        details: ['Vehicle insurance expired'],
      }),
    );
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Override: send to TS09AA0001' }),
    );
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason (required)'), 'Needed urgently');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send offer' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('An ineligible vehicle can never be dispatched');
    expect(alert).toHaveTextContent('Vehicle insurance expired');
  });

  it('a lost answer locks the reason and retries the same request with the same key', async () => {
    post
      .mockRejectedValueOnce(new TypeError('network lost'))
      .mockResolvedValueOnce(
        ok({ offerId: 'o2', vehicleId: 'v-second', expiresAt: '2026-12-01T10:05:00.000Z' }),
      );
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Override: send to TS09AA0002' }),
    );
    const dialog = screen.getByRole('dialog');
    const reason = within(dialog).getByLabelText('Reason (required)');
    await userEvent.type(reason, 'First wording');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send offer' }));
    await within(dialog).findByText(/No answer from the server/);
    expect(reason).toHaveAttribute('readonly'); // cannot be edited: a retry must repeat exactly the same request
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await screen.findByText(/Your reason is in the audit log/);
    expect(post.mock.calls[1]?.[1]).toEqual(post.mock.calls[0]?.[1]); // same body, same key
  });

  it('reassign needs a reason and sends it with a key', async () => {
    get.mockImplementation(() => Promise.resolve(ok(report({ availableActions: ['REASSIGN'] }))));
    post.mockResolvedValue(ok({ id: BOOKING_ID }));
    renderConsole();
    await userEvent.click(await screen.findByRole('button', { name: 'Reassign…' }));
    const dialog = screen.getByRole('dialog', { name: 'Reassign the booking' });
    expect(within(dialog).getByRole('button', { name: 'Reassign' })).toBeDisabled();
    await userEvent.type(
      within(dialog).getByLabelText('Reason (required)'),
      'Crew reports a breakdown',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reassign' }));
    await screen.findByText(/released and the booking is searching again/);
    expect(post).toHaveBeenCalledWith(
      '/api/v1/dispatch/bookings/{bookingId}/reassign',
      expect.objectContaining({ body: { reason: 'Crew reports a breakdown' } }),
    );
  });

  it('a conflict inside the dialog explains that nothing was applied', async () => {
    post.mockResolvedValue(
      fail(409, { error: 'CONFLICT', message: 'Cannot override while booking is ACCEPTED' }),
    );
    renderConsole();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Override: send to TS09AA0001' }),
    );
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason (required)'), 'Closest');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send offer' }));
    const message = await within(dialog).findByText(/Cannot override while booking is ACCEPTED/);
    expect(message.closest('[role="alert"]')).toHaveTextContent('this action was not applied');
    expect(within(dialog).getByRole('button', { name: 'Send offer' })).toBeDisabled();
  });
});

describe('DispatchConsole: live positions', () => {
  it('moves an ambulance when the backend reports a new position, without re-ranking', async () => {
    const feed = renderConsole();
    await screen.findByRole('region', { name: /ambulances on shift/i });
    const getsBefore = get.mock.calls.length;
    feed.emit({
      name: 'vehicle.position',
      payload: {
        vehicleId: 'v-stale',
        organizationId: 'org-1',
        availability: 'ONLINE',
        lat: 17.39,
        lng: 78.49,
        at: '2026-12-01T10:00:19.000Z',
      },
    });
    // Its GPS age now comes from the live fix, so it is no longer shown as 10 minutes old.
    await waitFor(() => {
      const row = screen.getAllByTestId('candidate-row')[3] as HTMLElement;
      expect(row).not.toHaveTextContent('10 min');
    });
    expect(get.mock.calls.length).toBe(getsBefore); // positions alone do not trigger a re-read
  });
});
