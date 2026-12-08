'use client';

import { DataTable, FilterChips, StatusBadge, TextField } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import { formatDate, STAGE_LABEL, stageTone } from './labels';
import { Pager } from './parts';
import { useDebounced } from './use-debounced';

type Status = 'DRAFT' | 'PENDING' | 'APPROVED' | 'SUSPENDED' | 'EXPIRED' | 'REJECTED';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'PENDING', label: 'Submitted or under review' },
  { value: 'DRAFT', label: 'Draft or corrections' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'EXPIRED', label: 'Expired' },
] as const;

const SOURCE_LABEL: Record<string, string> = {
  FLEET_PORTAL: 'Fleet Portal sign-up',
  ADMIN: 'Created by admin',
};

/** A-02: fleet-partner organisations and where each one stands. */
export function PartnersScreen() {
  const { api } = useSession();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim());

  const fetchPage = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/compliance/partners', {
          params: {
            query: {
              page,
              pageSize: 25,
              ...(status ? { status: status as Status } : {}),
              ...(q ? { q } : {}),
            },
          },
        }),
      ),
    [api, page, status, q],
  );
  const { data, error } = useResource(fetchPage);

  return (
    <>
      <FilterChips
        label="Show organisations that are"
        options={FILTERS}
        value={status}
        onChange={(value) => {
          setPage(1);
          setStatus(value);
        }}
      />
      <TextField
        label="Search organisations"
        hint="Part of the organisation name"
        value={search}
        onChange={(e) => {
          setPage(1);
          setSearch(e.target.value);
        }}
      />
      <ErrorNotice error={error} />
      {data ? (
        <>
          <DataTable caption="Partner organisations">
            <thead>
              <tr>
                <th scope="col">Organisation</th>
                <th scope="col">City</th>
                <th scope="col">Where it stands</th>
                <th scope="col">Source</th>
                <th scope="col">Vehicles</th>
                <th scope="col">Crew</th>
                <th scope="col">Documents waiting</th>
                <th scope="col">Submitted</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <EmptyRow colSpan={8} title="No organisations match.">
                  This page does not create partners. One appears when it signs up in the Fleet
                  Portal (not built yet) or when a Super Admin creates it through the API. Clear the
                  search and filters to be sure nothing is hidden.
                </EmptyRow>
              ) : (
                data.items.map((p) => (
                  <tr key={p.organizationId}>
                    <th scope="row">
                      <Link href={`/admin/partners/${p.organizationId}`}>{p.name}</Link>
                    </th>
                    <td>{p.operatingCity ?? '—'}</td>
                    <td>
                      <StatusBadge tone={stageTone(p.stage)}>
                        {STAGE_LABEL[p.stage] ?? p.stage}
                      </StatusBadge>
                    </td>
                    <td>{SOURCE_LABEL[p.onboardingSource] ?? p.onboardingSource}</td>
                    <td>{p.vehicleCount}</td>
                    <td>{p.crewCount}</td>
                    <td>{p.documentsPending}</td>
                    <td>{formatDate(p.submittedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            noun="organisations"
            onPage={setPage}
          />
        </>
      ) : error ? null : (
        <p role="status">Loading organisations…</p>
      )}
    </>
  );
}
