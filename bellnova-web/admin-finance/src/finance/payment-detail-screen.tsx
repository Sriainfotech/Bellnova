'use client';

import {
  Button,
  DataTable,
  DescriptionList,
  Notice,
  StatusBadge,
  TextField,
  Timeline,
  type TimelineItem,
} from '@bellnova/ui';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDateTime } from '@/compliance/labels';
import { ErrorNotice } from '@/ui/error-notice';
import { FormDialog } from '@/ui/form-dialog';
import { ReasonDialog } from '@/ui/reason-dialog';
import { useResource } from '@/ui/use-resource';
import {
  adapterModeLabel,
  billingStatusLabel,
  channelLabel,
  entryTypeLabel,
  formatMoney,
  gatewayModeLabel,
  ledgerAccountLabel,
  methodLabel,
  PAYMENT_RECORD_LABEL,
  paymentStateLabel,
  paymentStateTone,
  paymentStatusLabel,
  rupeesToPaise,
  serviceCategoryLabel,
} from './labels';
import { DocNumber, GatewayNotice, newIdempotencyKey, PlaceholderBanner } from './parts';

type Bill = components['schemas']['FinanceBillResponse'];
type Dialogs = 'capture' | 'retry' | 'refund' | 'cancel' | null;

/** Everything about one payment on one booking: amounts, attempts, refunds, documents and ledger entries. */
export function PaymentDetailScreen() {
  const { bookingId } = useParams<{ bookingId: string }>();
  const { api, can } = useSession();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchBill = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/bookings/{bookingId}/bill', {
          params: { path: { bookingId } },
        }),
      ),
    [api, bookingId],
  );
  const { data: bill, error, reload } = useResource(fetchBill);

  if (!bill) {
    return (
      <>
        <p>
          <Link href="/finance/payments">Back to payments</Link>
        </p>
        <ErrorNotice error={error} />
        {error ? null : <p role="status">Loading the payment…</p>}
      </>
    );
  }

  const canManage = can('platform.finance.manage');
  const quote = bill.current ?? bill.estimate;
  const failure = bill.payments.find((p) => p.status === 'FAILED');
  const refundable = bill.payments.filter(
    (p) => p.status === 'SUCCEEDED' && p.amountPaise > p.refundedPaise,
  );
  const placeholder = bill.tariff?.isPlaceholder === true;
  const done = (message: string) => {
    setNotice(message);
    reload();
  };

  return (
    <>
      <p>
        <Link href="/finance/payments">Back to payments</Link>
      </p>
      <h2 style={{ marginTop: 0 }}>
        {bill.booking.reference}{' '}
        <StatusBadge tone={paymentStateTone(bill.paymentState)}>
          {paymentStateLabel(bill.paymentState)}
        </StatusBadge>
      </h2>
      {placeholder ? <PlaceholderBanner /> : null}
      <GatewayNotice mode={bill.gateway.mode} />
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      {failure ? (
        <Notice kind="warning" role="status">
          The gateway reported: {failure.failureReason ?? 'the payment failed'}.
          {bill.paymentState === 'RETRY_SENT'
            ? ' A retry link has been sent to the person who booked.'
            : ' A retry link can go to the person who booked.'}
        </Notice>
      ) : null}
      {bill.booking.channel === 'HOSPITAL' ? (
        <Notice kind="info" role="status">
          Institutional booking: it is billed on the hospital’s invoice
          {bill.booking.hospitalName ? ` (${bill.booking.hospitalName})` : ''}, not charged per
          trip.
        </Notice>
      ) : null}
      {bill.booking.status === 'CANCELLED' && !bill.invoice ? (
        <Notice kind="info" role="status">
          This booking was cancelled before it was invoiced.{' '}
          {bill.cancellationChargeAllowed
            ? 'A cancellation charge can be applied using the signed-off rule.'
            : (bill.cancellationChargeNote ?? 'No cancellation charge is possible.')}
        </Notice>
      ) : null}

      <div className="actions-row">
        {canManage && bill.capturable ? (
          <Button onClick={() => setDialog('capture')}>Capture payment</Button>
        ) : null}
        {canManage && bill.paymentState === 'FAILED' ? (
          <Button onClick={() => setDialog('retry')}>Send retry link</Button>
        ) : null}
        {canManage && refundable.length > 0 ? (
          <Button variant="secondary" onClick={() => setDialog('refund')}>
            Refund
          </Button>
        ) : null}
        {canManage && bill.cancellationChargeAllowed ? (
          <Button variant="secondary" onClick={() => setDialog('cancel')}>
            Charge cancellation
          </Button>
        ) : null}
      </div>

      <section aria-labelledby="pay-summary">
        <h3 id="pay-summary">Booking and billing</h3>
        <DescriptionList
          items={[
            { term: 'Booking', description: bill.booking.reference },
            { term: 'Channel', description: channelLabel(bill.booking.channel) },
            { term: 'Category', description: serviceCategoryLabel(bill.booking.serviceCategory) },
            { term: 'Partner', description: bill.booking.partnerName ?? '—' },
            ...(bill.booking.hospitalName
              ? [{ term: 'Hospital', description: bill.booking.hospitalName }]
              : []),
            {
              term: 'Tariff',
              description: bill.tariff
                ? `${bill.tariff.name}${bill.tariff.versionLabel ? ` · ${bill.tariff.versionLabel}` : ''}`
                : '—',
            },
            { term: 'Billing', description: billingStatusLabel(bill.billingStatus) },
            { term: 'Payment', description: paymentStatusLabel(bill.paymentStatus) },
            {
              term: 'Invoice',
              description: bill.invoice ? (
                <DocNumber>{bill.invoice.number}</DocNumber>
              ) : (
                'Not issued yet'
              ),
            },
            { term: 'Paid so far', description: formatMoney(bill.paidPaise) },
            {
              term: 'Balance',
              description: bill.balancePaise === null ? '—' : formatMoney(bill.balancePaise),
            },
          ]}
        />
      </section>

      {quote ? (
        <section aria-labelledby="pay-amount">
          <h3 id="pay-amount">Amount ({quote.isEstimate ? 'estimate' : 'final fare'})</h3>
          <DataTable caption="Fare lines">
            <thead>
              <tr>
                <th scope="col">Line</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {quote.lines.map((l) => (
                <tr key={`${l.code}-${l.description}`}>
                  <th scope="row">{l.description}</th>
                  <td>{formatMoney(l.amountPaise)}</td>
                </tr>
              ))}
              <tr>
                <th scope="row">Tax</th>
                <td>{formatMoney(quote.taxPaise)}</td>
              </tr>
              <tr>
                <th scope="row">Customer pays</th>
                <td>
                  <strong>{formatMoney(quote.totalPaise)}</strong>
                </td>
              </tr>
            </tbody>
          </DataTable>
        </section>
      ) : null}

      <section>
        <h3>Payment attempts</h3>
        <DataTable caption="Payment attempts">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Method</th>
              <th scope="col">Status</th>
              <th scope="col">Amount</th>
              <th scope="col">Refunded</th>
              <th scope="col">Reference</th>
            </tr>
          </thead>
          <tbody>
            {bill.payments.length === 0 ? (
              <tr>
                <td colSpan={6}>No payment has been recorded.</td>
              </tr>
            ) : (
              bill.payments.map((p) => (
                <tr key={p.id}>
                  <th scope="row">{formatDateTime(p.createdAt)}</th>
                  <td>{methodLabel(p.method)}</td>
                  <td>{PAYMENT_RECORD_LABEL[p.status] ?? p.status}</td>
                  <td>{formatMoney(p.amountPaise)}</td>
                  <td>{formatMoney(p.refundedPaise)}</td>
                  <td>{p.providerReference ?? '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>

      {bill.creditNotes.length > 0 ? (
        <section aria-labelledby="pay-credit-notes">
          <h3 id="pay-credit-notes">Credit notes</h3>
          <DataTable caption="Credit notes for this booking">
            <thead>
              <tr>
                <th scope="col">Credit note</th>
                <th scope="col">Against invoice</th>
                <th scope="col">Amount</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              {bill.creditNotes.map((c) => (
                <tr key={c.id}>
                  <th scope="row">
                    <DocNumber>{c.number}</DocNumber>
                  </th>
                  <td>
                    <DocNumber>{c.invoiceNumber}</DocNumber>
                  </td>
                  <td>{formatMoney(c.amountPaise)}</td>
                  <td>{c.reason}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </section>
      ) : null}

      <section>
        <h3>Ledger entries for this booking</h3>
        <DataTable caption="Ledger entries for this booking">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Account</th>
              <th scope="col">Type</th>
              <th scope="col">Debit</th>
              <th scope="col">Credit</th>
            </tr>
          </thead>
          <tbody>
            {bill.ledger.length === 0 ? (
              <tr>
                <td colSpan={5}>Nothing has been posted yet.</td>
              </tr>
            ) : (
              bill.ledger.map((e) => (
                <tr key={e.id}>
                  <th scope="row">{formatDateTime(e.occurredAt)}</th>
                  <td>
                    {ledgerAccountLabel(e.account)}
                    {e.organizationName ? ` (${e.organizationName})` : ''}
                  </td>
                  <td>{entryTypeLabel(e.entryType)}</td>
                  <td>{e.debitPaise === null ? '' : formatMoney(e.debitPaise)}</td>
                  <td>{e.creditPaise === null ? '' : formatMoney(e.creditPaise)}</td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
        <p>
          <Link href={`/finance/ledger?bookingId=${bookingId}`}>
            Open the ledger for this booking
          </Link>
        </p>
      </section>

      <section aria-labelledby="pay-activity">
        <h3 id="pay-activity">Activity</h3>
        <Timeline label="Payment activity" items={activity(bill)} />
      </section>

      {dialog === 'capture' ? (
        <CaptureDialog
          bill={bill}
          onClose={() => setDialog(null)}
          onDone={(m) => done(m)}
          bookingId={bookingId}
        />
      ) : null}
      {dialog === 'retry' ? (
        <FormDialog
          open
          title="Send a retry link"
          submitLabel="Send retry link"
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            const sent = unwrap(
              await api.POST('/api/v1/finance/bookings/{bookingId}/payments/retry-link', {
                params: { path: { bookingId } },
              }),
            );
            done(`Retry link queued through ${adapterModeLabel(sent.adapterMode)}.`);
          }}
        >
          <p>
            The person who booked gets a message that the payment failed, with a way to try again.
            The wording is a draft until the client approves it.
          </p>
        </FormDialog>
      ) : null}
      {dialog === 'refund' ? (
        <RefundDialog
          payments={refundable}
          onClose={() => setDialog(null)}
          onDone={(m) => done(m)}
        />
      ) : null}
      {dialog === 'cancel' ? (
        <ReasonDialog
          open
          title="Charge a cancellation"
          confirmLabel="Charge cancellation"
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            unwrap(
              await api.POST('/api/v1/finance/bookings/{bookingId}/cancellation-charge', {
                params: { path: { bookingId } },
                body: { reason },
              }),
            );
            done('Cancellation charge applied and invoiced.');
          }}
        >
          <p>
            The charge comes from the signed-off cancellation rule. It is all platform revenue (no
            ambulance was assigned) and it is invoiced straight away.
          </p>
        </ReasonDialog>
      ) : null}
    </>
  );
}

function CaptureDialog({
  bill,
  bookingId,
  onClose,
  onDone,
}: {
  bill: Bill;
  bookingId: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  // One key for this dialog: pressing the button again after an error repeats the SAME request.
  const [key] = useState(newIdempotencyKey);
  const [reason, setReason] = useState('');
  const authorised = bill.payments.find((p) => p.status === 'AUTHORISED');
  return (
    <FormDialog
      open
      title="Capture payment"
      submitLabel="Capture payment"
      onClose={onClose}
      onSubmit={async () => {
        const result = unwrap(
          await api.POST('/api/v1/finance/bookings/{bookingId}/payments/capture', {
            params: { path: { bookingId }, header: { 'Idempotency-Key': key } },
            body: reason.trim() ? { reason: reason.trim() } : {},
          }),
        );
        onDone(
          `Payment of ${formatMoney(result.amountPaise)} captured. Invoice ${result.invoiceNumber} issued (${gatewayModeLabel(result.gatewayMode)}).`,
        );
      }}
    >
      <p>
        {authorised ? `${formatMoney(authorised.amountPaise)} is authorised. ` : ''}
        Capturing takes the money, issues the invoice if there is none yet and posts the ledger
        entries, all together. It cannot be repeated by accident.
      </p>
      <TextField
        label="Note (optional)"
        hint="Saved in the audit log with your name."
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}

function RefundDialog({
  payments,
  onClose,
  onDone,
}: {
  payments: Bill['payments'];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  const [key] = useState(newIdempotencyKey);
  const [paymentId, setPaymentId] = useState(payments[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const chosen = payments.find((p) => p.id === paymentId);
  const paise = rupeesToPaise(amount);
  return (
    <ReasonDialog
      open
      title="Refund a payment"
      confirmLabel="Refund"
      danger
      onClose={onClose}
      onConfirm={async (reason) => {
        if (paise === null || paise <= 0) throw new Error('invalid amount');
        const refund = unwrap(
          await api.POST('/api/v1/finance/payments/{paymentId}/refunds', {
            params: { path: { paymentId }, header: { 'Idempotency-Key': key } },
            body: { amountPaise: paise, reason },
          }),
        );
        onDone(
          `Refunded ${formatMoney(refund.amountPaise)}. Credit note ${refund.creditNoteNumber} issued (${gatewayModeLabel(refund.gatewayMode)}).`,
        );
      }}
    >
      {payments.length > 1 ? (
        <div className="field">
          <label htmlFor="refund-payment">Payment</label>
          <select
            id="refund-payment"
            value={paymentId}
            onChange={(e) => setPaymentId(e.target.value)}
          >
            {payments.map((p) => (
              <option key={p.id} value={p.id}>
                {formatDateTime(p.createdAt)} · {formatMoney(p.amountPaise)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <TextField
        label="Refund amount (₹)"
        inputMode="decimal"
        hint={
          chosen
            ? `Up to ${formatMoney(chosen.amountPaise - chosen.refundedPaise)} can still be refunded.`
            : undefined
        }
        error={amount && paise === null ? 'Enter an amount such as 150 or 150.50' : undefined}
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        required
      />
    </ReasonDialog>
  );
}

/** The booking's money events in time order, built from the records the API returned. */
function activity(bill: Bill): TimelineItem[] {
  const items: { at: string; id: string; title: string; detail?: string }[] = [];
  if (bill.invoice) {
    items.push({
      at: bill.invoice.issuedAt,
      id: `inv-${bill.invoice.id}`,
      title: `Invoice ${bill.invoice.number} issued`,
      detail: formatMoney(bill.invoice.totalPaise),
    });
  }
  for (const p of bill.payments) {
    items.push({
      at: p.createdAt,
      id: `p-${p.id}`,
      title:
        p.status === 'FAILED'
          ? 'Payment failed'
          : p.status === 'AUTHORISED'
            ? 'Payment authorised'
            : 'Payment recorded',
      detail: `${methodLabel(p.method)} · ${formatMoney(p.amountPaise)}${p.failureReason ? ` · ${p.failureReason}` : ''}`,
    });
    if (p.capturedAt) {
      items.push({
        at: p.capturedAt,
        id: `c-${p.id}`,
        title: 'Payment captured',
        detail: formatMoney(p.amountPaise),
      });
    }
    if (p.retryLinkSentAt) {
      items.push({ at: p.retryLinkSentAt, id: `r-${p.id}`, title: 'Retry link sent' });
    }
  }
  for (const r of bill.refunds) {
    items.push({
      at: r.createdAt,
      id: `rf-${r.id}`,
      title: `Refund of ${formatMoney(r.amountPaise)}`,
      detail: r.reason,
    });
  }
  return items
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((i) => ({
      id: i.id,
      title: i.title,
      detail: i.detail,
      dateTime: i.at,
      time: formatDateTime(i.at),
    }));
}
