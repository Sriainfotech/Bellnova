'use client';

import { Button, DataTable, Notice, StatusBadge, TextField } from '@bellnova/ui';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDate } from '@/compliance/labels';
import { ErrorNotice } from '@/ui/error-notice';
import { FormDialog } from '@/ui/form-dialog';
import { useResource } from '@/ui/use-resource';
import {
  formatMoney,
  rupeesToPaise,
  SERVICE_CATEGORY_LABEL,
  serviceCategoryLabel,
  TARIFF_STEPS,
  tariffStatusLabel,
  tariffStatusTone,
} from './labels';
import { PlaceholderBanner } from './parts';

type Plan = components['schemas']['TariffPlanResponse'];
type Dialogs =
  | { kind: 'form'; plan: Plan | null }
  | { kind: 'submit'; plan: Plan }
  | { kind: 'signoff'; plan: Plan }
  | { kind: 'publish'; plan: Plan }
  | null;

const IN_PROGRESS = ['DRAFT', 'PENDING_SIGNOFF', 'APPROVED'];

/** Plans that share a version label are one rate card; a plan without a label stands alone. */
function groupByVersion(plans: Plan[]): { label: string; plans: Plan[] }[] {
  const groups = new Map<string, Plan[]>();
  for (const plan of plans) {
    const key = plan.versionLabel ?? `${plan.name} (no version label)`;
    groups.set(key, [...(groups.get(key) ?? []), plan]);
  }
  return [...groups.entries()].map(([label, list]) => ({
    label,
    plans: list.sort((a, b) => a.serviceCategory.localeCompare(b.serviceCategory)),
  }));
}

const COMPONENT_ROWS: { label: string; show: (p: Plan) => string }[] = [
  { label: 'Base fare', show: (p) => formatMoney(p.baseFarePaise) },
  { label: 'Kilometres included', show: (p) => `${p.includedKm} km` },
  { label: 'Per km after that', show: (p) => formatMoney(p.perKmPaise) },
  { label: 'Free waiting', show: (p) => `${p.waitingFreeMinutes} min` },
  { label: 'Waiting, per minute after that', show: (p) => formatMoney(p.waitingPerMinutePaise) },
  { label: 'Category multiplier', show: (p) => `× ${p.categoryMultiplier}` },
  { label: 'Crew and equipment charge', show: (p) => formatMoney(p.crewEquipmentChargePaise) },
  { label: 'Night surcharge', show: (p) => `${p.nightSurchargePercent}%` },
  { label: 'Tax', show: (p) => `${p.taxPercent}%` },
  { label: 'Road factor', show: (p) => `× ${p.roadFactor}` },
];

/** One version as a table: a column per category, a row per component. */
function VersionTable({
  label,
  plans,
  actions,
}: {
  label: string;
  plans: Plan[];
  actions?: (plan: Plan) => React.ReactNode;
}) {
  return (
    <DataTable caption={`Rates in version ${label}`}>
      <thead>
        <tr>
          <th scope="col">Component</th>
          {plans.map((p) => (
            <th scope="col" key={p.id}>
              {serviceCategoryLabel(p.serviceCategory)}
              <br />
              <StatusBadge tone={tariffStatusTone(p.status)}>
                {tariffStatusLabel(p.status)}
              </StatusBadge>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {COMPONENT_ROWS.map((row) => (
          <tr key={row.label}>
            <th scope="row">{row.label}</th>
            {plans.map((p) => (
              <td key={p.id}>{row.show(p)}</td>
            ))}
          </tr>
        ))}
        <tr>
          <th scope="row">Effective from</th>
          {plans.map((p) => (
            <td key={p.id}>{formatDate(p.effectiveFrom)}</td>
          ))}
        </tr>
        <tr>
          <th scope="row">Sign-off</th>
          {plans.map((p) => (
            <td key={p.id}>{p.signoffReference ?? '—'}</td>
          ))}
        </tr>
        {actions ? (
          <tr>
            <th scope="row">Next step</th>
            {plans.map((p) => (
              <td key={p.id}>{actions(p)}</td>
            ))}
          </tr>
        ) : null}
      </tbody>
    </DataTable>
  );
}

/** F-02: versioned rate cards. A booking keeps the version it was priced with. */
export function TariffsScreen() {
  const { api, can } = useSession();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fetchPlans = useCallback(
    async () => unwrap(await api.GET('/api/v1/finance/tariffs')),
    [api],
  );
  const { data, error, reload } = useResource(fetchPlans);

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? null : <p role="status">Loading tariffs…</p>}
      </>
    );
  }
  const canManage = can('platform.finance.manage');
  const canApprove = can('platform.finance.approve');
  const done = (message: string) => {
    setNotice(message);
    reload();
  };
  const published = groupByVersion(data.filter((p) => p.status === 'ACTIVE'));
  const working = groupByVersion(data.filter((p) => IN_PROGRESS.includes(p.status)));
  const anyPlaceholder = data.some((p) => p.isPlaceholder && p.status !== 'RETIRED');

  function nextStep(plan: Plan) {
    const buttons: React.ReactNode[] = [];
    if (plan.status === 'DRAFT' && canManage) {
      buttons.push(
        <Button
          key="edit"
          variant="secondary"
          className="btn-sm"
          aria-label={`Edit ${serviceCategoryLabel(plan.serviceCategory)}`}
          onClick={() => setDialog({ kind: 'form', plan })}
        >
          Edit
        </Button>,
        <Button
          key="submit"
          className="btn-sm"
          aria-label={`Submit for sign-off, ${serviceCategoryLabel(plan.serviceCategory)}`}
          onClick={() => setDialog({ kind: 'submit', plan })}
        >
          Submit for sign-off
        </Button>,
      );
    }
    if (plan.status === 'PENDING_SIGNOFF' && canApprove) {
      buttons.push(
        <Button
          key="signoff"
          className="btn-sm"
          aria-label={`Record sign-off for ${serviceCategoryLabel(plan.serviceCategory)}`}
          onClick={() => setDialog({ kind: 'signoff', plan })}
        >
          Record sign-off
        </Button>,
      );
    }
    if (plan.status === 'APPROVED' && canApprove) {
      buttons.push(
        <Button
          key="publish"
          className="btn-sm"
          aria-label={`Publish ${serviceCategoryLabel(plan.serviceCategory)}`}
          onClick={() => setDialog({ kind: 'publish', plan })}
        >
          Publish
        </Button>,
      );
    }
    return buttons.length > 0 ? <>{buttons}</> : '—';
  }

  return (
    <>
      <p>
        Versioned rate cards. Each goes from draft to client sign-off to published, and a booking
        keeps the version it was priced with.
      </p>
      {anyPlaceholder ? (
        <PlaceholderBanner>
          Fares, waiting rules and surcharges marked here were made up for the local demo. They must
          come from the client (OQ-019). Do not ship these numbers.
        </PlaceholderBanner>
      ) : null}
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      {canManage ? (
        <p>
          <Button onClick={() => setDialog({ kind: 'form', plan: null })}>Start new draft</Button>
        </p>
      ) : null}

      <section aria-labelledby="tariff-working">
        <h2 id="tariff-working">Waiting for the next step</h2>
        {working.length === 0 ? (
          <p>No version is waiting. Start a draft to change the rates.</p>
        ) : (
          working.map((g) => (
            <div key={g.label}>
              <h3>Version {g.label}</h3>
              <p>
                Steps: {TARIFF_STEPS.map((s) => tariffStatusLabel(s)).join(' → ')}. A different
                finance person publishes what you prepared.
              </p>
              <VersionTable label={g.label} plans={g.plans} actions={nextStep} />
            </div>
          ))
        )}
      </section>

      <section aria-labelledby="tariff-published">
        <h2 id="tariff-published">Published</h2>
        {published.length === 0 ? (
          <p>Nothing is published. Estimates and invoices need a published tariff.</p>
        ) : (
          published.map((g) => (
            <div key={g.label}>
              <h3>Version {g.label}</h3>
              <VersionTable label={g.label} plans={g.plans} />
            </div>
          ))
        )}
      </section>

      <PreviewCard plans={data.filter((p) => p.status !== 'RETIRED')} />

      <section aria-labelledby="tariff-history">
        <h2 id="tariff-history">Version history</h2>
        <DataTable caption="Every tariff plan and its status">
          <thead>
            <tr>
              <th scope="col">Version</th>
              <th scope="col">Category</th>
              <th scope="col">Effective</th>
              <th scope="col">Sign-off</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id}>
                <th scope="row">{p.versionLabel ?? p.name}</th>
                <td>{serviceCategoryLabel(p.serviceCategory)}</td>
                <td>{formatDate(p.effectiveFrom)}</td>
                <td>{p.signoffReference ?? '—'}</td>
                <td>
                  <StatusBadge tone={tariffStatusTone(p.status)}>
                    {tariffStatusLabel(p.status)}
                  </StatusBadge>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </section>

      {dialog?.kind === 'form' ? (
        <TariffFormDialog
          plan={dialog.plan}
          template={data.find((p) => p.status === 'ACTIVE') ?? data[0] ?? null}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      ) : null}
      {dialog?.kind === 'submit' ? (
        <FormDialog
          open
          title="Submit for sign-off"
          submitLabel="Submit for sign-off"
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            unwrap(
              await api.POST('/api/v1/finance/tariffs/{id}/submit', {
                params: { path: { id: dialog.plan.id } },
                body: {},
              }),
            );
            done('Submitted. The values are frozen until the client’s sign-off is recorded.');
          }}
        >
          <p>
            After submitting, {serviceCategoryLabel(dialog.plan.serviceCategory)} can no longer be
            edited. Record the client’s sign-off next.
          </p>
        </FormDialog>
      ) : null}
      {dialog?.kind === 'signoff' ? (
        <SignOffDialog plan={dialog.plan} onClose={() => setDialog(null)} onDone={done} />
      ) : null}
      {dialog?.kind === 'publish' ? (
        <FormDialog
          open
          title="Publish this tariff"
          submitLabel="Publish"
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            unwrap(
              await api.POST('/api/v1/finance/tariffs/{id}/activate', {
                params: { path: { id: dialog.plan.id } },
              }),
            );
            done('Published. New estimates use these rates; the plan it replaces is retired.');
          }}
        >
          <p>
            {serviceCategoryLabel(dialog.plan.serviceCategory)} version{' '}
            {dialog.plan.versionLabel ?? dialog.plan.name} takes effect now
            {dialog.plan.effectiveFrom
              ? ` (signed off for ${formatDate(dialog.plan.effectiveFrom)})`
              : ''}
            . The sign-off reference {dialog.plan.signoffReference ?? ''} is saved in the audit log.
            Someone other than the person who prepared it must publish.
          </p>
        </FormDialog>
      ) : null}
    </>
  );
}

function SignOffDialog({
  plan,
  onClose,
  onDone,
}: {
  plan: Plan;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  const [reference, setReference] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  return (
    <FormDialog
      open
      title="Record the client’s sign-off"
      submitLabel="Record sign-off"
      canSubmit={reference.trim().length > 0 && effectiveFrom !== ''}
      onClose={onClose}
      onSubmit={async () => {
        unwrap(
          await api.POST('/api/v1/finance/tariffs/{id}/signoff', {
            params: { path: { id: plan.id } },
            body: { reference: reference.trim(), effectiveFrom },
          }),
        );
        onDone('Sign-off recorded. The tariff can be published from its effective date.');
      }}
    >
      <p>
        Only record a sign-off the client has given in writing. The reference is saved in the audit
        log as the reason.
      </p>
      <TextField
        label="Sign-off reference"
        hint="A mail, minute or document where the sign-off is recorded"
        value={reference}
        onChange={(e) => setReference(e.target.value)}
        required
      />
      <TextField
        label="Effective from"
        type="date"
        value={effectiveFrom}
        onChange={(e) => setEffectiveFrom(e.target.value)}
        required
      />
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------------------------

type Fields = {
  name: string;
  versionLabel: string;
  serviceCategory: string;
  baseFare: string;
  includedKm: string;
  perKm: string;
  waitingFreeMinutes: string;
  waitingPerMinute: string;
  categoryMultiplier: string;
  crewEquipmentCharge: string;
  nightSurchargePercent: string;
  taxPercent: string;
  roadFactor: string;
};

const rupees = (paise: number) => String(paise / 100);

function fieldsOf(plan: Plan | null, template: Plan | null): Fields {
  const from = plan ?? template;
  return {
    name: plan?.name ?? '',
    versionLabel: plan?.versionLabel ?? '',
    serviceCategory: plan?.serviceCategory ?? template?.serviceCategory ?? 'BLS',
    baseFare: from ? rupees(from.baseFarePaise) : '',
    includedKm: from ? String(from.includedKm) : '',
    perKm: from ? rupees(from.perKmPaise) : '',
    waitingFreeMinutes: from ? String(from.waitingFreeMinutes) : '',
    waitingPerMinute: from ? rupees(from.waitingPerMinutePaise) : '',
    categoryMultiplier: from ? String(from.categoryMultiplier) : '1',
    crewEquipmentCharge: from ? rupees(from.crewEquipmentChargePaise) : '0',
    nightSurchargePercent: from ? String(from.nightSurchargePercent) : '0',
    taxPercent: from ? String(from.taxPercent) : '',
    roadFactor: from ? String(from.roadFactor) : '1.3',
  };
}

/** Create a draft (optionally starting from the published rates) or edit an existing draft. */
function TariffFormDialog({
  plan,
  template,
  onClose,
  onDone,
}: {
  plan: Plan | null;
  template: Plan | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  const [f, setF] = useState<Fields>(() => fieldsOf(plan, template));
  const set = (patch: Partial<Fields>) => setF((current) => ({ ...current, ...patch }));

  const money = {
    baseFarePaise: rupeesToPaise(f.baseFare),
    perKmPaise: rupeesToPaise(f.perKm),
    waitingPerMinutePaise: rupeesToPaise(f.waitingPerMinute),
    crewEquipmentChargePaise: rupeesToPaise(f.crewEquipmentCharge),
  };
  const numbers = {
    includedKm: Number(f.includedKm),
    waitingFreeMinutes: Number(f.waitingFreeMinutes),
    categoryMultiplier: Number(f.categoryMultiplier),
    nightSurchargePercent: Number(f.nightSurchargePercent),
    taxPercent: Number(f.taxPercent),
    roadFactor: Number(f.roadFactor),
  };
  const numberTexts = [
    f.includedKm,
    f.waitingFreeMinutes,
    f.categoryMultiplier,
    f.nightSurchargePercent,
    f.taxPercent,
    f.roadFactor,
  ];
  const valid =
    f.name.trim().length > 0 &&
    Object.values(money).every((v) => v !== null) &&
    numberTexts.every((t) => t.trim() !== '') &&
    Object.values(numbers).every((v) => Number.isFinite(v) && v >= 0);

  const rupeeField = (label: string, key: keyof Fields) => (
    <TextField
      label={`${label} (₹)`}
      inputMode="decimal"
      value={f[key]}
      error={
        f[key] !== '' && rupeesToPaise(f[key]) === null
          ? 'Enter an amount such as 500 or 12.50'
          : undefined
      }
      onChange={(e) => set({ [key]: e.target.value })}
      required
    />
  );
  const numberField = (label: string, key: keyof Fields, hint?: string) => (
    <TextField
      label={label}
      inputMode="decimal"
      hint={hint}
      value={f[key]}
      onChange={(e) => set({ [key]: e.target.value })}
      required
    />
  );

  return (
    <FormDialog
      open
      title={plan ? 'Edit draft tariff' : 'Start a new draft'}
      submitLabel={plan ? 'Save draft' : 'Create draft'}
      canSubmit={valid}
      onClose={onClose}
      onSubmit={async () => {
        const body = {
          name: f.name.trim(),
          ...(f.versionLabel.trim() ? { versionLabel: f.versionLabel.trim() } : {}),
          serviceCategory: f.serviceCategory,
          baseFarePaise: money.baseFarePaise as number,
          perKmPaise: money.perKmPaise as number,
          waitingPerMinutePaise: money.waitingPerMinutePaise as number,
          crewEquipmentChargePaise: money.crewEquipmentChargePaise as number,
          ...numbers,
        };
        if (plan) {
          unwrap(
            await api.PUT('/api/v1/finance/tariffs/{id}', {
              params: { path: { id: plan.id } },
              body,
            }),
          );
          onDone('Draft saved.');
        } else {
          unwrap(await api.POST('/api/v1/finance/tariffs', { body }));
          onDone('Draft created. Submit it for sign-off when the values are checked.');
        }
      }}
    >
      {!plan && template ? (
        <p>
          The values start from the {tariffStatusLabel(template.status).toLowerCase()} plan; change
          what differs.
        </p>
      ) : null}
      <TextField
        label="Plan name"
        value={f.name}
        onChange={(e) => set({ name: e.target.value })}
        required
      />
      <TextField
        label="Version label"
        hint="Plans with the same label are one version of the rate card, for example FY2027-v1"
        value={f.versionLabel}
        onChange={(e) => set({ versionLabel: e.target.value })}
      />
      <div className="field">
        <label htmlFor="tariff-category">Service category</label>
        <select
          id="tariff-category"
          value={f.serviceCategory}
          disabled={plan !== null}
          onChange={(e) => set({ serviceCategory: e.target.value })}
        >
          {Object.entries(SERVICE_CATEGORY_LABEL).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {rupeeField('Base fare', 'baseFare')}
      {numberField('Kilometres included in the base fare', 'includedKm')}
      {rupeeField('Per km after that', 'perKm')}
      {numberField('Free waiting (minutes)', 'waitingFreeMinutes')}
      {rupeeField('Waiting, per minute after that', 'waitingPerMinute')}
      {numberField('Category multiplier', 'categoryMultiplier', 'For example 1 or 1.5')}
      {rupeeField('Crew and equipment charge', 'crewEquipmentCharge')}
      {numberField('Night surcharge (%)', 'nightSurchargePercent')}
      {numberField(
        'Tax (%)',
        'taxPercent',
        'Tax treatment needs client and tax-professional sign-off (OQ-022)',
      )}
      {numberField(
        'Road factor',
        'roadFactor',
        'Straight-line distance times this when only an estimate is possible',
      )}
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------------------------

/** What a trip would cost on a chosen plan; the backend runs the same calculator as real quotes. */
function PreviewCard({ plans }: { plans: Plan[] }) {
  const { api } = useSession();
  const [planId, setPlanId] = useState('');
  const [distance, setDistance] = useState('9');
  const [waiting, setWaiting] = useState('0');
  const [night, setNight] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<components['schemas']['TariffPreviewResponse'] | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = planId || plans[0]?.id || '';
  const km = Number(distance);
  const minutes = Number(waiting);
  const valid =
    chosen !== '' && Number.isFinite(km) && km >= 0 && Number.isInteger(minutes) && minutes >= 0;

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(
        unwrap(
          await api.POST('/api/v1/finance/tariffs/{id}/preview', {
            params: { path: { id: chosen } },
            body: { distanceKm: km, waitingMinutes: minutes, night },
          }),
        ),
      );
    } catch (e) {
      setResult(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (plans.length === 0) return null;
  return (
    <section aria-labelledby="tariff-preview">
      <h2 id="tariff-preview">Estimate preview</h2>
      <p>Try a trip on any plan that is not retired, before it is published.</p>
      <div className="field">
        <label htmlFor="preview-plan">Plan</label>
        <select id="preview-plan" value={chosen} onChange={(e) => setPlanId(e.target.value)}>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.versionLabel ?? p.name} · {serviceCategoryLabel(p.serviceCategory)} ·{' '}
              {tariffStatusLabel(p.status)}
            </option>
          ))}
        </select>
      </div>
      <TextField
        label="Distance (km)"
        inputMode="decimal"
        value={distance}
        onChange={(e) => setDistance(e.target.value)}
      />
      <TextField
        label="Waiting (minutes)"
        inputMode="numeric"
        value={waiting}
        onChange={(e) => setWaiting(e.target.value)}
      />
      <div className="field">
        <label>
          <input type="checkbox" checked={night} onChange={(e) => setNight(e.target.checked)} />{' '}
          Price as a night trip
        </label>
      </div>
      <p>
        <Button onClick={() => void run()} disabled={busy || !valid}>
          {busy ? 'Calculating…' : 'Calculate'}
        </Button>
      </p>
      <ErrorNotice error={error} />
      {result ? (
        <DataTable caption="Preview of the fare">
          <thead>
            <tr>
              <th scope="col">Line</th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody>
            {result.lines.map((l) => (
              <tr key={`${l.code}-${l.description}`}>
                <th scope="row">{l.description}</th>
                <td>{formatMoney(l.amountPaise)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row">Tax</th>
              <td>{formatMoney(result.taxPaise)}</td>
            </tr>
            <tr>
              <th scope="row">Total</th>
              <td>
                <strong>{formatMoney(result.totalPaise)}</strong>
              </td>
            </tr>
          </tbody>
        </DataTable>
      ) : null}
    </section>
  );
}
