'use client';

import { Button, DataTable, FilterChips, Notice, StatusBadge, TextField } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDateTime } from '@/compliance/labels';
import { Pager } from '@/compliance/parts';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { ReasonDialog } from '@/ui/reason-dialog';
import { useResource } from '@/ui/use-resource';
import { formatMoney, ledgerAccountLabel, signedRupeesToPaise } from './labels';
import { exceptionKindLabel, resolutionLabel } from './settlement-labels';

type Exception = components['schemas']['ReconExceptionResponse'];
type ImportResult = components['schemas']['ImportResultResponse'];
type Account = components['schemas']['AdjustmentLineDto']['account'];
type ResolveAction = components['schemas']['ResolveExceptionDto']['action'];

const STATUS_CHIPS = [
  { value: 'OPEN', label: 'Open' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: '', label: 'All' },
] as const;

/** The two lines an adjustment starts with; finance changes accounts and amounts as needed. */
const STARTING_LINES: { account: Account; amount: string }[] = [
  { account: 'CASH_AND_BANK', amount: '' },
  { account: 'PLATFORM_REVENUE', amount: '' },
];
const ADJUSTMENT_ACCOUNTS: Account[] = [
  'CUSTOMER_RECEIVABLE',
  'CASH_AND_BANK',
  'PLATFORM_REVENUE',
  'PARTNER_PAYABLE',
  'TAX_PAYABLE',
];

/**
 * F-08: reconciliation. Books against the gateway: import the gateway's settlement file once, see every row
 * that does not match a captured payment, and resolve each one with an action and a reason. Matching and
 * the rules for which action fits which exception live in the backend.
 */
export function ReconciliationScreen() {
  const { api, can } = useSession();
  const canManage = can('platform.finance.manage');
  const [status, setStatus] = useState('OPEN');
  const [page, setPage] = useState(1);
  const [importPage, setImportPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [resolving, setResolving] = useState<Exception | null>(null);

  const fetchSummary = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/reconciliation', {
          params: { query: { onlyExceptions: true } },
        }),
      ),
    [api],
  );
  const summary = useResource(fetchSummary);

  const fetchImports = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/reconciliation/imports', {
          params: { query: { page: importPage, pageSize: 5 } },
        }),
      ),
    [api, importPage],
  );
  const imports = useResource(fetchImports);

  const fetchExceptions = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/reconciliation/exceptions', {
          params: {
            query: {
              page,
              pageSize: 10,
              ...(status ? { status: status as 'OPEN' | 'RESOLVED' } : {}),
            },
          },
        }),
      ),
    [api, page, status],
  );
  const exceptions = useResource(fetchExceptions);

  function reloadAll() {
    summary.reload();
    imports.reload();
    exceptions.reload();
  }

  return (
    <>
      <p>
        Check the books against what the payment gateway says it settled. Nothing is changed by
        importing a file; each difference is listed and resolved by a person with a reason.
      </p>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}

      <section aria-labelledby="recon-books">
        <h2 id="recon-books">Invoices, payments and the ledger</h2>
        <ErrorNotice error={summary.error} />
        {summary.data ? (
          <>
            {summary.data.ledgerBalanced ? (
              <Notice kind="success" role="status">
                Debits equal credits across the whole ledger.
              </Notice>
            ) : (
              <Notice kind="error" role="alert">
                Debits and credits differ across the ledger. Tell the engineering team.
              </Notice>
            )}
            {summary.data.invoices.length === 0 ? (
              <p>Every invoice agrees with its payments and the ledger.</p>
            ) : (
              <DataTable caption="Invoices that disagree with the ledger">
                <thead>
                  <tr>
                    <th scope="col">Invoice</th>
                    <th scope="col">Total</th>
                    <th scope="col">Paid</th>
                    <th scope="col">Receivable in the ledger</th>
                    <th scope="col">What differs</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.data.invoices.map((i) => (
                    <tr key={i.invoiceNumber}>
                      <th scope="row">
                        <Link href={`/finance/payments/${i.bookingId}`}>{i.invoiceNumber}</Link>
                      </th>
                      <td>{formatMoney(i.totalPaise)}</td>
                      <td>{formatMoney(i.paidPaise)}</td>
                      <td>{formatMoney(i.receivablePaise)}</td>
                      <td>{i.issues.join('; ')}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            )}
          </>
        ) : summary.error ? null : (
          <p role="status">Checking the books…</p>
        )}
      </section>

      <section aria-labelledby="recon-import">
        <h2 id="recon-import">Gateway settlement file</h2>
        <p>
          No payment gateway has been chosen yet, so Bellnova reads one plain CSV format: a header{' '}
          <code>provider_reference,amount_paise,settled_on</code>, amounts in whole paise. The same
          file cannot be imported twice.
        </p>
        {canManage ? (
          <ImportForm
            onDone={(result) => {
              setNotice(
                `Imported ${result.import.fileName}: ${result.import.rowCount} rows, ${result.import.matchedCount} matched, ${result.import.exceptionCount} to resolve.`,
              );
              setStatus('OPEN');
              setPage(1);
              reloadAll();
            }}
          />
        ) : null}
        <ErrorNotice error={imports.error} />
        {imports.data ? (
          <>
            <DataTable caption="Imported gateway files, newest first">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Imported</th>
                  <th scope="col">Rows</th>
                  <th scope="col">Matched</th>
                  <th scope="col">Still open</th>
                </tr>
              </thead>
              <tbody>
                {imports.data.items.length === 0 ? (
                  <EmptyRow colSpan={5} title="No file has been imported yet.">
                    Import the payment gateway’s settlement file here. Anything that does not match
                    our payments becomes an exception to resolve.
                  </EmptyRow>
                ) : (
                  imports.data.items.map((i) => (
                    <tr key={i.id}>
                      <th scope="row">{i.fileName}</th>
                      <td>
                        {formatDateTime(i.importedAt)}
                        {i.importedBy ? ` by ${i.importedBy}` : ''}
                      </td>
                      <td>{i.rowCount}</td>
                      <td>{i.matchedCount}</td>
                      <td>{i.openExceptions}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </DataTable>
            <Pager
              page={imports.data.page}
              pageSize={imports.data.pageSize}
              total={imports.data.total}
              noun="files"
              onPage={setImportPage}
            />
          </>
        ) : imports.error ? null : (
          <p role="status">Loading the imported files…</p>
        )}
      </section>

      <section aria-labelledby="recon-exceptions">
        <h2 id="recon-exceptions">Exceptions</h2>
        <FilterChips
          label="Show exceptions"
          options={STATUS_CHIPS}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
        <ErrorNotice error={exceptions.error} />
        {exceptions.data ? (
          <>
            <p role="status">
              {exceptions.data.open === 0
                ? 'No open exceptions.'
                : `${exceptions.data.open} open exception${exceptions.data.open === 1 ? '' : 's'} across every file.`}
            </p>
            <DataTable caption="Gateway exceptions, open first">
              <thead>
                <tr>
                  <th scope="col">Gateway reference</th>
                  <th scope="col">What happened</th>
                  <th scope="col">Booking</th>
                  <th scope="col">Gateway says</th>
                  <th scope="col">Bellnova has</th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {exceptions.data.items.length === 0 ? (
                  <tr>
                    <td colSpan={7}>No exceptions match.</td>
                  </tr>
                ) : (
                  exceptions.data.items.map((e) => (
                    <tr key={e.id}>
                      <th scope="row">{e.providerReference}</th>
                      <td>
                        {exceptionKindLabel(e.kind)}
                        <br />
                        <small>{e.details}</small>
                      </td>
                      <td>
                        {e.bookingId ? (
                          <Link href={`/finance/payments/${e.bookingId}`}>
                            {e.bookingReference ?? 'Booking'}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{formatMoney(e.fileAmountPaise)}</td>
                      <td>{formatMoney(e.paymentAmountPaise)}</td>
                      <td>
                        {e.status === 'OPEN' ? (
                          <StatusBadge tone="warning">Open</StatusBadge>
                        ) : (
                          <>
                            <StatusBadge tone="success">Resolved</StatusBadge>
                            <br />
                            <small>
                              {resolutionLabel(e.resolutionAction)}
                              {e.resolutionReason ? `: ${e.resolutionReason}` : ''}
                            </small>
                          </>
                        )}
                      </td>
                      <td>
                        {e.status === 'OPEN' && canManage ? (
                          <Button
                            variant="secondary"
                            className="btn-sm"
                            aria-label={`Resolve ${e.providerReference}`}
                            onClick={() => setResolving(e)}
                          >
                            Resolve
                          </Button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </DataTable>
            <Pager
              page={exceptions.data.page}
              pageSize={exceptions.data.pageSize}
              total={exceptions.data.total}
              noun="exceptions"
              onPage={setPage}
            />
          </>
        ) : exceptions.error ? null : (
          <p role="status">Loading the exceptions…</p>
        )}
      </section>

      {resolving ? (
        <ResolveDialog
          exception={resolving}
          onClose={() => setResolving(null)}
          onDone={(message) => {
            setNotice(message);
            reloadAll();
          }}
        />
      ) : null}
    </>
  );
}

function ImportForm({ onDone }: { onDone: (result: ImportResult) => void }) {
  const { api } = useSession();
  const [file, setFile] = useState<File | null>(null);
  // Changing the key empties the file input itself, so the same file can be chosen again.
  const [inputKey, setInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const content = await file.text();
      const result = unwrap(
        await api.POST('/api/v1/finance/reconciliation/imports', {
          body: { fileName: file.name, content },
        }),
      );
      setFile(null);
      setInputKey((k) => k + 1);
      onDone(result);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="field">
        <label htmlFor="recon-file">Gateway settlement file (CSV)</label>
        <input
          key={inputKey}
          id="recon-file"
          type="file"
          accept=".csv,text/csv,text/plain"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setError(null);
          }}
        />
      </div>
      <ErrorNotice error={error} />
      <p>
        <Button onClick={() => void upload()} disabled={!file || busy}>
          {busy ? 'Importing…' : 'Import file'}
        </Button>
      </p>
    </div>
  );
}

function ResolveDialog({
  exception,
  onClose,
  onDone,
}: {
  exception: Exception;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  const [action, setAction] = useState(exception.allowedActions[0] ?? 'ACKNOWLEDGE');
  const [bookingReference, setBookingReference] = useState('');
  const [lines, setLines] = useState(STARTING_LINES);
  const parsed = lines.map((l) => signedRupeesToPaise(l.amount));

  return (
    <ReasonDialog
      open
      title={`Resolve ${exception.providerReference}`}
      confirmLabel="Resolve"
      onClose={onClose}
      onConfirm={async (reason) => {
        if (action === 'ADJUST_LEDGER' && parsed.some((p) => p === null)) {
          throw new Error('invalid amount');
        }
        const result = unwrap(
          await api.POST('/api/v1/finance/reconciliation/exceptions/{id}/resolve', {
            params: { path: { id: exception.id } },
            body: {
              action: action as ResolveAction,
              reason,
              ...(action === 'LINK_TO_BOOKING'
                ? { bookingReference: bookingReference.trim() }
                : {}),
              ...(action === 'ADJUST_LEDGER'
                ? {
                    lines: lines.map((l, i) => ({
                      account: l.account,
                      amountPaise: parsed[i] as number,
                    })),
                  }
                : {}),
            },
          }),
        );
        onDone(
          result.adjustmentOutcome === 'PENDING'
            ? 'Resolved. The ledger adjustment waits for a second person to approve it on the Ledger screen.'
            : result.adjustmentOutcome === 'POSTED'
              ? 'Resolved. The ledger adjustment was posted.'
              : 'Resolved.',
        );
      }}
    >
      <p>
        {exceptionKindLabel(exception.kind)}: the gateway settled{' '}
        {formatMoney(exception.fileAmountPaise)}
        {exception.paymentAmountPaise === null
          ? ' for a payment Bellnova has no record of.'
          : `; Bellnova has ${formatMoney(exception.paymentAmountPaise)}.`}{' '}
        {exception.details}
      </p>
      <div className="field">
        <label htmlFor="resolve-action">What will you do</label>
        <select id="resolve-action" value={action} onChange={(e) => setAction(e.target.value)}>
          {exception.allowedActions.map((a) => (
            <option key={a} value={a}>
              {resolutionLabel(a)}
            </option>
          ))}
        </select>
      </div>
      {action === 'LINK_TO_BOOKING' ? (
        <TextField
          label="Booking reference"
          hint="For example FDM00001."
          value={bookingReference}
          onChange={(e) => setBookingReference(e.target.value)}
        />
      ) : null}
      {action === 'ADJUST_LEDGER' ? (
        <>
          <p>
            An adjustment is new ledger entries, never an edit. The lines must balance (debit side
            equals credit side); a second finance person approves it before anything is posted.
          </p>
          {lines.map((line, index) => (
            <fieldset key={index}>
              <legend>Line {index + 1}</legend>
              <div className="field">
                <label htmlFor={`resolve-account-${index}`}>Account</label>
                <select
                  id={`resolve-account-${index}`}
                  value={line.account}
                  onChange={(e) =>
                    setLines((current) =>
                      current.map((l, i) =>
                        i === index ? { ...l, account: e.target.value as Account } : l,
                      ),
                    )
                  }
                >
                  {ADJUSTMENT_ACCOUNTS.map((a) => (
                    <option key={a} value={a}>
                      {ledgerAccountLabel(a)}
                    </option>
                  ))}
                </select>
              </div>
              <TextField
                label="Amount (₹)"
                inputMode="decimal"
                value={line.amount}
                onChange={(e) =>
                  setLines((current) =>
                    current.map((l, i) => (i === index ? { ...l, amount: e.target.value } : l)),
                  )
                }
                error={
                  line.amount !== '' && parsed[index] === null
                    ? 'Enter an amount such as -250 or 100.50'
                    : undefined
                }
              />
            </fieldset>
          ))}
        </>
      ) : null}
    </ReasonDialog>
  );
}
