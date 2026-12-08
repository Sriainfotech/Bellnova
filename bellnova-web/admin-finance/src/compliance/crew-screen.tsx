'use client';

import { DataTable, FilterChips, StatusBadge, TextField } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import { STAGE_LABEL, stageTone } from './labels';
import { Pager } from './parts';
import { useDebounced } from './use-debounced';

type Status = 'DRAFT' | 'PENDING' | 'APPROVED' | 'SUSPENDED' | 'EXPIRED' | 'REJECTED';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'PENDING', label: 'Pending review' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'DRAFT', label: 'Action needed' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'EXPIRED', label: 'Expired' },
] as const;

/** A-05: drivers and attendants across partners, with how their credentials stand. */
export function CrewScreen() {
  const { api } = useSession();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim());

  const fetchPage = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/compliance/crew', {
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
        label="Show crew that are"
        options={FILTERS}
        value={status}
        onChange={(value) => {
          setPage(1);
          setStatus(value);
        }}
      />
      <TextField
        label="Search crew"
        hint="Name or organisation name"
        value={search}
        onChange={(e) => {
          setPage(1);
          setSearch(e.target.value);
        }}
      />
      <ErrorNotice error={error} />
      {data ? (
        <>
          <DataTable caption="Drivers and crew">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Mobile</th>
                <th scope="col">Organisation</th>
                <th scope="col">Review status</th>
                <th scope="col">Verified</th>
                <th scope="col">Waiting</th>
                <th scope="col">Rejected</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <EmptyRow colSpan={7} title="No crew members match.">
                  Crew appear when a partner adds its drivers and attendants and uploads their
                  documents (Fleet Portal, not built yet; for now through the API). Clear the search
                  and filters to be sure nothing is hidden.
                </EmptyRow>
              ) : (
                data.items.map((c) => (
                  <tr key={c.membershipId}>
                    <th scope="row">
                      <Link href={`/admin/crew/${c.membershipId}`}>
                        {c.displayName ?? 'Not named yet'}
                      </Link>
                    </th>
                    <td>{c.phone}</td>
                    <td>{c.organizationName}</td>
                    <td>
                      <StatusBadge tone={stageTone(c.complianceStatus)}>
                        {STAGE_LABEL[c.complianceStatus] ?? c.complianceStatus}
                      </StatusBadge>
                    </td>
                    <td>{c.credentialsVerified}</td>
                    <td>{c.credentialsPending}</td>
                    <td>{c.credentialsRejected}</td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            noun="crew members"
            onPage={setPage}
          />
        </>
      ) : error ? null : (
        <p role="status">Loading crew…</p>
      )}
    </>
  );
}
