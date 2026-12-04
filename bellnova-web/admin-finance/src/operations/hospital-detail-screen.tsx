'use client';

import { Button, DataTable, Notice, StatusBadge, TextField } from '@bellnova/ui';
import { normalisePhoneInput, PHONE_HINT_PATTERN } from '@bellnova/web-session';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { Facts } from '@/compliance/parts';
import { formatDate } from '@/compliance/labels';
import { ErrorNotice } from '@/ui/error-notice';
import { FormDialog } from '@/ui/form-dialog';
import { ReasonDialog } from '@/ui/reason-dialog';
import { useResource } from '@/ui/use-resource';
import { ADMIN_STATUS_LABEL, ORG_STATUS_LABEL, orgStatusTone } from './labels';

type Dialogs = 'status' | 'department' | 'admin' | null;

/** A-03.2: one hospital, its departments and portal admins, and whether it can sign in. */
export function HospitalDetailScreen() {
  const { organizationId } = useParams<{ organizationId: string }>();
  const { api, can } = useSession();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [department, setDepartment] = useState('');
  const [phone, setPhone] = useState('');
  const [adminReason, setAdminReason] = useState('');

  const fetchHospital = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/admin/hospitals/{organizationId}', {
          params: { path: { organizationId } },
        }),
      ),
    [api, organizationId],
  );
  const { data, error, reload } = useResource(fetchHospital);

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? (
          <p>
            <Link href="/admin/hospitals">Back to hospitals</Link>
          </p>
        ) : (
          <p role="status">Loading the hospital…</p>
        )}
      </>
    );
  }

  const canManage = can('platform.organizations.manage');
  const canAddAdmin = can('platform.memberships.manage');
  const activeAdmins = data.admins.filter((a) => a.status === 'ACTIVE').length;
  const live = data.status === 'ACTIVE';

  return (
    <>
      <p>
        <Link href="/admin/hospitals">Back to hospitals</Link>
      </p>
      <h2>
        {data.name}{' '}
        <StatusBadge tone={orgStatusTone(data.status)}>
          {ORG_STATUS_LABEL[data.status] ?? data.status}
        </StatusBadge>
      </h2>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      {!live && activeAdmins === 0 ? (
        <Notice kind="info">
          This hospital needs an active hospital admin before it can be activated. Add one below.
        </Notice>
      ) : null}
      {data.status === 'SUSPENDED' ? (
        <Notice kind="warning">
          This hospital is suspended: its people cannot sign in or book until it is activated again.
        </Notice>
      ) : null}
      <Facts
        items={[
          { term: 'Added', description: formatDate(data.createdAt) },
          { term: 'Channel tag', description: 'hospital_portal' },
          { term: 'Data scope', description: 'Own organisation and departments only' },
        ]}
      />
      {canManage ? (
        <p>
          {live ? (
            <Button className="btn-danger" onClick={() => setDialog('status')}>
              Suspend hospital
            </Button>
          ) : (
            <Button onClick={() => setDialog('status')}>Activate hospital</Button>
          )}
        </p>
      ) : null}

      <section aria-labelledby="hospital-departments">
        <h2 id="hospital-departments">Departments</h2>
        {data.departments.length === 0 ? (
          <p>No departments yet.</p>
        ) : (
          <ul className="chips" aria-label="Departments">
            {data.departments.map((d) => (
              <li key={d.id} className="chip">
                {d.name}
              </li>
            ))}
          </ul>
        )}
        {canManage ? (
          <Button variant="secondary" onClick={() => setDialog('department')}>
            Add department
          </Button>
        ) : null}
      </section>

      <section aria-labelledby="hospital-admins">
        <h2 id="hospital-admins">Hospital Portal admins</h2>
        <DataTable caption="Portal admin accounts of this hospital">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Mobile number</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {data.admins.length === 0 ? (
              <tr>
                <td colSpan={3}>No hospital admins yet. Add one so the hospital can sign in.</td>
              </tr>
            ) : (
              data.admins.map((a) => (
                <tr key={a.membershipId}>
                  <th scope="row">{a.displayName ?? 'Not named yet'}</th>
                  <td>{a.phone}</td>
                  <td>
                    <StatusBadge tone={a.status === 'ACTIVE' ? 'success' : 'warning'}>
                      {ADMIN_STATUS_LABEL[a.status] ?? a.status}
                    </StatusBadge>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
        {canAddAdmin ? (
          <Button variant="secondary" onClick={() => setDialog('admin')}>
            Add hospital admin
          </Button>
        ) : null}
      </section>

      {dialog === 'status' ? (
        <ReasonDialog
          open
          title={live ? 'Suspend this hospital' : 'Activate this hospital'}
          confirmLabel={live ? 'Suspend hospital' : 'Activate hospital'}
          danger={live}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            unwrap(
              await api.POST('/api/v1/organizations/{organizationId}/status', {
                params: { path: { organizationId } },
                body: { status: live ? 'SUSPENDED' : 'ACTIVE', reason },
              }),
            );
            setNotice(live ? 'Hospital suspended.' : 'Hospital activated.');
            reload();
          }}
        >
          <p>
            {live
              ? 'Its people are signed out of the portal and cannot book until it is activated again.'
              : 'Its hospital admins can sign in to the Hospital Portal and book transfers.'}
          </p>
        </ReasonDialog>
      ) : null}

      {dialog === 'department' ? (
        <FormDialog
          open
          title="Add a department"
          submitLabel="Add department"
          canSubmit={department.trim().length > 0}
          onClose={() => {
            setDialog(null);
            setDepartment('');
          }}
          onSubmit={async () => {
            unwrap(
              await api.POST('/api/v1/organizations/{organizationId}/departments', {
                params: { path: { organizationId } },
                body: { name: department.trim() },
              }),
            );
            setDepartment('');
            setNotice('Department added.');
            reload();
          }}
        >
          <TextField
            label="Department name"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            required
          />
        </FormDialog>
      ) : null}

      {dialog === 'admin' ? (
        <FormDialog
          open
          title="Add a hospital admin"
          submitLabel="Add admin"
          canSubmit={
            PHONE_HINT_PATTERN.test(normalisePhoneInput(phone)) && adminReason.trim().length >= 3
          }
          onClose={() => {
            setDialog(null);
            setPhone('');
            setAdminReason('');
          }}
          onSubmit={async () => {
            unwrap(
              await api.POST('/api/v1/organizations/{organizationId}/memberships', {
                params: { path: { organizationId } },
                body: {
                  phone: normalisePhoneInput(phone),
                  roles: ['HOSPITAL_ADMIN'],
                  reason: adminReason.trim(),
                },
              }),
            );
            setPhone('');
            setAdminReason('');
            setNotice('Hospital admin added. They sign in with this mobile number.');
            reload();
          }}
        >
          <p>They sign in to the Hospital Portal with this mobile number.</p>
          <TextField
            label="Mobile number"
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            hint="With the country code, for example +91 98765 43210"
            required
          />
          <TextField
            label="Reason"
            value={adminReason}
            onChange={(e) => setAdminReason(e.target.value)}
            hint="Kept in the audit log"
            required
          />
        </FormDialog>
      ) : null}
    </>
  );
}
