import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FinanceDashboardScreen } from './dashboard-screen';
import { LedgerScreen } from './ledger-screen';
import { TariffsScreen } from './tariffs-screen';
import { TaxFeesScreen } from './tax-fees-screen';

const held = new Set<string>();
const get = vi.fn();
const post = vi.fn();
const session = { api: { GET: get, POST: post }, can: (p: string) => held.has(p) };

vi.mock('@/auth/session-provider', () => ({ useSession: () => session }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const ok = (data: unknown) => ({ data, response: { ok: true, status: 200 } });
const serve = (routes: Record<string, unknown>) =>
  get.mockImplementation((path: string) =>
    path in routes
      ? Promise.resolve(ok(routes[path]))
      : Promise.reject(new Error(`unexpected GET ${path}`)),
  );

beforeEach(() => {
  held.clear();
  get.mockReset();
  post.mockReset();
});

describe('F-01 dashboard', () => {
  const summary = {
    kpis: {
      collectedPaise: 1234500,
      collectedCount: 3,
      awaitingCaptureCount: 2,
      awaitingCapturePaise: 105000,
      failedCount: 1,
      openPartnerPayablePaise: 99900,
      platformRevenuePaise: 11100,
      reconciliationExceptions: null,
    },
    needsAction: [
      {
        kind: 'CAPTURE',
        title: 'Capture payment',
        bookingId: 'bk-9',
        detail: 'FDM00009',
      },
      {
        kind: 'TARIFF_VERSION',
        title: 'Tariff version waiting',
        bookingId: null,
        detail: 'DEMO-V2 (Draft)',
      },
    ],
    gateway: { mode: 'mock' },
    hasPlaceholders: true,
  };

  it('shows the figures as the API sent them, links what needs action and says what is a mock', async () => {
    serve({ '/api/v1/finance/summary': summary });
    render(<FinanceDashboardScreen />);
    expect(await screen.findByText('₹12,345.00')).toBeInTheDocument();
    expect(screen.getByText('₹1,050.00')).toBeInTheDocument();
    expect(screen.getByText('Not available')).toBeInTheDocument(); // reconciliation did not answer
    expect(screen.getByText('Placeholder values.')).toBeInTheDocument();
    expect(screen.getByText(/Mock payment gateway \(development\)/)).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'Open' });
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/finance/payments/bk-9',
      '/finance/tariffs',
    ]);
  });

  it('says nothing is waiting, and shows no banners when there are none to show', async () => {
    serve({
      '/api/v1/finance/summary': {
        ...summary,
        needsAction: [],
        gateway: { mode: 'live' },
        hasPlaceholders: false,
      },
    });
    render(<FinanceDashboardScreen />);
    expect(await screen.findByText('Nothing is waiting.')).toBeInTheDocument();
    expect(screen.queryByText('Placeholder values.')).toBeNull();
    expect(screen.queryByText(/Mock payment gateway/)).toBeNull();
  });
});

describe('F-03 tax and fees', () => {
  const settings = (overrides: object = {}) => ({
    settings: [
      {
        key: 'CANCELLATION_FEE_RULE',
        label: 'Cancellation fee rule',
        isPlaceholder: true,
        openQuestion: 'OQ-019',
        inEffect: false,
      },
    ],
    fixed: [{ label: 'Rounding', value: 'Nearest rupee', note: 'Built in' }],
    planTax: [
      {
        planId: 'p1',
        name: 'Demo BLS',
        serviceCategory: 'BLS',
        versionLabel: 'DEMO-V1',
        status: 'ACTIVE',
        taxPercent: 5,
        isPlaceholder: true,
      },
    ],
    agreements: [
      {
        organizationId: 'o1',
        organizationName: 'ABC Ambulance Services',
        platformFeePercent: 10,
        platformFeeFixedPaise: 0,
        settlementCycle: 'WEEKLY',
        settlementDelayDays: 0,
        effectiveFrom: '2026-12-01',
        isPlaceholder: true,
      },
    ],
    placeholders: [{ kind: 'SETTING', label: 'Cancellation fee rule', openQuestion: 'OQ-019' }],
    pendingChanges: [],
    ...overrides,
  });

  it('says the cancellation rule is pending sign-off and marks placeholder values', async () => {
    serve({ '/api/v1/finance/settings': settings() });
    render(<TaxFeesScreen />);
    expect(
      await screen.findByText(/Pending sign-off: no cancellation charge can be made yet/),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Placeholder').length).toBe(2); // the plan tax and the agreement
    expect(screen.getByText(/not signed off by the client/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Propose change' })).toBeNull();
  });

  it('proposes a rule in basis points and paise, with the sign-off reference and reason', async () => {
    held.add('platform.finance.manage');
    serve({ '/api/v1/finance/settings': settings() });
    post.mockResolvedValue(ok({ id: 'cr1' }));
    render(<TaxFeesScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Propose change' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Percent of the estimated fare (%)'), '20');
    await userEvent.type(within(dialog).getByLabelText('Fixed charge (₹)'), '10.50');
    await userEvent.clear(within(dialog).getByLabelText('Tax on the charge (%)'));
    await userEvent.type(within(dialog).getByLabelText('Tax on the charge (%)'), '5');
    await userEvent.type(within(dialog).getByLabelText(/Sign-off reference/), 'MINUTE-12');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Client approved the rule');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/api/v1/config/change-requests', {
      body: {
        target: 'SETTING',
        action: 'UPDATE',
        payload: {
          key: 'CANCELLATION_FEE_RULE',
          value: { percentOfEstimateBp: 2000, fixedPaise: 1050, taxPercent: 5 },
        },
        reason: 'Client approved the rule',
        signOffReference: 'MINUTE-12',
      },
    });
  });

  it('lets an approver decide a waiting change, with a reason', async () => {
    held.add('platform.finance.approve');
    serve({
      '/api/v1/finance/settings': settings({
        pendingChanges: [
          {
            id: 'cr7',
            key: 'CANCELLATION_FEE_RULE',
            label: 'Cancellation fee rule',
            value: { percentOfEstimateBp: 2000, fixedPaise: 1000, taxPercent: 5 },
            reason: 'Signed off in the March minute',
            signOffReference: 'MINUTE-12',
            proposedByUserId: 'u1',
            proposedAt: '2026-12-04T09:00:00Z',
          },
        ],
      }),
    });
    post.mockResolvedValue(ok({ id: 'cr7' }));
    render(<TaxFeesScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Checked against the minute');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/config/change-requests/{id}/decision', {
        params: { path: { id: 'cr7' } },
        body: { decision: 'APPROVE', reason: 'Checked against the minute' },
      }),
    );
  });
});

describe('F-02 tariffs', () => {
  const plan = (id: string, status: string, extra: object = {}) => ({
    id,
    name: `Demo ${id}`,
    versionLabel: 'DEMO-V2',
    serviceCategory: 'BLS',
    channel: null,
    hospitalOrganizationId: null,
    status,
    baseFarePaise: 55000,
    includedKm: 5,
    perKmPaise: 2000,
    waitingFreeMinutes: 10,
    waitingPerMinutePaise: 300,
    categoryMultiplier: 1,
    crewEquipmentChargePaise: 0,
    nightSurchargePercent: 0,
    nightStart: null,
    nightEnd: null,
    taxPercent: 5,
    roadFactor: 1.3,
    signoffReference: null,
    effectiveFrom: null,
    signedOffAt: null,
    createdByUserId: 'u1',
    activatedAt: null,
    retiredAt: null,
    isPlaceholder: true,
    createdAt: '2026-12-01T00:00:00Z',
    ...extra,
  });

  it('offers each step only to the people who may take it', async () => {
    serve({ '/api/v1/finance/tariffs': [plan('a', 'APPROVED', { signoffReference: 'R-1' })] });
    held.add('platform.finance.manage');
    const { unmount } = render(<TariffsScreen />);
    await screen.findByText('Version DEMO-V2');
    expect(screen.queryByRole('button', { name: /Publish/ })).toBeNull(); // manage is not approve
    expect(screen.getByRole('button', { name: 'Start new draft' })).toBeInTheDocument();
    unmount();

    held.clear();
    held.add('platform.finance.approve');
    render(<TariffsScreen />);
    expect(await screen.findByRole('button', { name: /Publish/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start new draft' })).toBeNull();
  });

  it('records a sign-off with its reference and effective date', async () => {
    held.add('platform.finance.approve');
    serve({ '/api/v1/finance/tariffs': [plan('b', 'PENDING_SIGNOFF')] });
    post.mockResolvedValue(ok(plan('b', 'APPROVED')));
    render(<TariffsScreen />);
    await userEvent.click(await screen.findByRole('button', { name: /Record sign-off/ }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Sign-off reference/), 'MAIL-2026-12-04');
    await userEvent.type(within(dialog).getByLabelText('Effective from'), '2027-01-01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record sign-off' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/finance/tariffs/{id}/signoff', {
        params: { path: { id: 'b' } },
        body: { reference: 'MAIL-2026-12-04', effectiveFrom: '2027-01-01' },
      }),
    );
  });
});

describe('F-06 ledger', () => {
  const ledger = (overrides: object = {}) => ({
    page: 1,
    pageSize: 25,
    total: 1,
    items: [
      {
        id: 'e1',
        occurredAt: '2026-12-04T10:00:00Z',
        bookingId: 'bk-1',
        bookingReference: 'FDM00001',
        account: 'PLATFORM_REVENUE',
        entryType: 'INVOICE',
        debitPaise: null,
        creditPaise: 5000,
        organizationId: null,
        organizationName: null,
        adjustmentId: null,
      },
    ],
    balances: [{ account: 'PLATFORM_REVENUE', side: 'CREDIT', balancePaise: 5000 }],
    balanced: true,
    pendingAdjustments: [],
    ...overrides,
  });
  const routes = (l: object) => ({
    '/api/v1/finance/ledger': l,
    '/api/v1/finance/settings': { agreements: [] },
  });

  it('shows balances, whether the entries balance, and links each entry to its booking', async () => {
    serve(routes(ledger()));
    render(<LedgerScreen />);
    expect(await screen.findByText('Debits equal credits for these entries.')).toBeInTheDocument();
    expect(screen.getAllByText('₹50.00').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'FDM00001' })).toHaveAttribute(
      'href',
      '/finance/payments/bk-1',
    );
  });

  it('warns loudly when debits and credits differ', async () => {
    serve(routes(ledger({ balanced: false })));
    render(<LedgerScreen />);
    expect(await screen.findByText(/Debits and credits differ/)).toBeInTheDocument();
  });

  it('proposes an adjustment with signed paise and needs a reason', async () => {
    held.add('platform.finance.manage');
    serve(routes(ledger()));
    post.mockResolvedValue(ok({ id: 'adj1', outcome: 'PENDING' }));
    render(<LedgerScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Manual adjustment' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Amount (₹)', { selector: '#adj-amount-0' }),
      '5',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Amount (₹)', { selector: '#adj-amount-1' }),
      '-5',
    );
    const confirm = within(dialog).getByRole('button', { name: 'Propose adjustment' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Correct a double charge');
    await userEvent.click(confirm);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1].body).toEqual({
      reason: 'Correct a double charge',
      lines: [
        { account: 'CUSTOMER_RECEIVABLE', amountPaise: 500 },
        { account: 'PLATFORM_REVENUE', amountPaise: -500 },
      ],
    });
    expect(
      await screen.findByText(/A second person must approve it before anything is posted/),
    ).toBeInTheDocument();
  });

  it('shows who can decide a waiting adjustment', async () => {
    const pending = {
      id: 'adj9',
      bookingId: 'bk-1',
      bookingReference: 'FDM00001',
      reason: 'Correct a double charge',
      lines: [
        { account: 'CUSTOMER_RECEIVABLE', amountPaise: 500 },
        { account: 'PLATFORM_REVENUE', amountPaise: -500 },
      ],
      createdByUserId: 'u1',
      createdAt: '2026-12-04T10:00:00Z',
    };
    serve(routes(ledger({ pendingAdjustments: [pending] })));
    render(<LedgerScreen />);
    expect(await screen.findByText('Needs a person who can approve')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});
