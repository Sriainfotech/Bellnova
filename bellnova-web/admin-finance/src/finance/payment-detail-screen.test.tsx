import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentDetailScreen } from './payment-detail-screen';

const held = new Set<string>();
const get = vi.fn();
const post = vi.fn();
// One stable object: a new `api` on every render would make useResource refetch forever.
const session = { api: { GET: get, POST: post }, can: (p: string) => held.has(p) };

vi.mock('@/auth/session-provider', () => ({ useSession: () => session }));
vi.mock('next/navigation', () => ({ useParams: () => ({ bookingId: 'bk-1' }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const ok = (data: unknown) => ({ data, response: { ok: true, status: 200 } });
const refused = (status: number, message: string) => ({
  error: { statusCode: status, error: 'ERR', message },
  response: { ok: false, status },
});

const quote = {
  kind: 'FINAL',
  version: 2,
  isEstimate: false,
  lines: [{ code: 'BASE', description: 'Base fare', amountPaise: 50000 }],
  taxablePaise: 50000,
  taxPaise: 2500,
  passThroughPaise: 0,
  roundingPaise: 0,
  totalPaise: 52500,
  currency: 'INR',
  distanceSource: 'GPS',
  createdAt: '2026-12-04T10:00:00Z',
};

const base = {
  billingStatus: 'AWAITING_INVOICE',
  paymentStatus: 'UNPAID',
  needsReview: false,
  reviewReason: null,
  estimate: null,
  current: quote,
  adjustments: [],
  invoice: null,
  paidPaise: 0,
  balancePaise: null,
  booking: {
    id: 'bk-1',
    reference: 'FDM00001',
    channel: 'PATIENT',
    status: 'COMPLETED',
    serviceCategory: 'BLS',
    partnerName: 'ABC Ambulance Services',
    hospitalName: null,
  },
  tariff: { id: 't1', name: 'Demo BLS', versionLabel: 'DEMO-V1', isPlaceholder: true },
  paymentState: 'AWAITING_CAPTURE',
  capturable: true,
  cancellationChargeAllowed: false,
  cancellationChargeNote: null,
  gateway: { mode: 'mock' },
  payments: [
    {
      id: 'pay-1',
      method: 'GATEWAY',
      status: 'AUTHORISED',
      amountPaise: 52500,
      refundedPaise: 0,
      providerReference: 'pay_demo_1',
      failureReason: null,
      collectedBy: null,
      createdAt: '2026-12-04T10:05:00Z',
      capturedAt: null,
      retryLinkSentAt: null,
    },
  ],
  refunds: [],
  creditNotes: [],
  ledger: [],
};

const serve = (bill: object) =>
  get.mockImplementation((path: string) =>
    path === '/api/v1/finance/bookings/{bookingId}/bill'
      ? Promise.resolve(ok(bill))
      : Promise.reject(new Error(`unexpected GET ${path}`)),
  );

describe('F-04.2 payment detail', () => {
  beforeEach(() => {
    held.clear();
    get.mockReset();
    post.mockReset();
  });

  it('labels the mock gateway and the placeholder tariff, and shows the money the API sent', async () => {
    serve(base);
    render(<PaymentDetailScreen />);
    expect(await screen.findByText(/Mock payment gateway \(development\)/)).toBeInTheDocument();
    expect(screen.getByText('Placeholder values.')).toBeInTheDocument();
    expect(screen.getAllByText('₹525.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Awaiting capture').length).toBeGreaterThan(0);
  });

  it('shows no action to someone who can only read finance', async () => {
    held.add('platform.finance.read');
    serve(base);
    render(<PaymentDetailScreen />);
    await screen.findByRole('heading', { name: /FDM00001/ });
    expect(screen.queryByRole('button', { name: 'Capture payment' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
  });

  it('captures with an Idempotency-Key, and a retry after a failure sends the SAME key', async () => {
    held.add('platform.finance.manage');
    serve(base);
    post
      .mockResolvedValueOnce(refused(502, 'The payment gateway did not capture the payment.'))
      .mockResolvedValueOnce(
        ok({
          paymentId: 'pay-1',
          bookingId: 'bk-1',
          amountPaise: 52500,
          invoiceNumber: 'BN/2026-27/000007',
          gatewayMode: 'mock',
          gatewayReference: 'cap_1',
        }),
      );
    render(<PaymentDetailScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Capture payment' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Capture payment' }));
    expect(await within(dialog).findByText(/did not capture/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Capture payment' }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    const keys = post.mock.calls.map(([, init]) => init.params.header['Idempotency-Key']);
    expect(keys[0]).toMatch(/^ui-[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(post.mock.calls[0]![0]).toBe('/api/v1/finance/bookings/{bookingId}/payments/capture');
    expect(
      await screen.findByText(/Invoice BN\/2026-27\/000007 issued \(Mock payment gateway/),
    ).toBeInTheDocument();
  });

  it('needs an amount and a reason before it refunds, and sends paise with the key and reason', async () => {
    held.add('platform.finance.manage');
    serve({
      ...base,
      capturable: false,
      paymentState: 'CAPTURED',
      payments: [{ ...base.payments[0], status: 'SUCCEEDED', capturedAt: '2026-12-04T10:10:00Z' }],
    });
    post.mockResolvedValue(
      ok({
        refundId: 'r1',
        amountPaise: 15050,
        creditNoteId: 'cn1',
        creditNoteNumber: 'CN/2026-27/000001',
        gatewayMode: 'mock',
      }),
    );
    render(<PaymentDetailScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Refund' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Refund amount (₹)'), '150.5');
    expect(confirm).toBeDisabled(); // still no reason
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Service not delivered');
    await userEvent.click(confirm);

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const [path, init] = post.mock.calls[0]!;
    expect(path).toBe('/api/v1/finance/payments/{paymentId}/refunds');
    expect(init.body).toEqual({ amountPaise: 15050, reason: 'Service not delivered' });
    expect(init.params.header['Idempotency-Key']).toMatch(/^ui-/);
    expect(await screen.findByText(/Credit note CN\/2026-27\/000001 issued/)).toBeInTheDocument();
  });

  it('explains why a cancelled booking cannot be charged when no rule is signed off', async () => {
    held.add('platform.finance.manage');
    serve({
      ...base,
      billingStatus: 'NOT_BILLABLE',
      paymentState: 'CANCELLED',
      capturable: false,
      current: null,
      payments: [],
      booking: { ...base.booking, status: 'CANCELLED' },
      cancellationChargeAllowed: false,
      cancellationChargeNote: 'No cancellation fee rule has been signed off yet.',
    });
    render(<PaymentDetailScreen />);
    expect(
      await screen.findByText(/No cancellation fee rule has been signed off/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Charge cancellation' })).toBeNull();
  });
});
