'use client';

import {
  Button,
  DataTable,
  DescriptionList,
  Notice,
  StatusBadge,
  TextArea,
  TextField,
} from '@bellnova/ui';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { formatDate, formatDateTime } from '@/compliance/labels';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { FormDialog } from '@/ui/form-dialog';
import { ReasonDialog } from '@/ui/reason-dialog';
import { useResource } from '@/ui/use-resource';
import {
  formatMoney,
  rupeesToPaise,
  serviceCategoryLabel,
  tariffStatusLabel,
  tariffStatusTone,
} from './labels';
import { PlaceholderBanner } from './parts';

type Setting = components['schemas']['FinanceSettingResponse'];
type Pending = components['schemas']['PendingChangeResponse'];

/** The cancellation rule in words; nothing is shown as a number until a person has signed one off. */
function ruleText(setting: Setting): string {
  if (!setting.inEffect || typeof setting.value !== 'object') {
    return 'Pending sign-off: no cancellation charge can be made yet';
  }
  const v = setting.value;
  const parts: string[] = [];
  if (v.percentOfEstimateBp)
    parts.push(`${(v.percentOfEstimateBp ?? 0) / 100}% of the estimated fare`);
  if (v.fixedPaise) parts.push(`${formatMoney(v.fixedPaise)} fixed`);
  const tax = v.taxPercent ? `, plus ${v.taxPercent}% tax on the charge` : '';
  return `${parts.join(' and ')}${tax}`;
}

/** F-03: the tax, fee and cancellation values that invoices and payment splits are built from. */
export function TaxFeesScreen() {
  const { api, can } = useSession();
  const [notice, setNotice] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);
  const [deciding, setDeciding] = useState<{
    item: Pending;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const fetchSettings = useCallback(
    async () => unwrap(await api.GET('/api/v1/finance/settings')),
    [api],
  );
  const { data, error, reload } = useResource(fetchSettings);

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? null : <p role="status">Loading tax and fee values…</p>}
      </>
    );
  }
  const canManage = can('platform.finance.manage');
  const canApprove = can('platform.finance.approve');
  const rule = data.settings.find((s) => s.key === 'CANCELLATION_FEE_RULE');

  return (
    <>
      <p>
        The rates invoices are built from. Tax comes with each tariff version, the platform fee with
        each partner’s agreement, and the cancellation rule is a setting that needs a second
        person’s approval.
      </p>
      {data.placeholders.length > 0 ? (
        <PlaceholderBanner>
          These values are not signed off by the client:{' '}
          {data.placeholders
            .map((p) => `${p.label}${p.openQuestion ? ` (${p.openQuestion})` : ''}`)
            .join('; ')}
          . GST treatment and the platform commission still need business and tax-professional
          sign-off.
        </PlaceholderBanner>
      ) : null}
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}

      <section aria-labelledby="tax-cancel">
        <h2 id="tax-cancel">Cancellation charge</h2>
        {rule ? (
          <DescriptionList
            items={[
              { term: 'Rule', description: ruleText(rule) },
              {
                term: 'Status',
                description: rule.inEffect ? (
                  <StatusBadge tone="success">Signed off</StatusBadge>
                ) : (
                  <StatusBadge tone="warning">Pending sign-off</StatusBadge>
                ),
              },
              ...(rule.openQuestion
                ? [{ term: 'Open question', description: rule.openQuestion }]
                : []),
            ]}
          />
        ) : null}
        {canManage ? (
          <p>
            <Button variant="secondary" onClick={() => setProposing(true)}>
              Propose change
            </Button>
          </p>
        ) : null}
        {data.pendingChanges.length > 0 ? (
          <>
            <h3>Waiting for a decision</h3>
            <DataTable caption="Finance setting changes waiting for a second person">
              <thead>
                <tr>
                  <th scope="col">Setting</th>
                  <th scope="col">Proposed value</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Sign-off</th>
                  <th scope="col">Proposed</th>
                  <th scope="col">Decide</th>
                </tr>
              </thead>
              <tbody>
                {data.pendingChanges.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">{p.label}</th>
                    <td>
                      {p.value.percentOfEstimateBp
                        ? `${p.value.percentOfEstimateBp / 100}% of estimate`
                        : ''}
                      {p.value.percentOfEstimateBp && p.value.fixedPaise ? ' + ' : ''}
                      {p.value.fixedPaise ? `${formatMoney(p.value.fixedPaise)} fixed` : ''}
                      {p.value.taxPercent ? `, ${p.value.taxPercent}% tax` : ''}
                    </td>
                    <td>{p.reason}</td>
                    <td>{p.signOffReference}</td>
                    <td>{formatDateTime(p.proposedAt)}</td>
                    <td>
                      {canApprove ? (
                        <>
                          <Button
                            className="btn-sm"
                            onClick={() => setDeciding({ item: p, decision: 'APPROVE' })}
                          >
                            Approve
                          </Button>{' '}
                          <Button
                            variant="secondary"
                            className="btn-sm"
                            onClick={() => setDeciding({ item: p, decision: 'REJECT' })}
                          >
                            Reject
                          </Button>
                        </>
                      ) : (
                        'Needs a person who can approve'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </>
        ) : null}
      </section>

      <section aria-labelledby="tax-plan">
        <h2 id="tax-plan">Tax on fares</h2>
        <DataTable caption="Tax percentage of each tariff plan">
          <thead>
            <tr>
              <th scope="col">Plan</th>
              <th scope="col">Category</th>
              <th scope="col">Version</th>
              <th scope="col">Status</th>
              <th scope="col">Tax</th>
            </tr>
          </thead>
          <tbody>
            {data.planTax.length === 0 ? (
              <tr>
                <td colSpan={5}>No tariff plans yet. Add one on the Tariffs page.</td>
              </tr>
            ) : (
              data.planTax.map((p) => (
                <tr key={p.planId}>
                  <th scope="row">{p.name}</th>
                  <td>{serviceCategoryLabel(p.serviceCategory)}</td>
                  <td>{p.versionLabel ?? '—'}</td>
                  <td>
                    <StatusBadge tone={tariffStatusTone(p.status)}>
                      {tariffStatusLabel(p.status)}
                    </StatusBadge>
                  </td>
                  <td>
                    {p.taxPercent}%{' '}
                    {p.isPlaceholder ? <StatusBadge tone="warning">Placeholder</StatusBadge> : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>

      <section aria-labelledby="tax-agreements">
        <h2 id="tax-agreements">Platform fee by partner</h2>
        <DataTable caption="Platform fee in each partner's agreement">
          <thead>
            <tr>
              <th scope="col">Partner</th>
              <th scope="col">Fee</th>
              <th scope="col">Payout</th>
              <th scope="col">Effective from</th>
            </tr>
          </thead>
          <tbody>
            {data.agreements.length === 0 ? (
              <EmptyRow colSpan={4} title="No partners yet.">
                The platform fee is set per partner, so a partner must exist first (see Partner
                organisations).
              </EmptyRow>
            ) : (
              data.agreements.map((a) => (
                <tr key={a.organizationId}>
                  <th scope="row">{a.organizationName}</th>
                  <td>
                    {a.platformFeePercent === null ? (
                      'No agreement yet'
                    ) : (
                      <>
                        {a.platformFeePercent}%
                        {a.platformFeeFixedPaise
                          ? ` + ${formatMoney(a.platformFeeFixedPaise)}`
                          : ''}{' '}
                        {a.isPlaceholder ? (
                          <StatusBadge tone="warning">Placeholder</StatusBadge>
                        ) : null}
                      </>
                    )}
                  </td>
                  <td>
                    {a.settlementCycle === 'WEEKLY'
                      ? 'Weekly'
                      : a.settlementCycle
                        ? `${a.settlementDelayDays ?? 0} days after the trip`
                        : '—'}
                  </td>
                  <td>{formatDate(a.effectiveFrom)}</td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>

      <section aria-labelledby="tax-fixed">
        <h2 id="tax-fixed">Fixed by decision</h2>
        <DescriptionList
          items={data.fixed.map((f) => ({
            term: f.label,
            description: (
              <>
                {f.value} <small>({f.note})</small>
              </>
            ),
          }))}
        />
      </section>

      {proposing ? (
        <ProposeRuleDialog
          onClose={() => setProposing(false)}
          onDone={() => {
            setNotice('Change sent for approval. It applies once a second person approves it.');
            reload();
          }}
        />
      ) : null}
      {deciding ? (
        <ReasonDialog
          open
          title={deciding.decision === 'APPROVE' ? 'Approve this change' : 'Reject this change'}
          confirmLabel={deciding.decision === 'APPROVE' ? 'Approve' : 'Reject'}
          danger={deciding.decision === 'REJECT'}
          onClose={() => setDeciding(null)}
          onConfirm={async (reason) => {
            unwrap(
              await api.POST('/api/v1/config/change-requests/{id}/decision', {
                params: { path: { id: deciding.item.id } },
                body: { decision: deciding.decision, reason },
              }),
            );
            setNotice(
              deciding.decision === 'APPROVE'
                ? 'Change approved. The cancellation rule is now in effect.'
                : 'Change rejected. The rule is unchanged.',
            );
            reload();
          }}
        >
          <p>
            Sign-off reference: {deciding.item.signOffReference}. Reason given: “
            {deciding.item.reason}”.
          </p>
        </ReasonDialog>
      ) : null}
    </>
  );
}

function ProposeRuleDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { api } = useSession();
  const [percent, setPercent] = useState('');
  const [fixed, setFixed] = useState('');
  const [tax, setTax] = useState('0');
  const [signOff, setSignOff] = useState('');
  const [reason, setReason] = useState('');

  const percentBp = percent.trim() === '' ? 0 : Math.round(Number(percent) * 100);
  const fixedPaise = fixed.trim() === '' ? 0 : rupeesToPaise(fixed);
  const taxPercent = tax.trim() === '' ? 0 : Number(tax);
  const valid =
    Number.isFinite(percentBp) &&
    percentBp >= 0 &&
    fixedPaise !== null &&
    Number.isFinite(taxPercent) &&
    taxPercent >= 0 &&
    signOff.trim().length > 0 &&
    reason.trim().length >= 3;

  return (
    <FormDialog
      open
      title="Propose a cancellation charge rule"
      submitLabel="Send for approval"
      canSubmit={valid}
      onClose={onClose}
      onSubmit={async () => {
        unwrap(
          await api.POST('/api/v1/config/change-requests', {
            body: {
              target: 'SETTING',
              action: 'UPDATE',
              payload: {
                key: 'CANCELLATION_FEE_RULE',
                value: {
                  percentOfEstimateBp: percentBp,
                  fixedPaise: fixedPaise ?? 0,
                  taxPercent,
                },
              },
              reason: reason.trim(),
              signOffReference: signOff.trim(),
            },
          }),
        );
        onDone();
      }}
    >
      <p>
        Enter only what the client signed off. A second finance person must approve it before any
        cancellation can be charged.
      </p>
      <TextField
        label="Percent of the estimated fare (%)"
        inputMode="decimal"
        hint="Leave empty for none"
        value={percent}
        onChange={(e) => setPercent(e.target.value)}
      />
      <TextField
        label="Fixed charge (₹)"
        inputMode="decimal"
        hint="Leave empty for none"
        value={fixed}
        onChange={(e) => setFixed(e.target.value)}
      />
      <TextField
        label="Tax on the charge (%)"
        inputMode="decimal"
        value={tax}
        onChange={(e) => setTax(e.target.value)}
      />
      <TextField
        label="Sign-off reference"
        hint="Where the client’s written sign-off is recorded"
        value={signOff}
        onChange={(e) => setSignOff(e.target.value)}
        required
      />
      <TextArea
        label="Reason"
        hint="Saved in the audit log with your name."
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        required
      />
    </FormDialog>
  );
}
