'use client';

import { Button, DataTable, Dialog, Notice, StatusBadge, TextField } from '@bellnova/ui';
import { normalisePhoneInput, PHONE_HINT_PATTERN } from '@bellnova/web-session';
import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { platformOrganizationId } from '@/auth/permissions';
import { useSession } from '@/auth/session-provider';
import { ErrorNotice } from '@/ui/error-notice';
import { ReasonDialog } from '@/ui/reason-dialog';
import { useResource } from '@/ui/use-resource';

type StaffPage = components['schemas']['StaffPage'];
type StaffMember = components['schemas']['StaffMember'];
type RolesMatrix = components['schemas']['RolesMatrix'];
type RequestPage = components['schemas']['AccessRequestPage'];
type RequestItem = components['schemas']['AccessRequestItem'];

type Tab = 'staff' | 'roles' | 'requests';
const TABS: { id: Tab; label: string }[] = [
  { id: 'staff', label: 'Staff' },
  { id: 'roles', label: 'Roles & permissions' },
  { id: 'requests', label: 'Access requests' },
];

const statusTone = (s: string) =>
  s === 'ACTIVE' ? 'success' : s === 'INVITED' ? 'info' : s === 'SUSPENDED' ? 'warning' : 'danger';

/** A-08: staff accounts, the permission matrix and access / recovery requests. */
export function AccessScreen() {
  const { state, can } = useSession();
  const [tab, setTab] = useState<Tab>('staff');
  const canManage = can('platform.roles.manage');
  const me = state.status === 'authenticated' ? state.me : null;

  return (
    <>
      <div className="tabs" role="tablist" aria-label="Users and access">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {!canManage ? (
        <Notice kind="info">You can view access here. Only a Super Admin can change it.</Notice>
      ) : null}
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'staff' ? (
          <StaffTab canManage={canManage} orgId={platformOrganizationId(me)} />
        ) : null}
        {tab === 'roles' ? <RolesTab canManage={canManage} /> : null}
        {tab === 'requests' ? <RequestsTab canManage={canManage} /> : null}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------------

type StaffAction =
  | { kind: 'roles'; member: StaffMember }
  | { kind: 'suspend' | 'revoke' | 'reactivate' | 'reset'; member: StaffMember }
  | null;

function StaffTab({ canManage, orgId }: { canManage: boolean; orgId: string | null }) {
  const { api } = useSession();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('');
  const [action, setAction] = useState<StaffAction>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchStaff = useCallback(async () => {
    const [staff, roles] = await Promise.all([
      api.GET('/api/v1/iam/staff', {
        params: { query: { page, pageSize: 25, ...(filter ? { q: filter } : {}) } },
      }),
      api.GET('/api/v1/iam/roles'),
    ]);
    return { staff: unwrap(staff) as StaffPage, roles: unwrap(roles) as RolesMatrix };
  }, [api, page, filter]);
  const { data: loaded, error, reload } = useResource(fetchStaff);
  const data = loaded?.staff ?? null;
  const matrix = loaded?.roles ?? null;
  const load = async () => reload();

  const platformRoles = matrix?.roles.filter((r) => r.scope === 'PLATFORM') ?? [];

  async function patchMember(member: StaffMember, body: Record<string, unknown>) {
    if (!orgId) throw new Error('No staff organisation');
    unwrap(
      await api.PATCH('/api/v1/organizations/{organizationId}/memberships/{membershipId}', {
        params: { path: { organizationId: orgId, membershipId: member.membershipId } },
        body: body as never,
      }),
    );
    await load();
  }

  return (
    <>
      <div className="actions-row" style={{ marginBottom: 'var(--bn-space-3)' }}>
        <TextField
          label="Search staff"
          hint="Name, or the last digits of the mobile number"
          value={filter}
          onChange={(e) => {
            setPage(1);
            setFilter(e.target.value);
          }}
        />
        {canManage ? (
          <Button onClick={() => setAdding(true)} disabled={!orgId}>
            Add person
          </Button>
        ) : null}
      </div>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={error} />
      {data ? (
        <>
          <DataTable caption="Staff accounts">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Mobile</th>
                <th scope="col">Roles</th>
                <th scope="col">Status</th>
                <th scope="col">Two-step</th>
                <th scope="col">Last active</th>
                {canManage ? <th scope="col">Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <tr>
                  <td colSpan={7}>No staff match.</td>
                </tr>
              ) : (
                data.items.map((m) => (
                  <tr key={m.membershipId}>
                    <th scope="row">{m.displayName ?? 'Not named yet'}</th>
                    <td>{m.phone}</td>
                    <td>{m.roles.join(', ')}</td>
                    <td>
                      <StatusBadge tone={statusTone(m.status)}>{m.status}</StatusBadge>
                    </td>
                    <td>
                      {m.twoStepResetRequired
                        ? 'Reset: set up again'
                        : m.twoStepEnrolled
                          ? 'Enabled'
                          : 'Not set up'}
                    </td>
                    <td>{m.lastActiveAt ? new Date(m.lastActiveAt).toLocaleString() : '—'}</td>
                    {canManage ? (
                      <td>
                        <div className="actions-row">
                          {m.status !== 'REVOKED' ? (
                            <>
                              <Button
                                variant="secondary"
                                className="btn-sm"
                                onClick={() => setAction({ kind: 'roles', member: m })}
                              >
                                Change roles
                              </Button>
                              <Button
                                variant="secondary"
                                className="btn-sm"
                                onClick={() => setAction({ kind: 'reset', member: m })}
                              >
                                Reset two-step
                              </Button>
                            </>
                          ) : null}
                          {m.status === 'ACTIVE' || m.status === 'INVITED' ? (
                            <>
                              <Button
                                variant="secondary"
                                className="btn-sm"
                                onClick={() => setAction({ kind: 'suspend', member: m })}
                              >
                                Suspend
                              </Button>
                              <Button
                                variant="secondary"
                                className="btn-sm"
                                onClick={() => setAction({ kind: 'revoke', member: m })}
                              >
                                Revoke
                              </Button>
                            </>
                          ) : null}
                          {m.status === 'SUSPENDED' ? (
                            <Button
                              variant="secondary"
                              className="btn-sm"
                              onClick={() => setAction({ kind: 'reactivate', member: m })}
                            >
                              Reactivate
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <p>
            <Button
              variant="secondary"
              className="btn-sm"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>{' '}
            Page {data.page} of {Math.max(1, Math.ceil(data.total / data.pageSize))} ({data.total}{' '}
            people){' '}
            <Button
              variant="secondary"
              className="btn-sm"
              disabled={page * data.pageSize >= data.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </p>
        </>
      ) : (
        <p role="status">Loading staff…</p>
      )}

      <AddPersonDialog
        open={adding}
        orgId={orgId}
        roles={platformRoles.map((r) => ({ code: r.code, name: r.name }))}
        onClose={() => setAdding(false)}
        onAdded={async () => {
          setNotice(
            'Person added. They sign in with their mobile number; an invite message was recorded.',
          );
          await load();
        }}
      />

      {action?.kind === 'roles' ? (
        <ChangeRolesDialog
          member={action.member}
          roles={platformRoles.map((r) => ({ code: r.code, name: r.name }))}
          onClose={() => setAction(null)}
          onConfirm={async (roles, reason) => {
            await patchMember(action.member, { roles, reason });
            setNotice('Roles updated.');
          }}
        />
      ) : null}
      {action && action.kind !== 'roles' ? (
        <ReasonDialog
          open
          title={
            action.kind === 'reset'
              ? 'Reset two-step verification'
              : `${action.kind[0]?.toUpperCase()}${action.kind.slice(1)} ${action.member.displayName ?? 'this person'}`
          }
          confirmLabel={
            action.kind === 'reset'
              ? 'Reset two-step'
              : action.kind === 'reactivate'
                ? 'Reactivate'
                : 'Confirm'
          }
          danger={action.kind === 'revoke' || action.kind === 'suspend'}
          onClose={() => setAction(null)}
          onConfirm={async (reason) => {
            if (action.kind === 'reset') {
              unwrap(
                await api.POST('/api/v1/iam/staff/{userId}/mfa-reset', {
                  params: { path: { userId: action.member.userId } },
                  body: { reason },
                }),
              );
              setNotice('Two-step reset. Their sessions ended and they must set it up again.');
              await load();
              return;
            }
            const status =
              action.kind === 'suspend'
                ? 'SUSPENDED'
                : action.kind === 'revoke'
                  ? 'REVOKED'
                  : 'ACTIVE';
            await patchMember(action.member, { status, reason });
            setNotice(`Membership ${status.toLowerCase()}.`);
          }}
        >
          {action.kind === 'reset' ? (
            <p>
              Their authenticator and backup codes are removed and all their sessions end. At the
              next sign-in they must set two-step up again.
            </p>
          ) : action.kind === 'revoke' ? (
            <p>Revoking is final: to give access again, add the person again.</p>
          ) : null}
        </ReasonDialog>
      ) : null}
    </>
  );
}

function AddPersonDialog({
  open,
  orgId,
  roles,
  onClose,
  onAdded,
}: {
  open: boolean;
  orgId: string | null;
  roles: { code: string; name: string }[];
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const { api } = useSession();
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const normalised = normalisePhoneInput(phone);
    if (!PHONE_HINT_PATTERN.test(normalised)) {
      setFieldError('Enter the mobile number with its country code, for example +91 98765 43210.');
      return;
    }
    const chosen = role || roles[0]?.code;
    if (!orgId || !chosen) return;
    setFieldError(null);
    setError(null);
    setBusy(true);
    try {
      unwrap(
        await api.POST('/api/v1/organizations/{organizationId}/memberships', {
          params: { path: { organizationId: orgId } },
          body: { phone: normalised, roles: [chosen] },
        }),
      );
      setPhone('');
      onClose();
      await onAdded();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title="Add a staff member" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <p>
          They sign in with this mobile number. Two-step verification is set up at their first
          sign-in.
        </p>
        <ErrorNotice error={error} />
        <TextField
          label="Mobile number"
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          error={fieldError ?? undefined}
          required
        />
        <div className="field">
          <label htmlFor="add-role">Role</label>
          <select
            id="add-role"
            value={role || roles[0]?.code || ''}
            onChange={(e) => setRole(e.target.value)}
          >
            {roles.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
        <div className="dialog-actions">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Adding…' : 'Add person'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ChangeRolesDialog({
  member,
  roles,
  onClose,
  onConfirm,
}: {
  member: StaffMember;
  roles: { code: string; name: string }[];
  onClose: () => void;
  onConfirm: (roles: string[], reason: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string[]>(member.roles);
  return (
    <ReasonDialog
      open
      title={`Change roles for ${member.displayName ?? 'this person'}`}
      confirmLabel="Change roles"
      onClose={onClose}
      onConfirm={async (reason) => {
        if (selected.length === 0) throw new Error('Choose at least one role.');
        await onConfirm(selected, reason);
      }}
    >
      <fieldset>
        <legend>Roles</legend>
        {roles.map((r) => (
          <label key={r.code} style={{ display: 'block' }}>
            <input
              type="checkbox"
              checked={selected.includes(r.code)}
              onChange={(e) =>
                setSelected(
                  e.target.checked ? [...selected, r.code] : selected.filter((c) => c !== r.code),
                )
              }
            />{' '}
            {r.name}
          </label>
        ))}
      </fieldset>
    </ReasonDialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Roles and permissions
// ---------------------------------------------------------------------------------------------

function RolesTab({ canManage }: { canManage: boolean }) {
  const { api } = useSession();
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchRoles = useCallback(
    async () => unwrap(await api.GET('/api/v1/iam/roles')) as RolesMatrix,
    [api],
  );
  const { data: matrix, error, reload } = useResource(fetchRoles);
  const load = async () => {
    setDraft({});
    reload();
  };

  const roles = matrix?.roles.filter((r) => r.scope === 'PLATFORM') ?? [];
  const permissions = matrix?.permissions.filter((p) => p.code.startsWith('platform.')) ?? [];
  const current = (code: string, original: string[]) => draft[code] ?? original;
  const dirty = Object.keys(draft);

  function toggle(roleCode: string, original: string[], permission: string, on: boolean) {
    const base = current(roleCode, original);
    const next = on ? [...base, permission] : base.filter((c) => c !== permission);
    const same = [...next].sort().join() === [...original].sort().join();
    setDraft((d) => {
      const copy = { ...d };
      if (same) delete copy[roleCode];
      else copy[roleCode] = next;
      return copy;
    });
  }

  return (
    <>
      <p>
        Tick what each role can do. Changes apply on each person’s next request. The Super Admin
        role is fixed.
      </p>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={error} />
      {matrix ? (
        <>
          <div className="matrix-wrap" role="region" aria-label="Permission matrix" tabIndex={0}>
            <table className="matrix">
              <caption className="visually-hidden">Permissions by role</caption>
              <thead>
                <tr>
                  <th scope="col">Permission</th>
                  {roles.map((r) => (
                    <th key={r.code} scope="col">
                      {r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {permissions.map((p) => (
                  <tr key={p.code}>
                    <th scope="row">
                      {p.description}
                      <br />
                      <small>{p.code}</small>
                    </th>
                    {roles.map((r) => (
                      <td key={r.code}>
                        <input
                          type="checkbox"
                          aria-label={`${r.name}: ${p.code}`}
                          checked={current(r.code, r.permissions).includes(p.code)}
                          disabled={!canManage || !r.editable}
                          onChange={(e) => toggle(r.code, r.permissions, p.code, e.target.checked)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canManage && dirty.length > 0 ? (
            <p className="actions-row">
              <SaveMatrix
                changedRoles={dirty}
                saving={saving}
                onSave={async (reason) => {
                  setSaving(true);
                  try {
                    for (const code of dirty) {
                      unwrap(
                        await api.PUT('/api/v1/iam/roles/{roleCode}/permissions', {
                          params: { path: { roleCode: code } },
                          body: { permissionCodes: draft[code] ?? [], reason },
                        }),
                      );
                    }
                    setNotice('Permissions saved.');
                    await load();
                  } finally {
                    setSaving(false);
                  }
                }}
              />
              <Button variant="secondary" onClick={() => setDraft({})}>
                Discard
              </Button>
            </p>
          ) : null}
        </>
      ) : (
        <p role="status">Loading roles…</p>
      )}
    </>
  );
}

function SaveMatrix({
  changedRoles,
  saving,
  onSave,
}: {
  changedRoles: string[];
  saving: boolean;
  onSave: (reason: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={saving}>
        Save permission changes
      </Button>
      <ReasonDialog
        open={open}
        title="Save permission changes?"
        confirmLabel="Save"
        onClose={() => setOpen(false)}
        onConfirm={onSave}
      >
        <p>Roles changed: {changedRoles.join(', ')}. This applies on each person’s next request.</p>
      </ReasonDialog>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Access and recovery requests
// ---------------------------------------------------------------------------------------------

function RequestsTab({ canManage }: { canManage: boolean }) {
  const { api } = useSession();
  const [deciding, setDeciding] = useState<{
    item: RequestItem;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchRequests = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/iam/access-requests', { params: { query: { pageSize: 50 } } }),
      ) as RequestPage,
    [api],
  );
  const { data, error, reload } = useResource(fetchRequests);
  const load = async () => reload();

  return (
    <>
      <p>
        Screen access requests come from the Access denied page. Recovery requests come from people
        who cannot sign in; approving one resets their two-step verification.
      </p>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={error} />
      {data ? (
        <DataTable caption="Access and recovery requests">
          <thead>
            <tr>
              <th scope="col">Type</th>
              <th scope="col">Person</th>
              <th scope="col">Detail</th>
              <th scope="col">Status</th>
              {canManage ? <th scope="col">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {data.items.length === 0 ? (
              <tr>
                <td colSpan={5}>
                  No requests. They appear here when someone uses “Request access” or “Can’t sign
                  in”.
                </td>
              </tr>
            ) : (
              data.items.map((r) => (
                <tr key={r.id}>
                  <td>{r.kind === 'ACCESS' ? 'Access' : 'Recovery'}</td>
                  <th scope="row">
                    {r.displayName ?? 'Unknown'}
                    <br />
                    <small>{r.phone}</small>
                  </th>
                  <td>
                    {r.kind === 'ACCESS' ? `Screen ${r.screenId}` : 'Reset two-step'}
                    {r.reason ? ` · ${r.reason}` : ''}
                  </td>
                  <td>
                    <StatusBadge
                      tone={
                        r.status === 'PENDING'
                          ? 'warning'
                          : r.status === 'APPROVED'
                            ? 'success'
                            : 'neutral'
                      }
                    >
                      {r.status}
                    </StatusBadge>
                  </td>
                  {canManage ? (
                    <td>
                      {r.status === 'PENDING' ? (
                        <div className="actions-row">
                          <Button
                            className="btn-sm"
                            onClick={() => setDeciding({ item: r, decision: 'APPROVE' })}
                          >
                            Approve
                          </Button>
                          <Button
                            variant="secondary"
                            className="btn-sm"
                            onClick={() => setDeciding({ item: r, decision: 'REJECT' })}
                          >
                            Reject
                          </Button>
                        </div>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      ) : (
        <p role="status">Loading requests…</p>
      )}
      {deciding ? (
        <ReasonDialog
          open
          title={`${deciding.decision === 'APPROVE' ? 'Approve' : 'Reject'} this request`}
          confirmLabel={deciding.decision === 'APPROVE' ? 'Approve' : 'Reject'}
          danger={deciding.decision === 'REJECT'}
          onClose={() => setDeciding(null)}
          onConfirm={async (reason) => {
            unwrap(
              await api.POST('/api/v1/iam/access-requests/{id}/decision', {
                params: { path: { id: deciding.item.id } },
                body: { decision: deciding.decision, reason },
              }),
            );
            setNotice(
              deciding.decision === 'APPROVE' && deciding.item.kind === 'RECOVERY'
                ? 'Approved. Their two-step was reset; they set it up again at next sign-in.'
                : 'Decision saved.',
            );
            await load();
          }}
        >
          {deciding.item.kind === 'RECOVERY' && deciding.decision === 'APPROVE' ? (
            <p>
              Check their identity first (for example with a call). This ends all their sessions.
            </p>
          ) : null}
        </ReasonDialog>
      ) : null}
    </>
  );
}
