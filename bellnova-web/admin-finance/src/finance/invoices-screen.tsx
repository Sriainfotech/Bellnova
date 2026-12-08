'use client';

import {
  Button,
  DataTable,
  Dialog,
  FilterChips,
  Notice,
  StatusBadge,
  TextField,
} from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDate, formatDateTime } from '@/compliance/labels';
import { Pager } from '@/compliance/parts';
import { useDebounced } from '@/compliance/use-debounced';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { FormDialog } from '@/ui/form-dialog';
import { Tabs } from '@/ui/tabs';
import { useResource } from '@/ui/use-resource';
import {
  adapterModeLabel,
  channelLabel,
  formatMoney,
  HOSPITAL_INVOICE_STATUS_LABEL,
  hospitalInvoiceTone,
  paymentStatusLabel,
  rupeesToPaise,
} from './labels';
import { DocNumber } from './parts';

type TabId = 'customer' | 'hospital' | 'credit';
type HospitalInvoice = components['schemas']['HospitalInvoiceResponse'];

const TABS = [
  { id: 'customer', label: 'Customer invoices' },
  { id: 'hospital', label: 'Hospital invoices' },
  { id: 'credit', label: 'Credit notes' },
] as const;

/** F-05: customer invoices, institutional (hospital) invoices and credit notes. */
export function InvoicesScreen() {
  const [tab, setTab] = useState<TabId>('customer');
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <>
      <p>
        Invoices are numbered by the system in their own series for each financial year. Each
        hospital invoice and credit note points at booking records; it does not copy them.
      </p>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <Tabs label="Invoice documents" tabs={TABS} value={tab} onChange={setTab} idPrefix="inv">
        {tab === 'customer' ? <CustomerInvoices onNotice={setNotice} /> : null}
        {tab === 'hospital' ? <HospitalInvoices onNotice={setNotice} /> : null}
        {tab === 'credit' ? <CreditNotes /> : null}
      </Tabs>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

function CustomerInvoices({ onNotice }: { onNotice: (message: string | null) => void }) {
  const { api, can } = useSession();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState<{ number: string; html: string } | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const q = useDebounced(search.trim());

  const fetchPage = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/invoices', {
          params: { query: { page, pageSize: 25, ...(q ? { q } : {}) } },
        }),
      ),
    [api, page, q],
  );
  const { data, error } = useResource(fetchPage);

  async function open(id: string, number: string) {
    setActionError(null);
    try {
      const result = await api.GET('/api/v1/finance/invoices/{invoiceId}/document', {
        params: { path: { invoiceId: id } },
        parseAs: 'text',
      });
      setPreview({ number, html: unwrap(result) as unknown as string });
    } catch (e) {
      setActionError(e);
    }
  }

  async function resend(id: string, number: string) {
    setActionError(null);
    onNotice(null);
    try {
      const sent = unwrap(
        await api.POST('/api/v1/finance/invoices/{invoiceId}/resend', {
          params: { path: { invoiceId: id } },
        }),
      );
      onNotice(
        sent.queued > 0
          ? `Invoice ${number} queued for the person who booked. Email goes through ${adapterModeLabel(sent.emailAdapterMode)}.`
          : `Invoice ${number} has nobody to send it to.`,
      );
    } catch (e) {
      setActionError(e);
    }
  }

  return (
    <>
      <TextField
        label="Search invoices"
        hint="Invoice number or booking reference"
        value={search}
        onChange={(e) => {
          setPage(1);
          setSearch(e.target.value);
        }}
      />
      <ErrorNotice error={error ?? actionError} />
      {data ? (
        <>
          <DataTable caption="Customer invoices">
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Booking</th>
                <th scope="col">Billed to</th>
                <th scope="col">Issued</th>
                <th scope="col">Total</th>
                <th scope="col">Payment</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <tr>
                  <td colSpan={7}>Invoices appear when a trip is billed.</td>
                </tr>
              ) : (
                data.items.map((i) => (
                  <tr key={i.id}>
                    <th scope="row">
                      <DocNumber>{i.number}</DocNumber>
                    </th>
                    <td>
                      <Link href={`/finance/payments/${i.bookingId}`}>{i.bookingReference}</Link>
                    </td>
                    <td>
                      {i.payerType === 'HOSPITAL'
                        ? (i.hospitalName ?? channelLabel(i.payerType))
                        : channelLabel(i.payerType)}
                    </td>
                    <td>{formatDate(i.issuedAt)}</td>
                    <td>{formatMoney(i.totalPaise)}</td>
                    <td>{paymentStatusLabel(i.paymentStatus)}</td>
                    <td>
                      <Button
                        variant="secondary"
                        className="btn-sm"
                        onClick={() => void open(i.id, i.number)}
                      >
                        Preview
                      </Button>{' '}
                      {can('platform.finance.manage') ? (
                        <Button
                          variant="secondary"
                          className="btn-sm"
                          onClick={() => void resend(i.id, i.number)}
                        >
                          Resend
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            noun="invoices"
            onPage={setPage}
          />
        </>
      ) : error ? null : (
        <p role="status">Loading invoices…</p>
      )}
      <Dialog
        open={preview !== null}
        title={preview ? `Invoice ${preview.number}` : 'Invoice'}
        onClose={() => setPreview(null)}
      >
        {preview ? (
          <>
            {/* The document is HTML from our own backend, shown in a sandbox with no scripts. */}
            <iframe
              title={`Invoice ${preview.number}`}
              sandbox=""
              srcDoc={preview.html}
              style={{ width: '100%', height: '60vh', border: '1px solid var(--border, #ccc)' }}
            />
            <div className="dialog-actions">
              <Button variant="secondary" onClick={() => setPreview(null)}>
                Close
              </Button>
            </div>
          </>
        ) : null}
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

const HOSPITAL_FILTERS = [
  { value: '', label: 'All' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'ISSUED', label: 'Issued' },
  { value: 'PAID', label: 'Paid' },
] as const;

type HospitalDialog =
  | { kind: 'draft' }
  | { kind: 'issue'; invoice: HospitalInvoice }
  | { kind: 'pay'; invoice: HospitalInvoice }
  | null;

function HospitalInvoices({ onNotice }: { onNotice: (message: string | null) => void }) {
  const { api, can } = useSession();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<HospitalDialog>(null);

  const fetchPage = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/hospital-invoices', {
          params: {
            query: {
              page,
              pageSize: 25,
              ...(status ? { status: status as 'DRAFT' | 'ISSUED' | 'PAID' } : {}),
            },
          },
        }),
      ),
    [api, page, status],
  );
  const { data, error, reload } = useResource(fetchPage);
  const canManage = can('platform.finance.manage');
  const finished = (message: string) => {
    onNotice(message);
    reload();
  };

  return (
    <>
      {canManage ? (
        <p>
          <Button onClick={() => setDialog({ kind: 'draft' })}>Draft hospital invoice</Button>
        </p>
      ) : null}
      <FilterChips
        label="Show hospital invoices that are"
        options={HOSPITAL_FILTERS}
        value={status}
        onChange={(value) => {
          setPage(1);
          setStatus(value);
        }}
      />
      <ErrorNotice error={error} />
      {data ? (
        <>
          <DataTable caption="Hospital invoices">
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Hospital</th>
                <th scope="col">Period</th>
                <th scope="col">Trips</th>
                <th scope="col">Amount</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <EmptyRow colSpan={7} title="No hospital invoices yet.">
                  Hospital invoices cover trips a hospital took on credit. None exist until a
                  hospital has completed trips.
                </EmptyRow>
              ) : (
                data.items.map((h) => (
                  <tr key={h.id}>
                    <th scope="row">
                      {h.number ? <DocNumber>{h.number}</DocNumber> : 'Draft (no number yet)'}
                    </th>
                    <td>{h.hospitalName}</td>
                    <td>
                      {formatDate(h.periodStart)} to {formatDate(h.periodEnd)}
                    </td>
                    <td>{h.tripCount}</td>
                    <td>{formatMoney(h.totalPaise)}</td>
                    <td>
                      <StatusBadge tone={hospitalInvoiceTone(h.status)}>
                        {HOSPITAL_INVOICE_STATUS_LABEL[h.status] ?? h.status}
                      </StatusBadge>
                    </td>
                    <td>
                      {canManage && h.status === 'DRAFT' ? (
                        <Button
                          className="btn-sm"
                          onClick={() => setDialog({ kind: 'issue', invoice: h })}
                        >
                          Finalize and issue
                        </Button>
                      ) : null}
                      {canManage && h.status === 'ISSUED' ? (
                        <Button
                          className="btn-sm"
                          onClick={() => setDialog({ kind: 'pay', invoice: h })}
                        >
                          Record payment
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            noun="hospital invoices"
            onPage={setPage}
          />
        </>
      ) : error ? null : (
        <p role="status">Loading hospital invoices…</p>
      )}
      <p>
        <small>
          Hospital contract terms (rates, credit period, service credits) are not signed off yet, so
          invoices here only add up the trips already priced.
        </small>
      </p>

      {dialog?.kind === 'draft' ? (
        <DraftDialog onClose={() => setDialog(null)} onDone={finished} />
      ) : null}
      {dialog?.kind === 'issue' ? (
        <FormDialog
          open
          title="Finalize and issue"
          submitLabel="Issue invoice"
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            const issued = unwrap(
              await api.POST('/api/v1/finance/hospital-invoices/{id}/issue', {
                params: { path: { id: dialog.invoice.id } },
                body: {},
              }),
            );
            finished(`Hospital invoice ${issued.number} issued.`);
          }}
        >
          <p>
            Issue this invoice for {dialog.invoice.hospitalName}: {dialog.invoice.tripCount} trips,{' '}
            {formatMoney(dialog.invoice.totalPaise)}. It gets its number now and its trips can no
            longer be changed.
          </p>
        </FormDialog>
      ) : null}
      {dialog?.kind === 'pay' ? (
        <PayDialog invoice={dialog.invoice} onClose={() => setDialog(null)} onDone={finished} />
      ) : null}
    </>
  );
}

function DraftDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  const candidates = useResource(
    useCallback(
      async () => unwrap(await api.GET('/api/v1/finance/hospital-invoices/candidates')),
      [api],
    ),
  );
  const [hospitalId, setHospitalId] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const list = candidates.data ?? [];
  const chosen = list.find((c) => c.hospitalOrganizationId === hospitalId);

  function pick(id: string) {
    setHospitalId(id);
    const c = list.find((x) => x.hospitalOrganizationId === id);
    if (c) {
      setStart(c.firstInvoicedOn);
      setEnd(c.lastInvoicedOn);
    }
  }

  return (
    <FormDialog
      open
      title="Draft a hospital invoice"
      submitLabel="Create draft"
      canSubmit={Boolean(hospitalId && start && end)}
      onClose={onClose}
      onSubmit={async () => {
        const draft = unwrap(
          await api.POST('/api/v1/finance/hospital-invoices', {
            body: { hospitalOrganizationId: hospitalId, periodStart: start, periodEnd: end },
          }),
        );
        onDone(
          `Draft created for ${draft.hospitalName}: ${draft.tripCount} trips, ${formatMoney(draft.totalPaise)}.`,
        );
      }}
    >
      <ErrorNotice error={candidates.error} />
      {candidates.data && list.length === 0 ? (
        <p>No hospital has on-credit trips waiting to be invoiced.</p>
      ) : (
        <div className="field">
          <label htmlFor="hinv-hospital">Hospital</label>
          <select id="hinv-hospital" value={hospitalId} onChange={(e) => pick(e.target.value)}>
            <option value="">Choose a hospital</option>
            {list.map((c) => (
              <option key={c.hospitalOrganizationId} value={c.hospitalOrganizationId}>
                {c.hospitalName} ({c.tripCount} trips, {formatMoney(c.totalPaise)})
              </option>
            ))}
          </select>
        </div>
      )}
      {chosen ? (
        <>
          <TextField
            label="Period start"
            type="date"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            required
          />
          <TextField
            label="Period end"
            type="date"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            required
          />
        </>
      ) : null}
    </FormDialog>
  );
}

function PayDialog({
  invoice,
  onClose,
  onDone,
}: {
  invoice: HospitalInvoice;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState(String(invoice.totalPaise / 100));
  const [reason, setReason] = useState('');
  const paise = rupeesToPaise(amount);
  return (
    <FormDialog
      open
      title={`Record payment for ${invoice.number ?? 'this invoice'}`}
      submitLabel="Record payment"
      canSubmit={reference.trim().length >= 4 && paise !== null}
      onClose={onClose}
      onSubmit={async () => {
        if (paise === null) throw new Error('invalid amount');
        unwrap(
          await api.POST('/api/v1/finance/hospital-invoices/{id}/payments', {
            params: { path: { id: invoice.id } },
            body: {
              reference: reference.trim(),
              amountPaise: paise,
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            },
          }),
        );
        onDone(`Payment recorded. Every trip on ${invoice.number ?? 'the invoice'} is now paid.`);
      }}
    >
      <p>One bank payment settles every trip on the invoice. The amount must match the total.</p>
      <TextField
        label="Bank reference"
        hint="For example the UTR of the transfer"
        value={reference}
        onChange={(e) => setReference(e.target.value)}
        required
      />
      <TextField
        label="Amount received (₹)"
        inputMode="decimal"
        hint={`Invoice total ${formatMoney(invoice.totalPaise)}`}
        error={amount && paise === null ? 'Enter an amount such as 1500 or 1500.50' : undefined}
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        required
      />
      <TextField
        label="Note (optional)"
        hint="Saved in the audit log with your name."
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------------------------

function CreditNotes() {
  const { api } = useSession();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim());
  const fetchPage = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/credit-notes', {
          params: { query: { page, pageSize: 25, ...(q ? { q } : {}) } },
        }),
      ),
    [api, page, q],
  );
  const { data, error } = useResource(fetchPage);
  return (
    <>
      <TextField
        label="Search credit notes"
        hint="Credit note number or booking reference"
        value={search}
        onChange={(e) => {
          setPage(1);
          setSearch(e.target.value);
        }}
      />
      <ErrorNotice error={error} />
      {data ? (
        <>
          <DataTable caption="Credit notes">
            <thead>
              <tr>
                <th scope="col">Credit note</th>
                <th scope="col">Against invoice</th>
                <th scope="col">Booking</th>
                <th scope="col">Amount</th>
                <th scope="col">Reason</th>
                <th scope="col">Issued</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <tr>
                  <td colSpan={6}>Credit notes are created by refunds.</td>
                </tr>
              ) : (
                data.items.map((c) => (
                  <tr key={c.id}>
                    <th scope="row">
                      <DocNumber>{c.number}</DocNumber>
                    </th>
                    <td>
                      <DocNumber>{c.invoiceNumber}</DocNumber>
                    </td>
                    <td>
                      <Link href={`/finance/payments/${c.bookingId}`}>{c.bookingReference}</Link>
                    </td>
                    <td>{formatMoney(c.amountPaise)}</td>
                    <td>{c.reason}</td>
                    <td>{formatDateTime(c.issuedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            noun="credit notes"
            onPage={setPage}
          />
        </>
      ) : error ? null : (
        <p role="status">Loading credit notes…</p>
      )}
    </>
  );
}
