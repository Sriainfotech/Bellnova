'use client';

import { DataTable, FilterChips, StatusBadge, TextField } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { Pager } from '@/compliance/parts';
import { useDebounced } from '@/compliance/use-debounced';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import {
  channelLabel,
  formatMoney,
  methodLabel,
  PAYMENT_FILTERS,
  paymentStateLabel,
  paymentStateTone,
  serviceCategoryLabel,
} from './labels';
import { GatewayNotice } from './parts';

type Filter = (typeof PAYMENT_FILTERS)[number]['id'];

/** F-04: one row per booking. The payment points at the booking record; it never copies it. */
export function PaymentsScreen() {
  const { api } = useSession();
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim());

  const fetchPage = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/payments', {
          params: { query: { page, pageSize: 25, filter, ...(q ? { q } : {}) } },
        }),
      ),
    [api, page, filter, q],
  );
  const summary = useResource(
    useCallback(async () => unwrap(await api.GET('/api/v1/finance/summary')), [api]),
  );
  const { data, error } = useResource(fetchPage);

  return (
    <>
      <p>
        One row per booking. Open a row to capture an authorised payment, send a retry link, refund
        or charge a cancellation.
      </p>
      <GatewayNotice mode={summary.data?.gateway.mode} />
      <FilterChips
        label="Show payments that are"
        options={PAYMENT_FILTERS.map((f) => ({ value: f.id, label: f.label }))}
        value={filter}
        onChange={(value) => {
          setPage(1);
          setFilter(value as Filter);
        }}
      />
      <TextField
        label="Search payments"
        hint="Booking reference or partner name"
        value={search}
        onChange={(e) => {
          setPage(1);
          setSearch(e.target.value);
        }}
      />
      <ErrorNotice error={error} />
      {data ? (
        <>
          <DataTable caption="Payments by booking">
            <thead>
              <tr>
                <th scope="col">Booking</th>
                <th scope="col">Channel</th>
                <th scope="col">Partner</th>
                <th scope="col">Category</th>
                <th scope="col">Amount</th>
                <th scope="col">Method</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <EmptyRow colSpan={7} title="No payments match.">
                  A payment is created when a booking is paid. Bookings are made in the patient and
                  hospital apps, so this stays empty on a new system.
                </EmptyRow>
              ) : (
                data.items.map((p) => (
                  <tr key={p.bookingId}>
                    <th scope="row">
                      <Link href={`/finance/payments/${p.bookingId}`}>{p.reference}</Link>
                    </th>
                    <td>{channelLabel(p.channel)}</td>
                    <td>{p.partnerName ?? '—'}</td>
                    <td>{serviceCategoryLabel(p.serviceCategory)}</td>
                    <td>{p.amountPaise === null ? 'On capture' : formatMoney(p.amountPaise)}</td>
                    <td>{methodLabel(p.method)}</td>
                    <td>
                      <StatusBadge tone={paymentStateTone(p.state)}>
                        {paymentStateLabel(p.state)}
                      </StatusBadge>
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
            noun="bookings"
            onPage={setPage}
          />
        </>
      ) : error ? null : (
        <p role="status">Loading payments…</p>
      )}
    </>
  );
}
