'use client';

import { Button, DataTable, FilterChips, StatusBadge, TextField } from '@bellnova/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { Pager } from '@/compliance/parts';
import { useDebounced } from '@/compliance/use-debounced';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { FormDialog } from '@/ui/form-dialog';
import { useResource } from '@/ui/use-resource';
import { ORG_STATUS_LABEL, orgStatusTone } from './labels';

type Status = 'ACTIVE' | 'SUSPENDED' | 'SETUP_PENDING';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'SETUP_PENDING', label: 'Being set up' },
  { value: 'SUSPENDED', label: 'Suspended' },
] as const;

/** A-03: hospitals that book transfers through the Hospital Portal. */
export function HospitalsScreen() {
  const { api, can } = useSession();
  const router = useRouter();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const q = useDebounced(search.trim());

  const fetchPage = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/admin/hospitals', {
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
      <p>
        Hospital bookings land in the same Command Centre queue, tagged with the hospital channel.
        Hospitals don’t allocate vehicles.
      </p>
      {can('platform.organizations.manage') ? (
        <p>
          <Button onClick={() => setAdding(true)}>Add hospital</Button>
        </p>
      ) : null}
      <FilterChips
        label="Show hospitals that are"
        options={FILTERS}
        value={status}
        onChange={(value) => {
          setPage(1);
          setStatus(value);
        }}
      />
      <TextField
        label="Search hospitals"
        hint="Part of the hospital name"
        value={search}
        onChange={(e) => {
          setPage(1);
          setSearch(e.target.value);
        }}
      />
      <ErrorNotice error={error} />
      {data ? (
        <>
          <DataTable caption="Hospitals">
            <thead>
              <tr>
                <th scope="col">Hospital</th>
                <th scope="col">Departments</th>
                <th scope="col">Portal admins</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <EmptyRow colSpan={4} title="No hospitals match.">
                  Create one with “Add hospital” above. Clear the search and filters to be sure
                  nothing is hidden.
                </EmptyRow>
              ) : (
                data.items.map((h) => (
                  <tr key={h.id}>
                    <th scope="row">
                      <Link href={`/admin/hospitals/${h.id}`}>{h.name}</Link>
                    </th>
                    <td>{h.departments.length}</td>
                    <td>{h.admins.length}</td>
                    <td>
                      <StatusBadge tone={orgStatusTone(h.status)}>
                        {ORG_STATUS_LABEL[h.status] ?? h.status}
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
            noun="hospitals"
            onPage={setPage}
          />
        </>
      ) : error ? null : (
        <p role="status">Loading hospitals…</p>
      )}

      {adding ? (
        <FormDialog
          open
          title="Add a hospital"
          submitLabel="Add hospital"
          canSubmit={name.trim().length >= 2 && reason.trim().length >= 3}
          onClose={() => {
            setAdding(false);
            setName('');
            setReason('');
          }}
          onSubmit={async () => {
            const created = unwrap(
              await api.POST('/api/v1/organizations', {
                body: {
                  name: name.trim(),
                  type: 'HOSPITAL',
                  status: 'SETUP_PENDING',
                  reason: reason.trim(),
                },
              }),
            );
            setName('');
            setReason('');
            router.push(`/admin/hospitals/${created.id}`);
          }}
        >
          <p>
            The hospital starts as <strong>being set up</strong>. Add its departments and a hospital
            admin, then activate it so it can sign in.
          </p>
          <TextField
            label="Hospital name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <TextField
            label="Reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            hint="Kept in the audit log"
            required
          />
        </FormDialog>
      ) : null}
    </>
  );
}
