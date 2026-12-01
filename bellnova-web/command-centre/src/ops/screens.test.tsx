import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '@/api/schema';
import type { Connection } from '@/live/freshness';
import type { FeedEvent, LiveFeed } from '@/live/live-feed';
import { LiveProvider } from '@/live/live-provider';

type Queue = components['schemas']['QueueItemResponse'];
type Overview = components['schemas']['DispatchOverviewResponse'];
type Timeline = components['schemas']['BookingTimelineResponse'];

const get = vi.fn();
// The real session provider keeps ONE api object for the whole session; so must this mock, because a screen
// re-reads its data whenever its loader changes.
const session = { api: { GET: get } };
vi.mock('@/auth/session-provider', () => ({ useSession: () => session }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { BookingDetail } from './booking-detail';
import { LiveOperations } from './live-operations';

const ok = (data: unknown) => ({ data, response: new Response(null, { status: 200 }) });
const fail = (status: number, error: object) => ({
  error,
  response: new Response(null, { status }),
});

function fakeFeed(initial: Connection = 'live') {
  const eventListeners = new Set<(e: FeedEvent) => void>();
  const feed = {
    start: vi.fn(),
    stop: vi.fn(),
    getConnection: () => initial,
    onConnection: () => () => undefined,
    onEvent: (l: (e: FeedEvent) => void) => {
      eventListeners.add(l);
      return () => void eventListeners.delete(l);
    },
  } as unknown as LiveFeed;
  return { feed, emit: (e: FeedEvent) => eventListeners.forEach((l) => l(e)) };
}

const place = (address: string) => ({ lat: 17.38, lng: 78.48, address });
const booking = (overrides: Partial<Queue> = {}): Queue => ({
  id: '11111111-1111-4111-8111-111111111111',
  reference: 'BN8K3F2Q',
  channel: 'PATIENT',
  hospitalOrganizationId: null,
  status: 'SEARCHING',
  displayStatus: 'SEARCHING',
  cancellationReasonCode: null,
  serviceCategory: 'BLS',
  pickup: place('12 Example Road'),
  destination: place('Example Hospital'),
  noEligibleAmbulanceSince: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ageSeconds: 250,
  needsAttention: false,
  segments: ['EMERGENCY'],
  ...overrides,
});

const overview = (overrides: Partial<Overview> = {}): Overview => ({
  generatedAt: '2026-12-01T10:05:00.000Z',
  kpis: {
    activeBookings: 3,
    awaitingAssignment: 2,
    inProgress: 1,
    oldestWaitingSeconds: 250,
    completedLast24h: 9,
    cancelledLast24h: 1,
    failedLast24h: 1,
    medianAssignmentSecondsLast24h: 130,
  },
  segments: { EMERGENCY: 2, SCHEDULED: 0, HOSPITAL: 1, UNFULFILLED: 1, DELAYED: 0 },
  vehicles: { online: 4, busy: 2, stale: 1 },
  scheduledBookingsSupported: false,
  ...overrides,
});

const queueItems: Queue[] = [
  booking(),
  booking({
    id: '22222222-2222-4222-8222-222222222222',
    reference: 'BN2H9XQ4',
    channel: 'HOSPITAL',
    status: 'EN_ROUTE',
    displayStatus: 'EN_ROUTE',
    segments: ['HOSPITAL', 'DELAYED'],
    ageSeconds: 900,
  }),
  booking({
    id: '33333333-3333-4333-8333-333333333333',
    reference: 'BN7M4C1R',
    needsAttention: true,
    segments: ['EMERGENCY', 'UNFULFILLED'],
  }),
];

function renderWith(ui: React.ReactElement, feed = fakeFeed()) {
  render(<LiveProvider feed={feed.feed}>{ui}</LiveProvider>);
  return feed;
}

beforeEach(() => {
  get.mockReset();
});

describe('LiveOperations', () => {
  beforeEach(() => {
    // A tiny fake backend: it filters by segment and pages, like the real one.
    get.mockImplementation(
      (path: string, options?: { params?: { query?: Record<string, unknown> } }) => {
        if (!path.endsWith('/queue')) return Promise.resolve(ok(overview()));
        const { segment, limit } = options?.params?.query ?? {};
        const rows = segment
          ? queueItems.filter((b) => (b.segments as string[]).includes(segment as string))
          : queueItems;
        return Promise.resolve(ok(rows.slice(0, Number(limit ?? 100))));
      },
    );
  });

  it("shows the numbers, the queue and each booking's segments exactly as the backend sent them", async () => {
    renderWith(<LiveOperations />);
    const table = await screen.findByRole('region', { name: /booking queue/i });
    expect(within(table).getAllByTestId('queue-row')).toHaveLength(3);
    const hospitalRow = within(table).getByText('BN2H9XQ4').closest('tr') as HTMLElement;
    expect(within(hospitalRow).getByText('Hospital')).toBeInTheDocument();
    expect(within(hospitalRow).getByText('Delayed')).toBeInTheDocument();
    expect(within(hospitalRow).getByText('En route')).toBeInTheDocument();
    // KPIs come from the overview.
    expect(screen.getByText('Active bookings').closest('div')).toHaveTextContent('3');
    expect(screen.getByText('Median time to assign').closest('div')).toHaveTextContent(
      '2 min 10 s',
    );
  });

  it('filters by the segment the backend assigned, and the counts come from the backend', async () => {
    renderWith(<LiveOperations />);
    await screen.findByRole('region', { name: /booking queue/i });
    const group = screen.getByRole('group', { name: 'Queue segment' });
    expect(within(group).getByRole('button', { name: /Unfulfilled/ })).toHaveTextContent('1');
    await userEvent.click(within(group).getByRole('button', { name: /Unfulfilled/ }));
    await waitFor(() => expect(screen.getAllByTestId('queue-row')).toHaveLength(1));
    expect(screen.getByTestId('queue-row')).toHaveTextContent('BN7M4C1R');
    // The FILTER is asked of the backend (the web app does not decide segments).
    expect(get).toHaveBeenCalledWith(
      '/api/v1/dispatch/queue',
      expect.objectContaining({ params: { query: { limit: 100, segment: 'UNFULFILLED' } } }),
    );
    await userEvent.click(within(group).getByRole('button', { name: /Hospital/ }));
    await waitFor(() => expect(screen.getByTestId('queue-row')).toHaveTextContent('BN2H9XQ4'));
  });

  it('pages the queue: shows how many of how many, and asks the backend for more', async () => {
    get.mockImplementation((path: string, options?: { params?: { query?: { limit?: number } } }) =>
      Promise.resolve(
        path.endsWith('/queue')
          ? ok(
              Array.from({ length: Number(options?.params?.query?.limit ?? 100) }, (_, i) =>
                booking({ id: `id-${i}`, reference: `BN${String(i).padStart(6, '0')}` }),
              ),
            )
          : ok(overview({ kpis: { ...overview().kpis, activeBookings: 250 } })),
      ),
    );
    renderWith(<LiveOperations />);
    expect(await screen.findByText('Showing 100 of 250.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show 100 more' }));
    expect(await screen.findByText('Showing 200 of 250.')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(
      '/api/v1/dispatch/queue',
      expect.objectContaining({ params: { query: { limit: 200 } } }),
    );
    expect(screen.getByRole('button', { name: 'Show 50 more' })).toBeInTheDocument();
  });

  it('says scheduled bookings are not available instead of inventing them', async () => {
    renderWith(<LiveOperations />);
    await screen.findByRole('region', { name: /booking queue/i });
    await userEvent.click(screen.getByRole('button', { name: /Scheduled/ }));
    expect(screen.getByText(/scheduled bookings are not available/i)).toBeInTheDocument();
    expect(screen.queryAllByTestId('queue-row')).toHaveLength(0);
  });

  it('each row links to the booking detail', async () => {
    renderWith(<LiveOperations />);
    const link = await screen.findByRole('link', { name: 'Open booking BN8K3F2Q' });
    expect(link).toHaveAttribute('href', '/bookings/11111111-1111-4111-8111-111111111111');
  });

  it('re-reads when a booking changes (live update)', async () => {
    const feed = renderWith(<LiveOperations />);
    await screen.findByRole('region', { name: /booking queue/i });
    const callsBefore = get.mock.calls.length;
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('/queue')
          ? ok([
              ...queueItems,
              booking({ id: '44444444-4444-4444-8444-444444444444', reference: 'BN5NEW00' }),
            ])
          : ok(overview()),
      ),
    );
    act(() =>
      feed.emit({
        name: 'booking.status',
        payload: {
          bookingId: '44444444-4444-4444-8444-444444444444',
          reference: 'BN5NEW00',
          status: 'SEARCHING',
          displayStatus: 'SEARCHING',
          at: '2026-12-01T10:06:00.000Z',
        },
      }),
    );
    expect(await screen.findByText('BN5NEW00')).toBeInTheDocument();
    expect(get.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('shows "Not permitted" when the backend answers 403 on first load', async () => {
    get.mockResolvedValue(fail(403, { statusCode: 403, error: 'FORBIDDEN', message: 'Forbidden' }));
    renderWith(<LiveOperations />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not permitted');
  });
});

describe('BookingDetail', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const timeline: Timeline = {
    ...booking(),
    assignedVehicleId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaa123456',
    assignedOrganizationId: null,
    generatedAt: '2026-12-01T10:05:00.000Z',
    timeline: [
      {
        from: null,
        to: 'CREATED',
        actorUserId: null,
        at: '2026-12-01T10:00:00.000Z',
      },
      {
        from: 'CREATED',
        to: 'SEARCHING',
        actorUserId: null,
        at: '2026-12-01T10:00:02.000Z',
      },
    ],
    offers: [
      {
        id: 'o1',
        vehicleId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaa123456',
        organizationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        rank: 1,
        distanceM: 2100,
        status: 'DECLINED',
        isOverride: true,
        offeredAt: '2026-12-01T10:00:05.000Z',
        expiresAt: '2026-12-01T10:00:35.000Z',
        respondedAt: null,
      },
    ],
  };

  it('shows the timeline, offers and assignment but NOT the patient contact', async () => {
    get.mockResolvedValue(ok(timeline));
    renderWith(<BookingDetail bookingId={id} />);
    expect(await screen.findByRole('heading', { level: 1, name: /BN8K3F2Q/ })).toBeVisible();
    const list = screen.getByRole('list', { name: /booking timeline/i });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    // No free text on the live view: reasons and notes appear only after the audited reveal.
    expect(screen.queryByText('Looking for an ambulance')).not.toBeInTheDocument();
    expect(screen.getByText('Supervisor override')).toBeInTheDocument();
    expect(screen.getByText('2.1 km')).toBeInTheDocument();
    expect(screen.getByText(/assigned \(vehicle …123456\)/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Show patient contact and notes' }),
    ).toBeInTheDocument();
    // Only the timeline endpoint was read: nothing that would be audited.
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]?.[0]).toBe('/api/v1/dispatch/bookings/{bookingId}/timeline');
  });

  it('reads patient contact only when asked, once per press', async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('/timeline')
          ? ok(timeline)
          : ok({
              ...timeline,
              hospitalReference: 'MRN-0042',
              statusReason: null,
              pickup: { ...timeline.pickup, landmark: 'Opposite the pharmacy' },
              timeline: [
                ...timeline.timeline.map((t) => ({ ...t, reason: null, metadata: {} })),
                {
                  from: 'CREATED',
                  to: 'SEARCHING',
                  actorUserId: null,
                  reason: 'Looking for an ambulance',
                  metadata: {},
                  at: '2026-12-01T10:00:09.000Z',
                },
              ],
              offers: [],
              requesterContact: '+91*****1122',
              patient: {
                name: 'Demo Patient',
                contactPhone: '+919900011122',
                mobilityNeeds: 'Stretcher',
                notes: null,
              },
            }),
      ),
    );
    renderWith(<BookingDetail bookingId={id} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show patient contact and notes' }),
    );
    expect(await screen.findByText('Demo Patient')).toBeInTheDocument();
    // Free-text notes appear only now, from the audited endpoint.
    expect(screen.getByText('MRN-0042')).toBeInTheDocument();
    expect(screen.getByText('Opposite the pharmacy')).toBeInTheDocument();
    expect(screen.getByText('Looking for an ambulance')).toBeInTheDocument();
    const detailCalls = get.mock.calls.filter(
      (c) => c[0] === '/api/v1/dispatch/bookings/{bookingId}',
    );
    expect(detailCalls).toHaveLength(1);
  });

  it('does not read patient contact again when the live view refreshes', async () => {
    get.mockResolvedValue(ok(timeline));
    const feed = renderWith(<BookingDetail bookingId={id} />);
    await screen.findByRole('heading', { level: 1, name: /BN8K3F2Q/ });
    act(() =>
      feed.emit({
        name: 'booking.status',
        payload: {
          bookingId: id,
          reference: 'BN8K3F2Q',
          status: 'OFFERED',
          displayStatus: 'SEARCHING',
          at: '2026-12-01T10:07:00.000Z',
        },
      }),
    );
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(
      get.mock.calls.every((c) => c[0] === '/api/v1/dispatch/bookings/{bookingId}/timeline'),
    ).toBe(true);
  });

  it('ignores status events of other bookings', async () => {
    get.mockResolvedValue(ok(timeline));
    const feed = renderWith(<BookingDetail bookingId={id} />);
    await screen.findByRole('heading', { level: 1, name: /BN8K3F2Q/ });
    act(() =>
      feed.emit({
        name: 'booking.status',
        payload: {
          bookingId: '99999999-9999-4999-8999-999999999999',
          reference: 'OTHER',
          status: 'OFFERED',
          displayStatus: 'SEARCHING',
          at: '2026-12-01T10:07:00.000Z',
        },
      }),
    );
    await new Promise((r) => setTimeout(r, 400));
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('says so when the booking does not exist', async () => {
    get.mockResolvedValue(
      fail(404, { statusCode: 404, error: 'NOT_FOUND', message: 'Booking not found' }),
    );
    renderWith(<BookingDetail bookingId={id} />);
    expect(await screen.findByRole('heading', { name: 'Booking not found' })).toBeVisible();
  });
});
