'use client';

import { Button, DataTable, Notice, StatusBadge, TextArea, TextField } from '@bellnova/ui';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDateTime } from '@/compliance/labels';
import { useDebounced } from '@/compliance/use-debounced';
import { ErrorNotice } from '@/ui/error-notice';
import { FormDialog } from '@/ui/form-dialog';
import { Tabs, type TabDef } from '@/ui/tabs';
import { useResource } from '@/ui/use-resource';
import { humanize } from './labels';

type AuditItem = components['schemas']['AuditSearchItemResponse'];
type Incident = components['schemas']['IncidentListItemResponse'];
type Complaint = components['schemas']['ComplaintListItemResponse'];
type AuditIntegrity = components['schemas']['AuditIntegrityResponse'];

type TabId = 'log' | 'incidents' | 'complaints';

/**
 * A-10: who did what, when and why, across every app. The audit log is append-only. Incidents and
 * complaints belong to other teams; they are shown here read-only for quality review.
 */
export function AuditScreen() {
  const { can } = useSession();
  const [tab, setTab] = useState<TabId>('log');
  const tabs: TabDef<TabId>[] = [
    { id: 'log', label: 'Audit log' },
    ...(can('platform.incidents.read') ? [{ id: 'incidents' as const, label: 'Incidents' }] : []),
    ...(can('platform.complaints.read')
      ? [{ id: 'complaints' as const, label: 'Complaints' }]
      : []),
  ];

  return (
    <>
      <p>Who did what, when and why, across every app.</p>
      <Tabs label="Quality and audit" idPrefix="audit" tabs={tabs} value={tab} onChange={setTab}>
        {tab === 'log' ? <AuditLogTab /> : null}
        {tab === 'incidents' ? <IncidentsTab /> : null}
        {tab === 'complaints' ? <ComplaintsTab /> : null}
      </Tabs>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------------------------

const PAGE_SIZE = 50;

function AuditLogTab() {
  const { api } = useSession();
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = useDebounced(search.trim());
  const actionPrefix = useDebounced(action.trim());

  const query = useCallback(
    (beforeSequence?: string) => ({
      limit: PAGE_SIZE,
      ...(beforeSequence ? { beforeSequence } : {}),
      ...(q ? { q } : {}),
      ...(actionPrefix ? { action: actionPrefix } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    }),
    [q, actionPrefix, from, to],
  );

  // A new search starts again from the newest entry.
  const fetchFirst = useCallback(
    async () => unwrap(await api.GET('/api/v1/audit-logs', { params: { query: query() } })),
    [api, query],
  );
  const { data: first, error: loadError } = useResource(fetchFirst);

  // Older pages are added below the first one, and dropped whenever the first page is replaced.
  const [older, setOlder] = useState<{ base: unknown; items: AuditItem[]; next: string | null }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const extra = older && older.base === first ? older : null;
  const items = [...(first?.items ?? []), ...(extra?.items ?? [])];
  const next = extra ? extra.next : (first?.nextBeforeSequence ?? null);
  const loaded = first !== null;
  const error = loadError ?? moreError;
  const [integrity, setIntegrity] = useState<AuditIntegrity | null>(null);
  const [checking, setChecking] = useState(false);

  async function checkIntegrity() {
    setChecking(true);
    setMoreError(null);
    try {
      setIntegrity(unwrap(await api.GET('/api/v1/audit-logs/integrity')));
    } catch (e) {
      setMoreError(e);
    } finally {
      setChecking(false);
    }
  }

  async function showOlder() {
    if (!next) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = unwrap(await api.GET('/api/v1/audit-logs', { params: { query: query(next) } }));
      setOlder({
        base: first,
        items: [...(extra?.items ?? []), ...page.items],
        next: page.nextBeforeSequence,
      });
    } catch (e) {
      setMoreError(e);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <>
      <div className="actions-row">
        <TextField
          label="Search the audit log"
          hint="Words in the action, the entity or the reason"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <TextField
          label="Action starts with"
          hint="For example compliance. or config."
          value={action}
          onChange={(e) => setAction(e.target.value)}
        />
        <TextField
          label="From date"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField label="To date" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <p>
        <Button variant="secondary" onClick={() => void checkIntegrity()} disabled={checking}>
          {checking ? 'Checking…' : 'Check that the log is intact'}
        </Button>
      </p>
      {integrity ? (
        integrity.valid ? (
          <Notice kind="success" role="status">
            The audit log is intact: {integrity.checked} entries checked, none changed or removed.
          </Notice>
        ) : (
          <Notice kind="error" role="alert">
            The audit log has been changed: it first stops matching at entry{' '}
            {integrity.firstInvalidSequence ?? 'unknown'}. Tell the platform team straight away.
          </Notice>
        )
      ) : null}
      <ErrorNotice error={error} />
      {loaded ? (
        <>
          <p role="status">
            {items.length} {items.length === 1 ? 'entry' : 'entries'} shown, newest first. Entries
            cannot be edited or deleted.
          </p>
          <DataTable caption="Audit log">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">Action</th>
                <th scope="col">What it was about</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5}>No entries match.</td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.sequence}>
                    <th scope="row">{formatDateTime(item.occurredAt)}</th>
                    <td>
                      <strong>
                        {item.actorName ?? (item.actorUserId ? 'A person' : 'The system')}
                      </strong>
                      {item.actorRoles.length > 0 ? (
                        <>
                          <br />
                          <small>{item.actorRoles.map(humanize).join(', ')}</small>
                        </>
                      ) : null}
                    </td>
                    <td>
                      {humanize(item.action)}
                      <br />
                      <small>{item.action}</small>
                      {item.platformOverride ? (
                        <>
                          {' '}
                          <StatusBadge tone="warning">Platform override</StatusBadge>
                        </>
                      ) : null}
                    </td>
                    <td>
                      {humanize(item.entityType)}
                      {item.organizationName ? (
                        <>
                          <br />
                          <small>{item.organizationName}</small>
                        </>
                      ) : null}
                    </td>
                    <td>{item.reason ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          {next ? (
            <p>
              <Button variant="secondary" onClick={() => void showOlder()} disabled={loadingMore}>
                {loadingMore ? 'Loading…' : 'Show older entries'}
              </Button>
            </p>
          ) : null}
        </>
      ) : error ? null : (
        <p role="status">Loading the audit log…</p>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Incidents and complaints (read-only)
// ---------------------------------------------------------------------------------------------

const incidentTone = (severity: string) =>
  severity === 'CRITICAL' || severity === 'HIGH'
    ? 'danger'
    : severity === 'MEDIUM'
      ? 'warning'
      : 'neutral';

function IncidentsTab() {
  const { api } = useSession();
  const fetchIncidents = useCallback(async () => unwrap(await api.GET('/api/v1/incidents')), [api]);
  const { data, error } = useResource(fetchIncidents);

  return (
    <>
      <Notice kind="info">
        Incidents are owned by Command Centre. They are shown here read-only for quality review.
      </Notice>
      <ErrorNotice error={error} />
      {data ? (
        <DataTable caption="Incidents">
          <thead>
            <tr>
              <th scope="col">Incident</th>
              <th scope="col">Category</th>
              <th scope="col">Severity</th>
              <th scope="col">Status</th>
              <th scope="col">Organisation</th>
              <th scope="col">Vehicle</th>
              <th scope="col">Reported</th>
            </tr>
          </thead>
          <tbody>
            {data.length === 0 ? (
              <tr>
                <td colSpan={7}>No incidents.</td>
              </tr>
            ) : (
              data.map((i: Incident) => (
                <tr key={i.id}>
                  <th scope="row">{i.reference}</th>
                  <td>{humanize(i.category)}</td>
                  <td>
                    <StatusBadge tone={incidentTone(i.severity)}>
                      {humanize(i.severity)}
                    </StatusBadge>
                  </td>
                  <td>{humanize(i.status)}</td>
                  <td>{i.organizationName ?? '—'}</td>
                  <td>{i.vehicleRegistration ?? '—'}</td>
                  <td>{formatDateTime(i.createdAt)}</td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      ) : error ? null : (
        <p role="status">Loading incidents…</p>
      )}
    </>
  );
}

function ComplaintsTab() {
  const { api, can } = useSession();
  const fetchComplaints = useCallback(
    async () => unwrap(await api.GET('/api/v1/complaints')),
    [api],
  );
  const { data, error, reload } = useResource(fetchComplaints);
  const canManage = can('platform.complaints.manage');
  const [resolving, setResolving] = useState<Complaint | null>(null);
  const [note, setNote] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function act(work: () => Promise<void>, done: string) {
    setActionError(null);
    setNotice(null);
    try {
      await work();
      setNotice(done);
      reload();
    } catch (e) {
      setActionError(e);
    }
  }

  return (
    <>
      <Notice kind="info">
        The complaint text is written by patients and is not shown in this list. Opening a complaint
        is recorded in the audit log.
      </Notice>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={actionError ?? error} />
      {data ? (
        <DataTable caption="Complaints">
          <thead>
            <tr>
              <th scope="col">Complaint</th>
              <th scope="col">Booking</th>
              <th scope="col">Topic</th>
              <th scope="col">Status</th>
              <th scope="col">Received</th>
              {canManage ? <th scope="col">Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {data.length === 0 ? (
              <tr>
                <td colSpan={canManage ? 6 : 5}>No complaints.</td>
              </tr>
            ) : (
              data.map((c: Complaint) => (
                <tr key={c.id}>
                  <th scope="row">{c.reference}</th>
                  <td>{c.bookingReference ?? '—'}</td>
                  <td>{humanize(c.category)}</td>
                  <td>{humanize(c.status)}</td>
                  <td>{formatDateTime(c.createdAt)}</td>
                  {canManage ? (
                    <td>
                      {c.status === 'OPEN' ? (
                        <Button
                          variant="secondary"
                          className="btn-sm"
                          aria-label={`Start reviewing ${c.reference}`}
                          onClick={() =>
                            void act(async () => {
                              unwrap(
                                await api.POST('/api/v1/complaints/{id}/claim', {
                                  params: { path: { id: c.id } },
                                }),
                              );
                            }, `${c.reference} is now being reviewed.`)
                          }
                        >
                          Start review
                        </Button>
                      ) : null}{' '}
                      {c.status === 'OPEN' || c.status === 'IN_REVIEW' ? (
                        <Button
                          className="btn-sm"
                          aria-label={`Resolve ${c.reference}`}
                          onClick={() => {
                            setNote('');
                            setResolving(c);
                          }}
                        >
                          Resolve
                        </Button>
                      ) : null}
                      {c.status === 'RESOLVED' ? (
                        <Button
                          variant="secondary"
                          className="btn-sm"
                          aria-label={`Close ${c.reference}`}
                          onClick={() =>
                            void act(async () => {
                              unwrap(
                                await api.POST('/api/v1/complaints/{id}/close', {
                                  params: { path: { id: c.id } },
                                }),
                              );
                            }, `${c.reference} is closed.`)
                          }
                        >
                          Close
                        </Button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      ) : error ? null : (
        <p role="status">Loading complaints…</p>
      )}

      {resolving ? (
        <FormDialog
          open
          title={`Resolve ${resolving.reference}`}
          submitLabel="Resolve complaint"
          canSubmit={note.trim().length >= 3}
          onClose={() => setResolving(null)}
          onSubmit={async () => {
            unwrap(
              await api.POST('/api/v1/complaints/{id}/resolve', {
                params: { path: { id: resolving.id } },
                body: { resolution: note.trim() },
              }),
            );
            setNotice(`${resolving.reference} is resolved. The patient can read your note.`);
            reload();
          }}
        >
          <TextArea
            label="Resolution note"
            hint="The patient can read this. Do not include medical details."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            required
          />
        </FormDialog>
      ) : null}
    </>
  );
}
