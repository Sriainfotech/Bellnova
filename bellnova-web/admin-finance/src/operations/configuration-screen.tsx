'use client';

import {
  Button,
  DataTable,
  FilterChips,
  Notice,
  StatusBadge,
  TextArea,
  TextField,
} from '@bellnova/ui';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDateTime } from '@/compliance/labels';
import { Pager } from '@/compliance/parts';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { FormDialog } from '@/ui/form-dialog';
import { ReasonDialog } from '@/ui/reason-dialog';
import { Tabs } from '@/ui/tabs';
import { useResource } from '@/ui/use-resource';
import {
  describeChange,
  formatSettingValue,
  REQUEST_STATUS_LABEL,
  requestStatusTone,
  settingLabel,
  ZONE_STATUS_LABEL,
} from './labels';

type Zone = components['schemas']['ServiceZoneResponse'];
type Category = components['schemas']['CatalogueServiceCategory'];
type Setting = components['schemas']['SettingResponse'];
type ChangeRequest = components['schemas']['ChangeRequestResponse'];
type ProposeBody = components['schemas']['ProposeChangeDto'];

type TabId = 'zones' | 'categories' | 'settings' | 'requests';
/** What each tab is, in words, shown above its content. */
const TAB_HELP: Record<string, string> = {
  zones:
    'Service zones are the areas the platform serves. The list starts empty. Propose a zone by name; it exists only after a second person approves it.',
  categories:
    'Categories are the kinds of ambulance a booker can ask for, such as patient transport, basic life support and advanced life support. They exist from the start. You can propose a new one or a change to an existing one.',
  settings:
    'Platform settings are the values the platform runs on, such as time limits and fees. A setting nobody has signed off is shown as a placeholder and is not used yet.',
  requests:
    'Every proposal made on the other tabs appears here. Someone other than the person who proposed it approves or rejects it, and approving applies the change at once.',
};

const TABS = [
  { id: 'zones', label: 'Service zones' },
  { id: 'categories', label: 'Service categories' },
  { id: 'settings', label: 'Platform settings' },
  { id: 'requests', label: 'Change requests' },
] as const;

/** What a person is proposing; the form below turns it into the request the API expects. */
type Proposal =
  | { kind: 'zone-new' }
  | { kind: 'zone-edit'; zone: Zone }
  | { kind: 'category-new' }
  | { kind: 'category-edit'; category: Category }
  | { kind: 'setting-edit'; setting: Setting };

/**
 * A-09: service zones, service categories and platform settings. Nothing here changes directly: a person
 * proposes a change with a reason and a sign-off reference, and an approver decides it (maker-checker).
 */
export function ConfigurationScreen() {
  const { can } = useSession();
  const [tab, setTab] = useState<TabId>('zones');
  const [notice, setNotice] = useState<string | null>(null);
  const canPropose = can('platform.config.propose');

  function proposed(message: string) {
    setNotice(message);
    setTab('requests');
  }

  return (
    <>
      <p>Changes go through a change request and an approver before they apply.</p>
      {!canPropose ? (
        <Notice kind="info">
          You can view the configuration here. Only a Super Admin can propose changes.
        </Notice>
      ) : null}
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <Tabs
        label="Master configuration"
        idPrefix="config"
        tabs={TABS}
        value={tab}
        onChange={(id) => {
          setNotice(null);
          setTab(id);
        }}
      >
        <p>{TAB_HELP[tab]}</p>
        {tab === 'zones' ? <ZonesTab canPropose={canPropose} onProposed={proposed} /> : null}
        {tab === 'categories' ? (
          <CategoriesTab canPropose={canPropose} onProposed={proposed} />
        ) : null}
        {tab === 'settings' ? <SettingsTab canPropose={canPropose} onProposed={proposed} /> : null}
        {tab === 'requests' ? <RequestsTab /> : null}
      </Tabs>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Zones, categories, settings
// ---------------------------------------------------------------------------------------------

type TabProps = { canPropose: boolean; onProposed: (message: string) => void };

function ZonesTab({ canPropose, onProposed }: TabProps) {
  const { api } = useSession();
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const fetchZones = useCallback(
    async () => unwrap(await api.GET('/api/v1/config/service-zones')),
    [api],
  );
  const { data, error } = useResource(fetchZones);

  return (
    <>
      <ErrorNotice error={error} />
      {data ? (
        <DataTable caption="Service zones">
          <thead>
            <tr>
              <th scope="col">Service zone</th>
              <th scope="col">Status</th>
              {canPropose ? <th scope="col">Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {data.length === 0 ? (
              <EmptyRow colSpan={canPropose ? 3 : 2} title="No service zones yet.">
                Zones start empty. A zone is an area you serve. Use “Propose new zone”; a second
                person approves it. Zones are names only for now, with no map boundary.
              </EmptyRow>
            ) : (
              data.map((zone) => (
                <tr key={zone.id}>
                  <th scope="row">{zone.name}</th>
                  <td>
                    <StatusBadge tone={zone.status === 'PUBLISHED' ? 'success' : 'neutral'}>
                      {ZONE_STATUS_LABEL[zone.status] ?? zone.status}
                    </StatusBadge>
                  </td>
                  {canPropose ? (
                    <td>
                      <Button
                        variant="secondary"
                        className="btn-sm"
                        aria-label={`Propose change: ${zone.name}`}
                        onClick={() => setProposal({ kind: 'zone-edit', zone })}
                      >
                        Propose change
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      ) : error ? null : (
        <p role="status">Loading service zones…</p>
      )}
      {canPropose ? (
        <p>
          <Button variant="secondary" onClick={() => setProposal({ kind: 'zone-new' })}>
            Propose new zone
          </Button>
        </p>
      ) : null}
      <ProposalDialog
        proposal={proposal}
        onClose={() => setProposal(null)}
        onProposed={onProposed}
      />
    </>
  );
}

function CategoriesTab({ canPropose, onProposed }: TabProps) {
  const { api } = useSession();
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const fetchCatalogue = useCallback(
    async () => unwrap(await api.GET('/api/v1/compliance/catalogue')),
    [api],
  );
  const { data, error } = useResource(fetchCatalogue);

  return (
    <>
      <ErrorNotice error={error} />
      <Notice kind="info">
        Categories are chosen by the booker in plain language; the app never asks laypeople to make
        clinical decisions.
      </Notice>
      {data ? (
        <DataTable caption="Service categories">
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Service category</th>
              <th scope="col">Status</th>
              {canPropose ? <th scope="col">Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {data.serviceCategories.map((c) => (
              <tr key={c.code}>
                <th scope="row">{c.code}</th>
                <td>{c.name}</td>
                <td>
                  <StatusBadge tone={c.isActive ? 'success' : 'neutral'}>
                    {c.isActive ? 'In use' : 'Switched off'}
                  </StatusBadge>
                </td>
                {canPropose ? (
                  <td>
                    <Button
                      variant="secondary"
                      className="btn-sm"
                      aria-label={`Propose change: ${c.name}`}
                      onClick={() => setProposal({ kind: 'category-edit', category: c })}
                    >
                      Propose change
                    </Button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : error ? null : (
        <p role="status">Loading service categories…</p>
      )}
      {canPropose ? (
        <p>
          <Button variant="secondary" onClick={() => setProposal({ kind: 'category-new' })}>
            Propose new category
          </Button>
        </p>
      ) : null}
      <ProposalDialog
        proposal={proposal}
        onClose={() => setProposal(null)}
        onProposed={onProposed}
      />
    </>
  );
}

function SettingsTab({ canPropose, onProposed }: TabProps) {
  const { api } = useSession();
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const fetchSettings = useCallback(
    async () => unwrap(await api.GET('/api/v1/config/settings')),
    [api],
  );
  const { data, error } = useResource(fetchSettings);

  return (
    <>
      <ErrorNotice error={error} />
      <Notice kind="warning">
        <strong>Stored only.</strong> These values are recorded for later. Nothing reads them yet,
        so changing one does not change how dispatch behaves. A value shown as not set yet is
        waiting for the client’s sign-off.
      </Notice>
      {data ? (
        <DataTable caption="Platform settings">
          <thead>
            <tr>
              <th scope="col">Setting</th>
              <th scope="col">Value</th>
              <th scope="col">Open question</th>
              {canPropose ? <th scope="col">Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {data.map((s) => (
              <tr key={s.key}>
                <th scope="row">
                  {settingLabel(s.key)}
                  <br />
                  <small>{s.key}</small>
                </th>
                <td>
                  {formatSettingValue(s.value)}{' '}
                  {s.isPlaceholder ? <StatusBadge tone="warning">Placeholder</StatusBadge> : null}{' '}
                  {!s.inEffect ? <StatusBadge tone="neutral">Not in effect yet</StatusBadge> : null}
                </td>
                <td>{s.openQuestion ?? '—'}</td>
                {canPropose ? (
                  <td>
                    <Button
                      variant="secondary"
                      className="btn-sm"
                      aria-label={`Propose change: ${settingLabel(s.key)}`}
                      onClick={() => setProposal({ kind: 'setting-edit', setting: s })}
                    >
                      Propose change
                    </Button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : error ? null : (
        <p role="status">Loading platform settings…</p>
      )}
      <ProposalDialog
        proposal={proposal}
        onClose={() => setProposal(null)}
        onProposed={onProposed}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Proposing a change
// ---------------------------------------------------------------------------------------------

/** "proximity: 1" lines to {proximity: 1}. Anything unreadable becomes NaN and the API says what is wrong. */
export function parseWeights(text: string): Record<string, number> {
  const weights: Record<string, number> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [name, ...rest] = trimmed.split(':');
    weights[(name ?? '').trim()] = Number(rest.join(':').trim());
  }
  return weights;
}

function weightsText(value: Setting['value']): string {
  return value && typeof value === 'object'
    ? Object.entries(value)
        .map(([name, weight]) => `${name}: ${weight}`)
        .join('\n')
    : '';
}

function ProposalDialog({
  proposal,
  onClose,
  onProposed,
}: {
  proposal: Proposal | null;
  onClose: () => void;
  onProposed: (message: string) => void;
}) {
  if (!proposal) return null;
  // A fresh form for each proposal (the key resets every field).
  const key =
    proposal.kind === 'zone-edit'
      ? `zone:${proposal.zone.id}`
      : proposal.kind === 'category-edit'
        ? `category:${proposal.category.code}`
        : proposal.kind === 'setting-edit'
          ? `setting:${proposal.setting.key}`
          : proposal.kind;
  return <ProposalForm key={key} proposal={proposal} onClose={onClose} onProposed={onProposed} />;
}

function ProposalForm({
  proposal,
  onClose,
  onProposed,
}: {
  proposal: Proposal;
  onClose: () => void;
  onProposed: (message: string) => void;
}) {
  const { api } = useSession();
  const zone = proposal.kind === 'zone-edit' ? proposal.zone : null;
  const category = proposal.kind === 'category-edit' ? proposal.category : null;
  const setting = proposal.kind === 'setting-edit' ? proposal.setting : null;

  const [name, setName] = useState(zone?.name ?? category?.name ?? '');
  const [zoneStatus, setZoneStatus] = useState(zone?.status ?? 'PUBLISHED');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState(category?.description ?? '');
  const [isActive, setIsActive] = useState(category?.isActive ?? true);
  const [seconds, setSeconds] = useState(
    typeof setting?.value === 'number' ? String(setting.value) : '',
  );
  const [weights, setWeights] = useState(weightsText(setting?.value));
  const [reason, setReason] = useState('');
  const [signOff, setSignOff] = useState('');

  const isTimeout = setting?.key === 'OFFER_RESPONSE_TIMEOUT_SECONDS';

  const title =
    proposal.kind === 'zone-new'
      ? 'Propose a new service zone'
      : proposal.kind === 'zone-edit'
        ? `Propose a change to ${proposal.zone.name}`
        : proposal.kind === 'category-new'
          ? 'Propose a new service category'
          : proposal.kind === 'category-edit'
            ? `Propose a change to ${proposal.category.name}`
            : `Propose a change to ${settingLabel(proposal.setting.key)}`;

  const subjectFilled =
    proposal.kind === 'zone-new' || proposal.kind === 'zone-edit'
      ? name.trim().length >= 2
      : proposal.kind === 'category-new'
        ? name.trim().length >= 2 && code.trim().length >= 2
        : proposal.kind === 'category-edit'
          ? name.trim().length >= 2
          : isTimeout
            ? seconds.trim().length > 0
            : weights.trim().length > 0;

  function body(): ProposeBody {
    const common = { reason: reason.trim(), signOffReference: signOff.trim() };
    switch (proposal.kind) {
      case 'zone-new':
        return { target: 'ZONE', action: 'CREATE', payload: { name: name.trim() }, ...common };
      case 'zone-edit':
        return {
          target: 'ZONE',
          action: 'UPDATE',
          payload: {
            id: proposal.zone.id,
            ...(name.trim() !== proposal.zone.name ? { name: name.trim() } : {}),
            ...(zoneStatus !== proposal.zone.status ? { status: zoneStatus } : {}),
          },
          ...common,
        };
      case 'category-new':
        return {
          target: 'CATEGORY',
          action: 'CREATE',
          payload: {
            key: code.trim().toUpperCase().replace(/\s+/g, '_'),
            name: name.trim(),
            description: description.trim(),
          },
          ...common,
        };
      case 'category-edit':
        return {
          target: 'CATEGORY',
          action: 'UPDATE',
          payload: {
            key: proposal.category.code,
            ...(name.trim() !== proposal.category.name ? { name: name.trim() } : {}),
            ...(description.trim() !== (proposal.category.description ?? '')
              ? { description: description.trim() }
              : {}),
            ...(isActive !== proposal.category.isActive ? { isActive } : {}),
          },
          ...common,
        };
      case 'setting-edit':
        return {
          target: 'SETTING',
          action: 'UPDATE',
          payload: {
            key: proposal.setting.key,
            value: isTimeout ? Number(seconds) : parseWeights(weights),
          },
          ...common,
        };
    }
  }

  return (
    <FormDialog
      open
      title={title}
      submitLabel="Send for approval"
      canSubmit={subjectFilled && reason.trim().length >= 3 && signOff.trim().length >= 2}
      onClose={onClose}
      onSubmit={async () => {
        unwrap(await api.POST('/api/v1/config/change-requests', { body: body() }));
        onProposed('Change sent for approval. It applies once another person approves it.');
      }}
    >
      {proposal.kind === 'zone-new' || proposal.kind === 'zone-edit' ? (
        <>
          <TextField
            label="Zone name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          {zone ? (
            <div className="field">
              <label htmlFor="zone-status">Status</label>
              <select
                id="zone-status"
                value={zoneStatus}
                onChange={(e) => setZoneStatus(e.target.value as Zone['status'])}
              >
                <option value="PUBLISHED">Published</option>
                <option value="RETIRED">Retired</option>
              </select>
            </div>
          ) : null}
        </>
      ) : null}

      {proposal.kind === 'category-new' || proposal.kind === 'category-edit' ? (
        <>
          {proposal.kind === 'category-new' ? (
            <TextField
              label="Code"
              hint="Capital letters, digits and _, for example PEDIATRIC_BLS"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
          ) : null}
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <TextArea
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          {category ? (
            <label>
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />{' '}
              In use (people can choose this category)
            </label>
          ) : null}
        </>
      ) : null}

      {setting ? (
        isTimeout ? (
          <TextField
            label="Seconds a driver has to answer"
            type="number"
            inputMode="numeric"
            hint="A whole number of seconds"
            value={seconds}
            onChange={(e) => setSeconds(e.target.value)}
            required
          />
        ) : (
          <TextArea
            label="Weights"
            hint="One per line, like “proximity: 1”. Names start with a lower-case letter."
            value={weights}
            onChange={(e) => setWeights(e.target.value)}
            required
          />
        )
      ) : null}

      <TextArea
        label="Reason"
        hint="Why the change is needed. Saved in the audit log with your name."
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        required
      />
      <TextField
        label="Sign-off reference"
        hint="Where the sign-off is recorded: a ticket, a minute, a document"
        value={signOff}
        onChange={(e) => setSignOff(e.target.value)}
        required
      />
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Change requests
// ---------------------------------------------------------------------------------------------

const REQUEST_FILTERS = [
  { value: 'PENDING_APPROVAL', label: 'Waiting for approval' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: '', label: 'All' },
] as const;

function RequestsTab() {
  const { api, can } = useSession();
  const [status, setStatus] = useState<string>('PENDING_APPROVAL');
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState<{
    request: ChangeRequest;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchPage = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/config/change-requests', {
          params: {
            query: {
              page,
              pageSize: 25,
              ...(status ? { status: status as ChangeRequest['status'] } : {}),
            },
          },
        }),
      ),
    [api, page, status],
  );
  const { data, error, reload } = useResource(fetchPage);
  const canApprove = can('platform.config.approve');

  return (
    <>
      <FilterChips
        label="Show change requests that are"
        options={REQUEST_FILTERS}
        value={status}
        onChange={(value) => {
          setPage(1);
          setStatus(value);
        }}
      />
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={error} />
      {data ? (
        <>
          <DataTable caption="Change requests">
            <thead>
              <tr>
                <th scope="col">Change</th>
                <th scope="col">Proposed by</th>
                <th scope="col">Status</th>
                {canApprove ? <th scope="col">Decision</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <tr>
                  <td colSpan={canApprove ? 4 : 3}>No change requests here.</td>
                </tr>
              ) : (
                data.items.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">
                      {describeChange(r)}
                      <br />
                      <small>Reason: {r.reason}</small>
                      <br />
                      <small>Sign-off: {r.signOffReference}</small>
                    </th>
                    <td>
                      {r.proposedByName ?? 'Someone'}
                      <br />
                      <small>{formatDateTime(r.proposedAt)}</small>
                    </td>
                    <td>
                      <StatusBadge tone={requestStatusTone(r.status)}>
                        {REQUEST_STATUS_LABEL[r.status] ?? r.status}
                      </StatusBadge>
                      {r.decidedAt ? (
                        <>
                          <br />
                          <small>
                            {r.decidedByName ?? 'Someone'}, {formatDateTime(r.decidedAt)}
                            {r.decisionReason ? `: ${r.decisionReason}` : ''}
                          </small>
                        </>
                      ) : null}
                    </td>
                    {canApprove ? (
                      <td>
                        {r.status === 'PENDING_APPROVAL' ? (
                          <>
                            <Button
                              className="btn-sm"
                              aria-label={`Approve: ${describeChange(r)}`}
                              onClick={() => setDeciding({ request: r, decision: 'APPROVE' })}
                            >
                              Approve
                            </Button>{' '}
                            <Button
                              variant="secondary"
                              className="btn-sm"
                              aria-label={`Reject: ${describeChange(r)}`}
                              onClick={() => setDeciding({ request: r, decision: 'REJECT' })}
                            >
                              Reject
                            </Button>
                          </>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            noun="change requests"
            onPage={setPage}
          />
        </>
      ) : error ? null : (
        <p role="status">Loading change requests…</p>
      )}

      {deciding ? (
        <ReasonDialog
          open
          title={`${deciding.decision === 'APPROVE' ? 'Approve' : 'Reject'} this change`}
          confirmLabel={deciding.decision === 'APPROVE' ? 'Approve change' : 'Reject change'}
          danger={deciding.decision === 'REJECT'}
          onClose={() => setDeciding(null)}
          onConfirm={async (reason) => {
            unwrap(
              await api.POST('/api/v1/config/change-requests/{id}/decision', {
                params: { path: { id: deciding.request.id } },
                body: { decision: deciding.decision, reason },
              }),
            );
            setNotice(
              deciding.decision === 'APPROVE'
                ? 'Change approved and applied.'
                : 'Change rejected. Nothing was changed.',
            );
            reload();
          }}
        >
          <p>{describeChange(deciding.request)}</p>
          <p>
            {deciding.decision === 'APPROVE'
              ? 'Approving applies the change straight away.'
              : 'Rejecting leaves the configuration as it is.'}
          </p>
        </ReasonDialog>
      ) : null}
    </>
  );
}
