'use client';

import { Button, DataTable, Notice, StatGrid, StatTile } from '@bellnova/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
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
import { entryTypeLabel, formatMoney, ledgerAccountLabel, signedRupeesToPaise } from './labels';

type Pending = components['schemas']['PendingAdjustmentResponse'];
const ACCOUNTS = [
  'CUSTOMER_RECEIVABLE',
  'CASH_AND_BANK',
  'PLATFORM_REVENUE',
  'PARTNER_PAYABLE',
  'TAX_PAYABLE',
] as const;
type Account = (typeof ACCOUNTS)[number];

type LineDraft = { account: Account; amount: string; organizationId: string };
const blankLine = (account: Account): LineDraft => ({ account, amount: '', organizationId: '' });

/** F-06: the append-only ledger. A mistake is corrected with a new, reasoned, second-approved entry. */
export function LedgerScreen() {
  const { api, can } = useSession();
  const params = useSearchParams();
  const bookingId = params.get('bookingId') ?? '';
  const [account, setAccount] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [deciding, setDeciding] = useState<{
    item: Pending;
    decision: 'approve' | 'reject';
  } | null>(null);

  const fetchLedger = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/ledger', {
          params: {
            query: {
              page,
              pageSize: 25,
              ...(bookingId ? { bookingId } : {}),
              ...(organizationId ? { organizationId } : {}),
              ...(account ? { account: account as Account } : {}),
            },
          },
        }),
      ),
    [api, page, bookingId, organizationId, account],
  );
  const { data, error, reload } = useResource(fetchLedger);
  // Partners for the filter and for partner-payable adjustment lines come from the agreements list.
  const partners = useResource(
    useCallback(async () => unwrap(await api.GET('/api/v1/finance/settings')).agreements, [api]),
  );
  const partnerList = partners.data ?? [];
  const canManage = can('platform.finance.manage');
  const canApprove = can('platform.finance.approve');

  return (
    <>
      <p>
        Append-only. Nothing here is edited or deleted: a correction is a new entry with a reason,
        approved by a second person.
      </p>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      {canManage ? (
        <p>
          <Button variant="secondary" onClick={() => setAdjusting(true)}>
            Manual adjustment
          </Button>
        </p>
      ) : null}

      <div className="field">
        <label htmlFor="ledger-account">Account</label>
        <select
          id="ledger-account"
          value={account}
          onChange={(e) => {
            setPage(1);
            setAccount(e.target.value);
          }}
        >
          <option value="">All accounts</option>
          {ACCOUNTS.map((a) => (
            <option key={a} value={a}>
              {ledgerAccountLabel(a)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="ledger-partner">Partner</label>
        <select
          id="ledger-partner"
          value={organizationId}
          onChange={(e) => {
            setPage(1);
            setOrganizationId(e.target.value);
          }}
        >
          <option value="">All partners</option>
          {partnerList.map((p) => (
            <option key={p.organizationId} value={p.organizationId}>
              {p.organizationName}
            </option>
          ))}
        </select>
      </div>
      {bookingId ? (
        <p>
          Showing one booking. <Link href="/finance/ledger">Show every booking</Link>
        </p>
      ) : null}
      <ErrorNotice error={error} />

      {data ? (
        <>
          <StatGrid>
            {data.balances.map((b) => (
              <StatTile
                key={b.account}
                label={ledgerAccountLabel(b.account)}
                value={formatMoney(b.balancePaise)}
                hint={b.side === 'DEBIT' ? 'Debit side' : 'Credit side'}
              />
            ))}
          </StatGrid>
          {data.balanced ? (
            <Notice kind="success" role="status">
              Debits equal credits for these entries.
            </Notice>
          ) : (
            <Notice kind="error" role="alert">
              Debits and credits differ for these entries. Tell the engineering team.
            </Notice>
          )}

          {data.pendingAdjustments.length > 0 ? (
            <section aria-labelledby="ledger-pending">
              <h2 id="ledger-pending">Adjustments waiting for a second person</h2>
              <DataTable caption="Pending ledger adjustments">
                <thead>
                  <tr>
                    <th scope="col">Booking</th>
                    <th scope="col">Lines</th>
                    <th scope="col">Reason</th>
                    <th scope="col">Proposed</th>
                    <th scope="col">Decide</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pendingAdjustments.map((p) => (
                    <tr key={p.id}>
                      <th scope="row">{p.bookingReference ?? 'No booking'}</th>
                      <td>
                        {p.lines
                          .map(
                            (l) => `${ledgerAccountLabel(l.account)} ${formatMoney(l.amountPaise)}`,
                          )
                          .join('; ')}
                      </td>
                      <td>{p.reason}</td>
                      <td>{formatDateTime(p.createdAt)}</td>
                      <td>
                        {canApprove ? (
                          <>
                            <Button
                              className="btn-sm"
                              onClick={() => setDeciding({ item: p, decision: 'approve' })}
                            >
                              Approve
                            </Button>{' '}
                            <Button
                              variant="secondary"
                              className="btn-sm"
                              onClick={() => setDeciding({ item: p, decision: 'reject' })}
                            >
                              Reject
                            </Button>
                          </>
                        ) : (
                          'Needs a person who can approve'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </section>
          ) : null}

          <section aria-labelledby="ledger-entries">
            <h2 id="ledger-entries">Entries</h2>
            <DataTable caption="Ledger entries, newest first">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Booking</th>
                  <th scope="col">Account</th>
                  <th scope="col">Type</th>
                  <th scope="col">Partner</th>
                  <th scope="col">Debit</th>
                  <th scope="col">Credit</th>
                </tr>
              </thead>
              <tbody>
                {data.items.length === 0 ? (
                  <EmptyRow colSpan={7} title="No entries match.">
                    Entries are posted automatically when payments, refunds and settlements happen,
                    so a new system has none. A correction is added as a new entry.
                  </EmptyRow>
                ) : (
                  data.items.map((e) => (
                    <tr key={e.id}>
                      <th scope="row">{formatDateTime(e.occurredAt)}</th>
                      <td>
                        {e.bookingId ? (
                          <Link href={`/finance/payments/${e.bookingId}`}>
                            {e.bookingReference ?? 'Booking'}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{ledgerAccountLabel(e.account)}</td>
                      <td>{entryTypeLabel(e.entryType)}</td>
                      <td>{e.organizationName ?? '—'}</td>
                      <td>{e.debitPaise === null ? '' : formatMoney(e.debitPaise)}</td>
                      <td>{e.creditPaise === null ? '' : formatMoney(e.creditPaise)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </DataTable>
            <Pager
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              noun="entries"
              onPage={setPage}
            />
          </section>
        </>
      ) : error ? null : (
        <p role="status">Loading the ledger…</p>
      )}

      {adjusting ? (
        <AdjustmentDialog
          bookingId={bookingId}
          partners={partnerList.map((p) => ({ id: p.organizationId, name: p.organizationName }))}
          onClose={() => setAdjusting(false)}
          onDone={(message) => {
            setNotice(message);
            reload();
          }}
        />
      ) : null}
      {deciding ? (
        <ReasonDialog
          open
          title={
            deciding.decision === 'approve' ? 'Approve this adjustment' : 'Reject this adjustment'
          }
          confirmLabel={deciding.decision === 'approve' ? 'Approve and post' : 'Reject'}
          danger={deciding.decision === 'reject'}
          onClose={() => setDeciding(null)}
          onConfirm={async (reason) => {
            const path =
              deciding.decision === 'approve'
                ? '/api/v1/finance/ledger/adjustments/{id}/approve'
                : '/api/v1/finance/ledger/adjustments/{id}/reject';
            unwrap(
              await api.POST(path, {
                params: { path: { id: deciding.item.id } },
                body: { reason },
              }),
            );
            setNotice(
              deciding.decision === 'approve'
                ? 'Adjustment approved. New entries were added to the ledger.'
                : 'Adjustment rejected. Nothing was posted.',
            );
            reload();
          }}
        >
          <p>
            “{deciding.item.reason}”:{' '}
            {deciding.item.lines
              .map((l) => `${ledgerAccountLabel(l.account)} ${formatMoney(l.amountPaise)}`)
              .join('; ')}
          </p>
        </ReasonDialog>
      ) : null}
    </>
  );
}

function AdjustmentDialog({
  bookingId,
  partners,
  onClose,
  onDone,
}: {
  bookingId: string;
  partners: { id: string; name: string }[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  const [lines, setLines] = useState<LineDraft[]>([
    blankLine('CUSTOMER_RECEIVABLE'),
    blankLine('PLATFORM_REVENUE'),
  ]);
  const parsed = lines.map((l) => signedRupeesToPaise(l.amount));

  function change(index: number, patch: Partial<LineDraft>) {
    setLines((current) => current.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  return (
    <ReasonDialog
      open
      title="Manual ledger adjustment"
      confirmLabel="Propose adjustment"
      onClose={onClose}
      onConfirm={async (reason) => {
        if (parsed.some((p) => p === null)) throw new Error('invalid amount');
        const result = unwrap(
          await api.POST('/api/v1/finance/ledger/adjustments', {
            body: {
              ...(bookingId ? { bookingId } : {}),
              reason,
              lines: lines.map((l, i) => ({
                account: l.account,
                amountPaise: parsed[i] as number,
                ...(l.organizationId ? { organizationId: l.organizationId } : {}),
              })),
            },
          }),
        );
        onDone(
          result.outcome === 'PENDING'
            ? 'Adjustment proposed. A second person must approve it before anything is posted.'
            : 'Adjustment posted.',
        );
      }}
    >
      <p>
        Each line is a signed amount in rupees (use a minus sign to lower an account). The lines
        must balance; the system checks that when you propose.
        {bookingId ? ' It is about the booking you are looking at.' : ''}
      </p>
      {lines.map((line, index) => (
        <fieldset key={index}>
          <legend>Line {index + 1}</legend>
          <div className="field">
            <label htmlFor={`adj-account-${index}`}>Account</label>
            <select
              id={`adj-account-${index}`}
              value={line.account}
              onChange={(e) => change(index, { account: e.target.value as Account })}
            >
              {ACCOUNTS.map((a) => (
                <option key={a} value={a}>
                  {ledgerAccountLabel(a)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`adj-amount-${index}`}>Amount (₹)</label>
            <input
              id={`adj-amount-${index}`}
              inputMode="decimal"
              value={line.amount}
              onChange={(e) => change(index, { amount: e.target.value })}
              aria-invalid={line.amount !== '' && parsed[index] === null ? true : undefined}
            />
          </div>
          {line.account === 'PARTNER_PAYABLE' ? (
            <div className="field">
              <label htmlFor={`adj-partner-${index}`}>Partner</label>
              <select
                id={`adj-partner-${index}`}
                value={line.organizationId}
                onChange={(e) => change(index, { organizationId: e.target.value })}
              >
                <option value="">Choose a partner</option>
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </fieldset>
      ))}
      {lines.length < 6 ? (
        <p>
          <Button
            variant="secondary"
            className="btn-sm"
            onClick={() => setLines((l) => [...l, blankLine('CASH_AND_BANK')])}
          >
            Add a line
          </Button>
        </p>
      ) : null}
    </ReasonDialog>
  );
}
