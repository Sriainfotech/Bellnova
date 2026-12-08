'use client';

import { DataTable, FilterChips, StatusBadge, TextField } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import { categoryLabel, ELIGIBILITY_LABEL, eligibilityTone } from './labels';
import { Pager } from './parts';
import { useDebounced } from './use-debounced';

type Eligibility = 'ELIGIBLE' | 'PENDING_REVIEW' | 'INELIGIBLE' | 'BLOCKED';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'PENDING_REVIEW', label: 'Pending review' },
  { value: 'ELIGIBLE', label: 'Eligible' },
  { value: 'INELIGIBLE', label: 'Ineligible' },
  { value: 'BLOCKED', label: 'Blocked' },
] as const;

/**
 * A-04: vehicles across partners. "Eligible" means a vehicle may be offered bookings; whether it is
 * online right now is a different question that dispatch answers.
 */
export function VehiclesScreen() {
  const { api } = useSession();
  const [eligibility, setEligibility] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim());

  const fetchPage = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/compliance/vehicles', {
          params: {
            query: {
              page,
              pageSize: 25,
              ...(eligibility ? { eligibility: eligibility as Eligibility } : {}),
              ...(q ? { q } : {}),
            },
          },
        }),
      ),
    [api, page, eligibility, q],
  );
  const { data, error } = useResource(fetchPage);

  return (
    <>
      <FilterChips
        label="Show vehicles that are"
        options={FILTERS}
        value={eligibility}
        onChange={(value) => {
          setPage(1);
          setEligibility(value);
        }}
      />
      <TextField
        label="Search vehicles"
        hint="Registration number or organisation name"
        value={search}
        onChange={(e) => {
          setPage(1);
          setSearch(e.target.value);
        }}
      />
      <ErrorNotice error={error} />
      {data ? (
        <>
          <DataTable caption="Vehicles">
            <thead>
              <tr>
                <th scope="col">Registration</th>
                <th scope="col">Organisation</th>
                <th scope="col">Type</th>
                <th scope="col">Eligibility</th>
                <th scope="col">Documents verified</th>
                <th scope="col">Documents waiting</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <EmptyRow colSpan={6} title="No vehicles match.">
                  Vehicles appear when a partner registers them (Fleet Portal, not built yet; for
                  now through the API). Clear the search and filters to be sure nothing is hidden.
                </EmptyRow>
              ) : (
                data.items.map((v) => (
                  <tr key={v.vehicleId}>
                    <th scope="row">
                      <Link href={`/admin/vehicles/${v.vehicleId}`}>{v.registrationNumber}</Link>
                    </th>
                    <td>{v.organizationName}</td>
                    <td>{categoryLabel(v.serviceCategory)}</td>
                    <td>
                      <StatusBadge tone={eligibilityTone(v.eligibility)}>
                        {ELIGIBILITY_LABEL[v.eligibility] ?? v.eligibility}
                      </StatusBadge>
                    </td>
                    <td>
                      {v.documentsVerified} of {v.documentsRequired}
                    </td>
                    <td>{v.documentsPending}</td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            noun="vehicles"
            onPage={setPage}
          />
        </>
      ) : error ? null : (
        <p role="status">Loading vehicles…</p>
      )}
    </>
  );
}
