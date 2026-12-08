import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BreakdownBars,
  Meter,
  MultiTrendChart,
  niceMax,
  ShareDonut,
  Sparkline,
  StackedBar,
  TrendChart,
} from './charts';
import {
  formatCount,
  formatDuration,
  formatKpi,
  formatPercent,
  formatRating,
  isRange,
  shortDay,
  viewQuery,
} from './labels';
import { AnalyticsReportsScreen } from './reports-screen';
import { ChannelsScreen, FinanceAnalyticsScreen, OverviewScreen, PartnersScreen } from './views';

const get = vi.fn();
const post = vi.fn();
// One stable object: a new one on every render would make useResource refetch forever.
const session = { api: { GET: get, POST: post } };
let search = '';
const replace = vi.fn();

vi.mock('@/auth/session-provider', () => ({ useSession: () => session }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ replace }),
  usePathname: () => '/analytics',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const ok = (data: unknown) => ({ data, response: { ok: true, status: 200 } });
const serve = (routes: Record<string, unknown>) =>
  get.mockImplementation((path: string) =>
    path in routes
      ? Promise.resolve(ok(routes[path]))
      : Promise.reject(new Error(`unexpected GET ${path}`)),
  );

const view = (key: string, screenId: string, title: string, allowed: boolean) => ({
  view: key,
  screenId,
  title,
  allowed,
});
const everything = {
  views: [
    view('overview', 'N-01', 'Overview', true),
    view('operations', 'N-02', 'Operations', true),
    view('supply', 'N-03', 'Supply & fleet', true),
    view('partners', 'N-04', 'Partner performance', true),
    view('channels', 'N-05', 'Channel & hospitals', true),
    view('finance', 'N-06', 'Finance analytics', true),
    view('quality', 'N-07', 'Quality', true),
    view('reports', 'N-08', 'Reports & exports', true),
  ],
  canReadFinance: true,
};
const meta = {
  range: '30d',
  from: '2026-11-07',
  to: '2026-12-06',
  timeZone: 'Asia/Kolkata',
  generatedAt: '2026-12-06T10:00:00.000Z',
  liveDays: ['2026-12-06'],
  zone: { id: null, name: null, applied: false, note: null },
};

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  replace.mockReset();
  search = '';
});

describe('formats', () => {
  it('writes durations, percentages, ratings and counts the way a person reads them', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(90)).toBe('1 min 30 s');
    expect(formatDuration(120)).toBe('2 min');
    expect(formatDuration(3725)).toBe('1 h 2 min');
    expect(formatDuration(null)).toBe('No data');
    expect(formatPercent(33.3)).toBe('33.3%');
    expect(formatRating(4.5)).toBe('4.5 / 5');
    expect(formatCount(1234567)).toBe('12,34,567');
    expect(formatCount(null)).toBe('No data');
  });

  it('formats a KPI by its unit, and money from whole paise', () => {
    expect(formatKpi({ unit: 'paise', value: 105000 })).toBe('₹1,050.00');
    expect(formatKpi({ unit: 'seconds', value: 60 })).toBe('1 min');
    expect(formatKpi({ unit: 'percent', value: null })).toBe('No data');
    expect(formatKpi({ unit: 'count', value: 7 })).toBe('7');
  });

  it('names days and ranges, and builds the query a saved view reopens with', () => {
    expect(shortDay('2026-12-01')).toBe('1 Dec');
    expect(isRange('7d')).toBe(true);
    expect(isRange('14d')).toBe(false);
    expect(viewQuery('90d', null)).toBe('?range=90d');
    expect(viewQuery('7d', 'z-1')).toBe('?range=7d&zone=z-1');
  });
});

describe('charts', () => {
  it('rounds the top of the axis up to a clean number', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(23)).toBe(25);
    expect(niceMax(101)).toBe(200);
  });

  it('says what the chart shows in words and offers the same figures as a table', async () => {
    render(
      <TrendChart
        title="Bookings per day"
        kind="bars"
        points={[
          { day: '2026-12-01', value: 2 },
          { day: '2026-12-02', value: 9 },
          { day: '2026-12-03', value: null },
        ]}
        format={formatCount}
      />,
    );
    const chart = screen.getByRole('img');
    expect(chart).toHaveAccessibleName(/Highest 9 on 2 Dec, lowest 2 on 1 Dec/);
    await userEvent.click(screen.getByText(/Show “Bookings per day” as a table/));
    const table = screen.getByRole('table', { name: /Bookings per day, table of figures/ });
    expect(within(table).getByText('No data')).toBeInTheDocument();
    expect(within(table).getByText('9')).toBeInTheDocument();
  });

  it('draws two series on one chart with a legend, and a column per series in the table', async () => {
    render(
      <MultiTrendChart
        title="Bookings and completed trips per day"
        format={formatCount}
        series={[
          {
            key: 'a',
            label: 'Bookings',
            points: [
              { day: '2026-12-01', value: 4 },
              { day: '2026-12-02', value: 6 },
            ],
          },
          {
            key: 'b',
            label: 'Completed trips',
            points: [
              { day: '2026-12-01', value: 3 },
              { day: '2026-12-02', value: 5 },
            ],
          },
        ]}
      />,
    );
    const legend = screen.getByRole('list', { name: /Series in/ });
    expect(within(legend).getByText('Bookings')).toBeInTheDocument();
    expect(within(legend).getByText('Completed trips')).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAccessibleName(/Bookings: highest 6/);
    await userEvent.click(screen.getByText(/as a table/));
    const table = screen.getByRole('table');
    expect(
      within(table).getByRole('columnheader', { name: 'Completed trips' }),
    ).toBeInTheDocument();
    expect(within(table).getByText('5')).toBeInTheDocument();
  });

  it('shows a tooltip with the values for the day under the pointer', () => {
    render(
      <TrendChart
        title="Bookings per day"
        kind="bars"
        points={[
          { day: '2026-12-01', value: 2 },
          { day: '2026-12-02', value: 9 },
        ]}
        format={formatCount}
      />,
    );
    const svg = screen.getByRole('img');
    svg.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 760, height: 250, right: 760, bottom: 250 }) as DOMRect;
    fireEvent.pointerMove(svg, { clientX: 700, clientY: 100 });
    const tip = document.querySelector('.chart-tip') as HTMLElement;
    expect(tip).not.toBeNull();
    expect(within(tip).getByText('2 Dec')).toBeInTheDocument();
    expect(within(tip).getByText('9')).toBeInTheDocument();
    fireEvent.pointerLeave(svg);
    expect(document.querySelector('.chart-tip')).toBeNull();
  });

  it('a sparkline is decorative and needs two real values', () => {
    const { container, rerender } = render(<Sparkline points={[1, 3, null, 2]} />);
    expect(container.querySelector('svg')).toHaveAttribute('focusable', 'false');
    expect(screen.queryByRole('img')).toBeNull();
    rerender(<Sparkline points={[null, 5, null]} />);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('a ring lists every part with its label and value, and folds extra parts into Other', () => {
    render(
      <ShareDonut
        title="Bookings by channel"
        format={formatCount}
        rows={[
          { key: 'a', label: 'Patient app', value: 8 },
          { key: 'b', label: 'Hospital portal', value: 2 },
          { key: 'c', label: 'Phone', value: 1, display: '1 (9%)' },
          { key: 'd', label: 'Walk-in', value: 1 },
          { key: 'e', label: 'Partner', value: 1 },
          { key: 'f', label: 'Other source', value: 1 },
        ]}
      />,
    );
    expect(screen.getByText('Patient app')).toBeInTheDocument();
    expect(screen.getByText('1 (9%)')).toBeInTheDocument();
    expect(screen.getByText('Other')).toBeInTheDocument();
    expect(screen.queryByText('Partner')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('a ring with nothing in it says so', () => {
    render(<ShareDonut title="Offers by outcome" format={formatCount} rows={[]} />);
    expect(screen.getByText('No data in this range.')).toBeInTheDocument();
  });

  it('a split bar writes every part and count, even a zero', () => {
    render(
      <StackedBar
        title="Vehicles by eligibility"
        format={formatCount}
        segments={[
          { key: 'e', label: 'Eligible', value: 4, tone: 'success' },
          { key: 'b', label: 'Blocked', value: 0, tone: 'danger' },
        ]}
      />,
    );
    expect(screen.getByText('Eligible')).toBeInTheDocument();
    expect(screen.getByText('Blocked')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  it('a meter keeps the number as text and draws no bar for a missing value', () => {
    const { container, rerender } = render(<Meter value={60}>60%</Meter>);
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(container.querySelector('.meter-fill')).toHaveStyle({ width: '60%' });
    rerender(<Meter value={null}>No data</Meter>);
    expect(container.querySelector('.meter')).toBeNull();
  });

  it('draws no chart, and says so, when there is nothing in the range', () => {
    render(
      <TrendChart
        title="Collected per day"
        points={[{ day: '2026-12-01', value: null }]}
        format={formatCount}
      />,
    );
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('No data in this range.')).toBeInTheDocument();
  });

  it('writes every value beside its bar', () => {
    render(
      <BreakdownBars
        title="Bookings by channel"
        rows={[
          { key: 'a', label: 'Patient app', value: 8 },
          { key: 'b', label: 'Hospital', value: 2, display: '2 (20%)' },
        ]}
        format={formatCount}
      />,
    );
    expect(screen.getByText('Patient app')).toBeInTheDocument();
    expect(screen.getByText('8')).toBeInTheDocument();
    expect(screen.getByText('2 (20%)')).toBeInTheDocument();
  });
});

describe('N-01 overview', () => {
  const overview = {
    ...meta,
    kpis: [
      {
        key: 'bookings.created',
        label: 'Bookings',
        unit: 'count',
        value: 40,
        definition: 'IST days.',
      },
      {
        key: 'dispatch.time_to_accept',
        label: 'Median time to accept',
        unit: 'seconds',
        value: 90,
        definition: 'The median across trips, in IST.',
      },
    ],
    series: [
      { day: '2026-12-05', bookings: 3, completed: 2 },
      { day: '2026-12-06', bookings: 5, completed: 4 },
    ],
    byCategory: [{ code: 'BLS', label: 'Basic life support', count: 6 }],
    byChannel: [{ code: 'PATIENT', label: 'Patient app', count: 8 }],
    financeIncluded: false,
  };

  it('shows the API figures, the IST note and the definitions, and says money is left out for this role', async () => {
    serve({
      '/api/v1/analytics/access': everything,
      '/api/v1/analytics/overview': overview,
      '/api/v1/config/service-zones': [],
    });
    render(<OverviewScreen />);
    expect(await screen.findByText('1 min 30 s')).toBeInTheDocument();
    expect(screen.getByText(/in Indian Standard Time \(IST\)/)).toBeInTheDocument();
    expect(screen.getByText(/is still in progress/)).toBeInTheDocument();
    expect(screen.getByText(/Money figures are not shown for your role/)).toBeInTheDocument();
    expect(screen.getByText('The median across trips, in IST.')).toBeInTheDocument();
    // The menu lists exactly what the API said this person may open.
    const nav = screen.getByRole('navigation', { name: 'Analytics screens' });
    expect(within(nav).getAllByRole('link')).toHaveLength(8);
  });

  it('hides the screens the API says are not allowed from the menu', async () => {
    serve({
      '/api/v1/analytics/access': {
        canReadFinance: false,
        views: everything.views.map((v) => ({ ...v, allowed: v.view === 'overview' })),
      },
      '/api/v1/analytics/overview': overview,
      '/api/v1/config/service-zones': [],
    });
    render(<OverviewScreen />);
    const nav = await screen.findByRole('navigation', { name: 'Analytics screens' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Overview']);
  });

  it('shows the access-denied screen, and fetches no figures, when the API says the view is not allowed', async () => {
    serve({
      '/api/v1/analytics/access': {
        canReadFinance: false,
        views: everything.views.map((v) => ({ ...v, allowed: false })),
      },
      '/api/v1/config/service-zones': [],
    });
    render(<OverviewScreen />);
    expect(await screen.findByText(/You don’t have access to this page/)).toBeInTheDocument();
    expect(get).not.toHaveBeenCalledWith('/api/v1/analytics/overview', expect.anything());
  });

  it('sends the chosen period to the address, so a saved view can reopen it', async () => {
    serve({
      '/api/v1/analytics/access': everything,
      '/api/v1/analytics/overview': overview,
      '/api/v1/config/service-zones': [],
    });
    render(<OverviewScreen />);
    await screen.findByText('1 min 30 s');
    await userEvent.selectOptions(screen.getByLabelText('Period'), '7d');
    expect(replace).toHaveBeenCalledWith('/analytics?range=7d');
  });

  it('asks the API for the range in the address', async () => {
    search = 'range=90d';
    serve({
      '/api/v1/analytics/access': everything,
      '/api/v1/analytics/overview': overview,
      '/api/v1/config/service-zones': [],
    });
    render(<OverviewScreen />);
    await screen.findByText('1 min 30 s');
    expect(get).toHaveBeenCalledWith('/api/v1/analytics/overview', {
      params: { query: { range: '90d' } },
    });
  });

  it('saves a view with its screen, name, period and sharing choice', async () => {
    serve({
      '/api/v1/analytics/access': everything,
      '/api/v1/analytics/overview': overview,
      '/api/v1/config/service-zones': [],
    });
    post.mockResolvedValue(ok({ id: 'v1' }));
    render(<OverviewScreen />);
    await screen.findByText('1 min 30 s');
    await userEvent.click(screen.getByText('Save this view'));
    await userEvent.type(screen.getByLabelText('Name for this view'), 'Weekly review');
    await userEvent.click(screen.getByLabelText(/Let others who may open this screen see it/));
    await userEvent.click(screen.getByRole('button', { name: 'Save view' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/analytics/saved-views', {
        body: {
          screenId: 'N-01',
          name: 'Weekly review',
          filters: { range: '30d' },
          shared: true,
        },
      }),
    );
    expect(await screen.findByText(/Saved “Weekly review”/)).toBeInTheDocument();
  });

  it('says plainly when a zone cannot narrow the figures yet', async () => {
    search = 'range=30d&zone=z-1';
    serve({
      '/api/v1/analytics/access': everything,
      '/api/v1/analytics/overview': {
        ...overview,
        zone: { id: 'z-1', name: 'North', applied: false, note: 'Zones have no boundaries yet.' },
      },
      '/api/v1/config/service-zones': [{ id: 'z-1', name: 'North', status: 'PUBLISHED' }],
    });
    render(<OverviewScreen />);
    expect(await screen.findByText(/North: figures are not narrowed/)).toBeInTheDocument();
    expect(screen.getByText(/Zones have no boundaries yet\./)).toBeInTheDocument();
  });
});

describe('N-04 partners', () => {
  const row = {
    organizationId: 'o1',
    name: 'ABC Ambulance Services',
    status: 'ACTIVE',
    trips: 12,
    offers: 20,
    acceptancePercent: 60,
    averageRating: 4.5,
    ratingCount: 8,
  };

  it('leaves the owed-to-partner column out when the API sent no money', async () => {
    serve({
      '/api/v1/analytics/access': everything,
      '/api/v1/analytics/partners': { ...meta, partners: [row], financeIncluded: false },
      '/api/v1/config/service-zones': [],
    });
    render(<PartnersScreen />);
    expect(await screen.findByText('ABC Ambulance Services')).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(screen.queryByText('Owed to partner')).toBeNull();
    expect(screen.getByText(/not shown for your role/)).toBeInTheDocument();
  });

  it('shows the balance, from whole paise, when the API sent it', async () => {
    serve({
      '/api/v1/analytics/access': everything,
      '/api/v1/analytics/partners': {
        ...meta,
        partners: [{ ...row, payableBalancePaise: 90000 }],
        financeIncluded: true,
      },
      '/api/v1/config/service-zones': [],
    });
    render(<PartnersScreen />);
    expect(await screen.findByText('₹900.00')).toBeInTheDocument();
    expect(screen.getByText('Owed to partner')).toBeInTheDocument();
  });
});

describe('N-05 channels', () => {
  it('shows "Not measured" for on-time, never a made-up percentage', async () => {
    serve({
      '/api/v1/analytics/access': everything,
      '/api/v1/analytics/channels': {
        ...meta,
        series: [{ day: '2026-12-06', patient: 3, hospital: 1 }],
        hospitals: [
          {
            organizationId: 'h1',
            name: 'City General Hospital',
            transfers: 4,
            medianSecondsToArrive: 600,
            arrivalSamples: 4,
            onTimePercent: null,
          },
        ],
        onTimeNote: 'No on-time target has been signed off.',
      },
      '/api/v1/config/service-zones': [],
    });
    render(<ChannelsScreen />);
    expect(await screen.findByText('City General Hospital')).toBeInTheDocument();
    expect(screen.getByText('Not measured')).toBeInTheDocument();
    expect(screen.getByText('10 min (4 trips)')).toBeInTheDocument();
    expect(screen.getByText('No on-time target has been signed off.')).toBeInTheDocument();
  });
});

describe('N-06 finance analytics', () => {
  it('shows the placeholder warning and money from whole paise', async () => {
    serve({
      '/api/v1/analytics/access': everything,
      '/api/v1/analytics/finance': {
        ...meta,
        kpis: [
          {
            key: 'money.collections_paise',
            label: 'Collected',
            unit: 'paise',
            value: 105000,
            definition: 'In IST.',
          },
        ],
        series: [
          {
            day: '2026-12-06',
            collectionsPaise: 105000,
            platformRevenuePaise: 10000,
            partnerPayablePaise: 90000,
          },
        ],
        methods: [
          {
            method: 'GATEWAY',
            label: 'Online payment',
            collectionsPaise: 105000,
            sharePercent: 100,
          },
        ],
        failures: [
          {
            method: 'GATEWAY',
            label: 'Online payment',
            attempts: 2,
            failed: 1,
            failurePercent: 50,
          },
        ],
      },
      '/api/v1/config/service-zones': [],
    });
    render(<FinanceAnalyticsScreen />);
    expect((await screen.findAllByText('₹1,050.00')).length).toBeGreaterThan(0);
    expect(screen.getByText('Placeholder values.')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
  });
});

describe('N-08 reports', () => {
  const saved = [
    {
      id: 'v1',
      screenId: 'N-02',
      name: 'Weekly ops',
      filters: { range: '7d', zone: null },
      shared: false,
      mine: true,
      createdAt: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'v2',
      screenId: 'N-01',
      name: 'Board view',
      filters: { range: '90d', zone: 'z-1' },
      shared: true,
      mine: false,
      createdAt: '2026-12-02T10:00:00.000Z',
    },
  ];

  it('lists saved views, reopens each with its own period and zone, and marks a shared one', async () => {
    serve({ '/api/v1/analytics/access': everything, '/api/v1/analytics/saved-views': saved });
    render(<AnalyticsReportsScreen />);
    const open = await screen.findByRole('link', { name: 'Open Weekly ops' });
    expect(open).toHaveAttribute('href', '/analytics/operations?range=7d');
    expect(screen.getByRole('link', { name: 'Open Board view' })).toHaveAttribute(
      'href',
      '/analytics?range=90d&zone=z-1',
    );
    expect(screen.getByText('Board view (shared with you)')).toBeInTheDocument();
  });

  it('offers a CSV only for the screens the API allows', async () => {
    serve({
      '/api/v1/analytics/access': {
        canReadFinance: false,
        views: everything.views.map((v) => ({
          ...v,
          allowed: ['overview', 'reports'].includes(v.view),
        })),
      },
      '/api/v1/analytics/saved-views': [],
    });
    render(<AnalyticsReportsScreen />);
    expect(await screen.findByRole('button', { name: 'Download Overview' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download Finance analytics' })).toBeNull();
    expect(screen.getByText(/Nothing saved yet/)).toBeInTheDocument();
    expect(screen.getByText(/Scheduled exports .* are not available yet/)).toBeInTheDocument();
  });
});
