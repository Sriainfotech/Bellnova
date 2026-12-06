import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/errors';
import { ReconciliationScreen } from './reconciliation-screen';
import { ReportsScreen } from './reports-screen';
import { SettlementsScreen } from './settlements-screen';
import { cycleStatusLabel, formatDay, batchStateLabel, payoutModeLabel } from './settlement-labels';

const held = new Set<string>();
const get = vi.fn();
const post = vi.fn();
// One stable object, or useResource would refetch forever (see CLAUDE.md, Gotchas).
const session = { api: { GET: get, POST: post }, can: (p: string) => held.has(p) };

vi.mock('@/auth/session-provider', () => ({ useSession: () => session }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const ok = (data: unknown) => ({ data, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({
  error: { message, error: 'X', details: [] },
  response: { ok: false, status },
});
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

describe('settlement wording', () => {
  it('says a held batch is on hold, and a paid one is paid whatever its hold flag', () => {
    expect(batchStateLabel('DRAFT', true)).toBe('On hold');
    expect(batchStateLabel('DRAFT', false)).toBe('Waiting for approval');
    expect(batchStateLabel('PAID', true)).toBe('Paid');
    expect(cycleStatusLabel('CALCULATED')).toBe('Calculated');
    expect(payoutModeLabel('mock')).toMatch(/Mock/);
  });

  it('writes a day without shifting it by a time zone', () => {
    expect(formatDay('2026-11-30')).toBe('30 Nov 2026');
    expect(formatDay(null)).toBe('—');
  });
});

// ---------------------------------------------------------------------------------------------
// F-07
// ---------------------------------------------------------------------------------------------

describe('F-07 settlements', () => {
  const summary = (over: object = {}) => ({
    id: 'c1',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    payoutDate: '2026-12-02',
    status: 'CALCULATED',
    batchCount: 2,
    heldCount: 1,
    totalPayablePaise: 150000,
    adjustmentPaise: -5000,
    payoutPaise: 145000,
    calculatedAt: '2026-12-01T10:00:00Z',
    approvedAt: null,
    paidAt: null,
    bankReference: null,
    bankAdapter: null,
    calculatedBy: null,
    approvedBy: null,
    ...over,
  });
  const batch = (over: object = {}) => ({
    id: 'b1',
    organizationId: 'o1',
    organizationName: 'Demo Fleet',
    cutoffDate: '2026-11-30',
    status: 'DRAFT',
    entryCount: 2,
    totalPayablePaise: 150000,
    adjustmentPaise: -5000,
    payoutPaise: 145000,
    held: false,
    holdReason: null,
    payoutReference: null,
    adjustments: [
      { id: 'a1', batchId: 'b1', amountPaise: -5000, reason: 'Recovery', createdAt: '2026-12-01' },
    ],
    ...over,
  });
  const detail = (over: object = {}, batches = [batch()]) => ({
    ...summary(),
    batches,
    payoutAdapterMode: 'mock',
    ...over,
  });
  const routes = (d: object = detail()) => ({
    '/api/v1/finance/settlement-cycles': {
      items: [summary()],
      page: 1,
      pageSize: 10,
      total: 1,
    },
    '/api/v1/finance/settlement-cycles/{id}': d,
  });
  const open = async () => {
    render(<SettlementsScreen />);
    await userEvent.click(await screen.findByRole('button', { name: /View cycle/ }));
    await screen.findByRole('heading', { name: /Cycle 1 Nov 2026 to 30 Nov 2026/ });
  };

  it('shows the cycle, its batches, the amounts as sent, and says the bank is a mock', async () => {
    serve(routes());
    await open();
    expect(screen.getByText(/Mock bank payout \(development\)/)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Partner batches in this cycle' });
    const row = within(table).getByRole('row', { name: /Demo Fleet/ });
    expect(row).toHaveTextContent('₹1,500.00');
    expect(row).toHaveTextContent('−₹50.00');
    expect(row).toHaveTextContent('₹1,450.00');
    expect(row).toHaveTextContent('Waiting for approval');
    expect(screen.getByText(/The person who calculated a cycle cannot approve it/)).toBeVisible();
  });

  it('shows a held batch with its reason, and the Release action', async () => {
    held.add('platform.finance.manage');
    serve(
      routes(
        detail({}, [batch({ held: true, holdReason: 'The partner organisation is suspended.' })]),
      ),
    );
    await open();
    expect(screen.getAllByText('On hold').length).toBeGreaterThan(0);
    expect(screen.getByText(/The partner organisation is suspended\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Release Demo Fleet' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Adjust Demo Fleet' })).not.toBeNull(); // still a DRAFT
  });

  it('offers each step only to the people who may take it', async () => {
    serve(routes());
    held.add('platform.finance.manage');
    const { unmount } = render(<SettlementsScreen />);
    await userEvent.click(await screen.findByRole('button', { name: /View cycle/ }));
    await screen.findByText('Partner batches in this cycle');
    expect(screen.getByRole('button', { name: 'Calculate again' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve the cycle' })).toBeNull();
    unmount();

    held.clear();
    held.add('platform.finance.approve');
    render(<SettlementsScreen />);
    await userEvent.click(await screen.findByRole('button', { name: /View cycle/ }));
    expect(await screen.findByRole('button', { name: 'Approve the cycle' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Calculate again' })).toBeNull();
  });

  it('opens a cycle with the dates finance typed, and fills nothing in for them', async () => {
    held.add('platform.finance.manage');
    serve(routes());
    post.mockResolvedValue(ok(detail()));
    render(<SettlementsScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Open a cycle' }));
    const dialog = screen.getByRole('dialog');
    const start = within(dialog).getByLabelText('Period starts');
    expect(start).toHaveValue('');
    expect(within(dialog).getByLabelText('Payout date')).toHaveValue('');
    await userEvent.type(start, '2026-11-01');
    await userEvent.type(within(dialog).getByLabelText('Period ends'), '2026-11-30');
    await userEvent.type(within(dialog).getByLabelText('Payout date'), '2026-12-02');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Open cycle' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/finance/settlement-cycles', {
        body: { periodStart: '2026-11-01', periodEnd: '2026-11-30', payoutDate: '2026-12-02' },
      }),
    );
  });

  it('puts a batch on hold only with a reason', async () => {
    held.add('platform.finance.manage');
    serve(routes());
    post.mockResolvedValue(ok(batch({ held: true })));
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Hold Demo Fleet' }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Put on hold' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Query on a trip');
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/finance/settlements/{batchId}/hold', {
        params: { path: { batchId: 'b1' } },
        body: { held: true, reason: 'Query on a trip' },
      }),
    );
  });

  it('adds an adjustment in signed paise with a reason', async () => {
    held.add('platform.finance.manage');
    serve(routes());
    post.mockResolvedValue(ok(batch()));
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Adjust Demo Fleet' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Amount (₹)'), '-25.50');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Recovery of an overpayment');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/finance/settlements/{batchId}/adjustments', {
        params: { path: { batchId: 'b1' } },
        body: { amountPaise: -2550, reason: 'Recovery of an overpayment' },
      }),
    );
  });

  it('approves with an Idempotency-Key, and shows the four-eyes refusal in the dialog', async () => {
    held.add('platform.finance.approve');
    serve(routes());
    post.mockResolvedValue(
      fail(
        403,
        'The person who calculated this settlement cannot approve it; ask a second finance person.',
      ),
    );
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Approve the cycle' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve the cycle' }));
    expect(
      await within(dialog).findByText(/cannot approve it; ask a second finance person/),
    ).toBeVisible();
    // Pressing it again repeats the SAME key, so the backend never approves twice.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve the cycle' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    const keys = post.mock.calls.map((c) => c[1].params.header['Idempotency-Key']);
    expect(keys[0]).toMatch(/^ui-/);
    expect(keys[1]).toBe(keys[0]);
    expect(post.mock.calls[0]![0]).toBe('/api/v1/finance/settlement-cycles/{id}/approve');
  });

  it('shows the partner statement: what is owed, each batch with its adjustment, payout and bank reference', async () => {
    serve({
      ...routes(
        detail({ status: 'PAID' }, [batch({ status: 'PAID', payoutReference: 'MOCKBANK-1' })]),
      ),
      '/api/v1/finance/partners/{organizationId}/statement': {
        organizationId: 'o1',
        balancePaise: 0,
        unsettled: [],
        batches: [
          {
            id: 'b1',
            cutoffDate: '2026-11-30',
            status: 'PAID',
            totalPayablePaise: 150000,
            entryCount: 2,
            payoutReference: 'MOCKBANK-1',
            createdAt: '2026-12-01',
            paidAt: '2026-12-02',
            cycleId: 'c1',
            held: false,
            holdReason: null,
            adjustmentPaise: -5000,
            payoutPaise: 145000,
          },
        ],
        cycles: [],
        adjustments: [],
      },
    });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Statement Demo Fleet' }));
    expect(
      await screen.findByRole('heading', { name: 'Partner statement: Demo Fleet' }),
    ).toBeVisible();
    const table = await screen.findByRole('table', {
      name: 'Settlement batches on the statement of Demo Fleet',
    });
    const row = within(table).getByRole('row', { name: /30 Nov 2026/ });
    expect(row).toHaveTextContent('Paid');
    expect(row).toHaveTextContent('₹1,450.00');
    expect(row).toHaveTextContent('−₹50.00');
    expect(row).toHaveTextContent('MOCKBANK-1');
    expect(screen.getByText(/Still owed to the partner by the ledger/)).toHaveTextContent('₹0.00');
    await userEvent.click(screen.getByRole('button', { name: 'Close statement' }));
    expect(screen.queryByRole('heading', { name: /Partner statement/ })).toBeNull();
  });

  it('says plainly when no bank is configured, instead of offering a mock', async () => {
    serve(routes(detail({ status: 'APPROVED', payoutAdapterMode: 'not_configured' })));
    held.add('platform.finance.manage');
    await open();
    expect(screen.getByText(/No bank payout configured/)).toBeInTheDocument();
    expect(screen.queryByText(/Mock bank payout/)).toBeNull();
  });

  it('turns an error into words and keeps the screen usable', async () => {
    get.mockRejectedValue(new ApiError(500, { message: 'The server could not answer' }));
    render(<SettlementsScreen />);
    expect(await screen.findByText(/The server could not answer/)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------------
// F-08
// ---------------------------------------------------------------------------------------------

describe('F-08 reconciliation', () => {
  const exception = (over: object = {}) => ({
    id: 'x1',
    importId: 'i1',
    importFileName: 'gateway.csv',
    kind: 'AMOUNT_MISMATCH',
    providerReference: 'gw_1',
    bookingId: 'bk-1',
    bookingReference: 'FDM00004',
    fileAmountPaise: 79000,
    paymentAmountPaise: 80000,
    details: 'The gateway settled ₹790.00; this system captured ₹800.00.',
    status: 'OPEN',
    allowedActions: ['DISPUTE_WITH_GATEWAY', 'ADJUST_LEDGER', 'ACKNOWLEDGE'],
    resolutionAction: null,
    resolutionReason: null,
    resolutionAdjustmentId: null,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: '2026-12-04T10:00:00Z',
    ...over,
  });
  const routes = (items: object[] = [exception()], open = items.length) => ({
    '/api/v1/finance/reconciliation': { ledgerBalanced: true, invoices: [] },
    '/api/v1/finance/reconciliation/imports': {
      items: [
        {
          id: 'i1',
          fileName: 'gateway.csv',
          rowCount: 7,
          matchedCount: 2,
          exceptionCount: 5,
          openExceptions: open,
          importedBy: null,
          importedAt: '2026-12-04T10:00:00Z',
        },
      ],
      page: 1,
      pageSize: 5,
      total: 1,
    },
    '/api/v1/finance/reconciliation/exceptions': {
      items,
      page: 1,
      pageSize: 10,
      total: items.length,
      open,
    },
  });

  it('shows whether the ledger balances, the files imported and each exception with both amounts', async () => {
    serve(routes());
    render(<ReconciliationScreen />);
    expect(await screen.findByText('Debits equal credits across the whole ledger.')).toBeVisible();
    const table = await screen.findByRole('table', { name: 'Gateway exceptions, open first' });
    const row = within(table).getByRole('row', { name: /gw_1/ });
    expect(row).toHaveTextContent('Amount differs');
    expect(row).toHaveTextContent('₹790.00');
    expect(row).toHaveTextContent('₹800.00');
    expect(within(row).getByRole('link', { name: 'FDM00004' })).toHaveAttribute(
      'href',
      '/finance/payments/bk-1',
    );
    expect(
      screen.getByRole('table', { name: 'Imported gateway files, newest first' }),
    ).toBeVisible();
    expect(screen.getByText('1 open exception across every file.')).toBeVisible();
  });

  it('says so when nothing is open', async () => {
    serve(routes([], 0));
    render(<ReconciliationScreen />);
    expect(await screen.findByText('No open exceptions.')).toBeVisible();
  });

  it('warns loudly when the ledger does not balance', async () => {
    serve({
      ...routes(),
      '/api/v1/finance/reconciliation': { ledgerBalanced: false, invoices: [] },
    });
    render(<ReconciliationScreen />);
    expect(await screen.findByText(/Debits and credits differ across the ledger/)).toBeVisible();
  });

  it('offers only the actions that fit the exception, and needs a reason', async () => {
    held.add('platform.finance.manage');
    serve(routes());
    post.mockResolvedValue(
      ok({ exception: exception({ status: 'RESOLVED' }), adjustmentOutcome: null }),
    );
    render(<ReconciliationScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Resolve gw_1' }));
    const dialog = screen.getByRole('dialog');
    const options = within(dialog)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual([
      'Dispute with the gateway',
      'Adjust the ledger',
      'Acknowledge (no action needed)',
    ]);
    expect(within(dialog).queryByText('Link to a booking')).toBeNull();
    const confirm = within(dialog).getByRole('button', { name: 'Resolve' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Raised with the gateway');
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/finance/reconciliation/exceptions/{id}/resolve', {
        params: { path: { id: 'x1' } },
        body: { action: 'DISPUTE_WITH_GATEWAY', reason: 'Raised with the gateway' },
      }),
    );
  });

  it('adjusts the ledger with signed paise lines and says a second person must approve', async () => {
    held.add('platform.finance.manage');
    serve(routes());
    post.mockResolvedValue(
      ok({ exception: exception({ status: 'RESOLVED' }), adjustmentOutcome: 'PENDING' }),
    );
    render(<ReconciliationScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Resolve gw_1' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.selectOptions(
      within(dialog).getByLabelText('What will you do'),
      'ADJUST_LEDGER',
    );
    const amounts = within(dialog).getAllByLabelText('Amount (₹)');
    await userEvent.type(amounts[0]!, '-10');
    await userEvent.type(amounts[1]!, '-10');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'The gateway kept a fee');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1].body).toEqual({
      action: 'ADJUST_LEDGER',
      reason: 'The gateway kept a fee',
      lines: [
        { account: 'CASH_AND_BANK', amountPaise: -1000 },
        { account: 'PLATFORM_REVENUE', amountPaise: -1000 },
      ],
    });
    expect(await screen.findByText(/waits for a second person to approve it/)).toBeVisible();
  });

  it('asks for a booking reference when linking an unknown payment', async () => {
    held.add('platform.finance.manage');
    serve(
      routes([
        exception({
          kind: 'UNKNOWN_REFERENCE',
          bookingId: null,
          bookingReference: null,
          paymentAmountPaise: null,
          allowedActions: ['LINK_TO_BOOKING', 'ESCALATE_TO_GATEWAY', 'ACKNOWLEDGE'],
        }),
      ]),
    );
    post.mockResolvedValue(
      ok({ exception: exception({ status: 'RESOLVED' }), adjustmentOutcome: null }),
    );
    render(<ReconciliationScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Resolve gw_1' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Booking reference'), 'FDM00004');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Matches the desk record');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1].body).toEqual({
      action: 'LINK_TO_BOOKING',
      reason: 'Matches the desk record',
      bookingReference: 'FDM00004',
    });
  });

  it('hides the import and resolve actions from people who cannot manage finance', async () => {
    serve(routes());
    render(<ReconciliationScreen />);
    await screen.findByRole('table', { name: 'Gateway exceptions, open first' });
    expect(screen.queryByLabelText('Gateway settlement file (CSV)')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resolve gw_1' })).toBeNull();
  });

  it('imports the text of the chosen file, and shows a refusal in words', async () => {
    held.add('platform.finance.manage');
    serve(routes());
    post.mockResolvedValueOnce(
      fail(409, 'This file was already imported as "gateway.csv" on 2026-12-04.'),
    );
    render(<ReconciliationScreen />);
    const csv = 'provider_reference,amount_paise,settled_on\r\ngw_1,79000,2026-12-04\r\n';
    const file = new File([csv], 'gateway.csv', { type: 'text/csv' });
    file.text = async () => csv; // jsdom has no File.text()
    await userEvent.upload(await screen.findByLabelText('Gateway settlement file (CSV)'), file);
    await userEvent.click(screen.getByRole('button', { name: 'Import file' }));
    expect(await screen.findByText(/already imported as "gateway.csv"/)).toBeVisible();
    expect(post).toHaveBeenCalledWith('/api/v1/finance/reconciliation/imports', {
      body: { fileName: 'gateway.csv', content: csv },
    });
  });

  it('empties the file box after an import, so the same file can be chosen again', async () => {
    held.add('platform.finance.manage');
    serve(routes());
    post.mockResolvedValueOnce(
      ok({
        import: { fileName: 'gateway.csv', rowCount: 1, matchedCount: 1, exceptionCount: 0 },
        exceptions: [],
      }),
    );
    render(<ReconciliationScreen />);
    const csv = 'provider_reference,amount_paise,settled_on\r\ngw_1,79000,2026-12-04\r\n';
    const file = new File([csv], 'gateway.csv', { type: 'text/csv' });
    file.text = async () => csv;
    const box = (await screen.findByLabelText('Gateway settlement file (CSV)')) as HTMLInputElement;
    await userEvent.upload(box, file);
    expect(box.files).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Import file' }));
    expect(await screen.findByText(/Imported gateway\.csv: 1 rows, 1 matched/)).toBeVisible();
    const fresh = screen.getByLabelText('Gateway settlement file (CSV)') as HTMLInputElement;
    expect(fresh.files).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Import file' })).toBeDisabled();
  });
});

// ---------------------------------------------------------------------------------------------
// F-09
// ---------------------------------------------------------------------------------------------

describe('F-09 finance reports', () => {
  const list = [
    { key: 'gst', title: 'GST summary', description: 'Every invoice issued in the period.' },
    { key: 'payment-failures', title: 'Payment failures', description: 'Failed gateway payments.' },
  ];
  const report = (over: object = {}) => ({
    key: 'gst',
    title: 'GST summary',
    from: '2026-12-01',
    to: '2026-12-04',
    generatedAt: '2026-12-04T10:00:00Z',
    placeholder: true,
    complete: true,
    columns: [
      { key: 'invoice_number', label: 'Invoice', kind: 'text' },
      { key: 'issued_on', label: 'Issued', kind: 'date' },
      { key: 'tax_paise', label: 'Tax', kind: 'paise' },
    ],
    rows: [{ invoice_number: 'BN/2026-27/000001', issued_on: '2026-12-02', tax_paise: 5000 }],
    ...over,
  });

  it('starts empty, asks for a report, and shows rupees for whole paise', async () => {
    serve({ '/api/v1/finance/reports': list, '/api/v1/finance/reports/{key}': report() });
    render(<ReportsScreen />);
    const choose = await screen.findByLabelText('Report');
    expect(screen.getByRole('button', { name: 'Show the report' })).toBeDisabled();
    await userEvent.selectOptions(choose, 'gst');
    expect(screen.getByText('Every invoice issued in the period.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Show the report' }));
    const table = await screen.findByRole('table', { name: 'GST summary figures' });
    expect(within(table).getByRole('row', { name: /BN\/2026-27\/000001/ })).toHaveTextContent(
      '₹50.00',
    );
    expect(within(table).getByRole('row', { name: /BN\/2026-27\/000001/ })).toHaveTextContent(
      '2 Dec 2026',
    );
    expect(screen.getByText('Placeholder values.')).toBeVisible();
    const call = get.mock.calls.find((c) => c[0] === '/api/v1/finance/reports/{key}')!;
    expect(call[1].params.path).toEqual({ key: 'gst' });
    expect(call[1].params.query.from).toMatch(/^\d{4}-\d{2}-01$/);
    expect(call[1].params.query.format).toBeUndefined();
  });

  it('says when a report was cut short, and when there is nothing to report', async () => {
    serve({
      '/api/v1/finance/reports': list,
      '/api/v1/finance/reports/{key}': report({ rows: [], complete: false, placeholder: false }),
    });
    render(<ReportsScreen />);
    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'gst');
    await userEvent.click(screen.getByRole('button', { name: 'Show the report' }));
    expect(await screen.findByText('Nothing to report for this period.')).toBeVisible();
    expect(screen.getByText(/cut short at the row limit/)).toBeVisible();
    expect(screen.queryByText('Placeholder values.')).toBeNull();
  });

  it('downloads the CSV the backend wrote, as text', async () => {
    const csv = 'invoice_number,issued_on\r\nBN/1,2026-12-02\r\n';
    get.mockImplementation((path: string, init: { parseAs?: string }) =>
      Promise.resolve(
        ok(path === '/api/v1/finance/reports' ? list : init?.parseAs === 'text' ? csv : report()),
      ),
    );
    const created: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      created.push(blob);
      return 'blob:test';
    });
    URL.revokeObjectURL = vi.fn();
    // jsdom cannot follow a download link; the click itself is not what is under test.
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    render(<ReportsScreen />);
    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'gst');
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(await screen.findByText(/Downloaded finance-gst-/)).toBeVisible();
    const call = get.mock.calls.find((c) => c[1]?.parseAs === 'text')!;
    expect(call[1].params.query.format).toBe('csv');
    expect(created).toHaveLength(1);
    expect(await created[0]!.text()).toBe(csv);
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it('shows a refused period in words', async () => {
    get.mockImplementation((path: string) =>
      path === '/api/v1/finance/reports'
        ? Promise.resolve(ok(list))
        : Promise.resolve(fail(400, 'A report covers at most 366 days')),
    );
    render(<ReportsScreen />);
    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'gst');
    await userEvent.click(screen.getByRole('button', { name: 'Show the report' }));
    expect(await screen.findByText('A report covers at most 366 days')).toBeVisible();
  });
});
