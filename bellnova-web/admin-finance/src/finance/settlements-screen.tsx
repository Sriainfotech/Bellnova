'use client';

import {
  Button,
  DataTable,
  Notice,
  StandInBanner,
  StatGrid,
  StatTile,
  StatusBadge,
  TextField,
} from '@bellnova/ui';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { Pager } from '@/compliance/parts';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { FormDialog } from '@/ui/form-dialog';
import { ReasonDialog } from '@/ui/reason-dialog';
import { useResource } from '@/ui/use-resource';
import { formatMoney, signedRupeesToPaise } from './labels';
import { newIdempotencyKey } from './parts';
import {
  batchStateLabel,
  batchStateTone,
  CYCLE_STEPS,
  cycleNextStep,
  cycleStatusLabel,
  cycleStatusTone,
  formatDay,
  payoutModeLabel,
} from './settlement-labels';

type CycleDetail = components['schemas']['SettlementCycleDetail'];
type Batch = components['schemas']['SettlementBatchLine'];
type Skipped = components['schemas']['SkippedPartner'];
type Dialog =
  | { kind: 'open' }
  | { kind: 'approve' }
  | { kind: 'pay' }
  | { kind: 'hold'; batch: Batch }
  | { kind: 'adjust'; batch: Batch }
  | null;

/**
 * F-07: settlement cycles. Finance opens a cycle for a period, calculates one batch per partner, holds or
 * adjusts batches (each with a reason), a second person approves, and the payout goes through the bank
 * adapter. Every amount and every rule (who may approve, what a hold does) comes from the backend.
 */
export function SettlementsScreen() {
  const { api, can } = useSession();
  const canManage = can('platform.finance.manage');
  const canApprove = can('platform.finance.approve');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Skipped[]>([]);
  const [actionError, setActionError] = useState<unknown>(null);
  const [statementFor, setStatementFor] = useState<{ id: string; name: string } | null>(null);

  const fetchCycles = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/settlement-cycles', {
          params: { query: { page, pageSize: 10 } },
        }),
      ),
    [api, page],
  );
  const cycles = useResource(fetchCycles);

  const fetchDetail = useCallback(async () => {
    if (!selected) return null;
    return unwrap(
      await api.GET('/api/v1/finance/settlement-cycles/{id}', {
        params: { path: { id: selected } },
      }),
    );
  }, [api, selected]);
  const detail = useResource(fetchDetail);
  const cycle = detail.data;

  function reloadAll() {
    cycles.reload();
    detail.reload();
  }

  async function calculate(id: string) {
    setActionError(null);
    try {
      const result = unwrap(
        await api.POST('/api/v1/finance/settlement-cycles/{id}/calculate', {
          params: { path: { id } },
        }),
      );
      setSkipped(result.skipped);
      setNotice(
        result.createdBatches === 0
          ? 'Nothing new to add: every partner who is owed money already has a batch.'
          : `Calculated: ${result.createdBatches} batch${result.createdBatches === 1 ? '' : 'es'} created.`,
      );
      reloadAll();
    } catch (error) {
      setActionError(error);
    }
  }

  return (
    <>
      <p>
        A settlement cycle pays partners what the ledger says they are owed for a period. Nothing
        here is paid until a second finance person has approved it.
      </p>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={cycles.error} />
      {canManage ? (
        <p>
          <Button onClick={() => setDialog({ kind: 'open' })}>Open a cycle</Button>
        </p>
      ) : null}

      {cycles.data ? (
        <section aria-labelledby="cycles-heading">
          <h2 id="cycles-heading">Cycles</h2>
          <DataTable caption="Settlement cycles, newest first">
            <thead>
              <tr>
                <th scope="col">Period</th>
                <th scope="col">Payout date</th>
                <th scope="col">Status</th>
                <th scope="col">Partners</th>
                <th scope="col">To pay</th>
                <th scope="col">Open</th>
              </tr>
            </thead>
            <tbody>
              {cycles.data.items.length === 0 ? (
                <EmptyRow colSpan={6} title="No cycle has been opened yet.">
                  You open a cycle yourself, with its start, end and payout dates. It then adds up
                  each partner’s paid, completed bookings. With no bookings there is nothing to
                  settle.
                </EmptyRow>
              ) : (
                cycles.data.items.map((c) => (
                  <tr key={c.id} aria-current={c.id === selected ? 'true' : undefined}>
                    <th scope="row">
                      {formatDay(c.periodStart)} to {formatDay(c.periodEnd)}
                    </th>
                    <td>{formatDay(c.payoutDate)}</td>
                    <td>
                      <StatusBadge tone={cycleStatusTone(c.status)}>
                        {cycleStatusLabel(c.status)}
                      </StatusBadge>
                    </td>
                    <td>
                      {c.batchCount}
                      {c.heldCount > 0 ? ` (${c.heldCount} on hold)` : ''}
                    </td>
                    <td>{formatMoney(c.payoutPaise)}</td>
                    <td>
                      <Button
                        variant="secondary"
                        className="btn-sm"
                        aria-label={`View cycle ${formatDay(c.periodStart)} to ${formatDay(c.periodEnd)}`}
                        onClick={() => {
                          setSelected(c.id);
                          setSkipped([]);
                          setNotice(null);
                          setActionError(null);
                        }}
                      >
                        View cycle
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <Pager
            page={cycles.data.page}
            pageSize={cycles.data.pageSize}
            total={cycles.data.total}
            noun="cycles"
            onPage={setPage}
          />
        </section>
      ) : cycles.error ? null : (
        <p role="status">Loading the cycles…</p>
      )}

      <ErrorNotice error={detail.error} />
      {cycle ? (
        <CycleDetailView
          cycle={cycle}
          canManage={canManage}
          canApprove={canApprove}
          skipped={skipped}
          actionError={actionError}
          onCalculate={() => void calculate(cycle.id)}
          onDialog={setDialog}
          onStatement={(batch) =>
            setStatementFor({ id: batch.organizationId, name: batch.organizationName })
          }
        />
      ) : null}
      {cycle && statementFor ? (
        <StatementPanel
          key={`${statementFor.id}-${cycle.status}-${cycle.payoutPaise}`}
          partner={statementFor}
          onClose={() => setStatementFor(null)}
        />
      ) : null}

      {dialog?.kind === 'open' ? (
        <OpenCycleDialog
          onClose={() => setDialog(null)}
          onDone={(created) => {
            setNotice('Cycle opened. Calculate it to create the partner batches.');
            setSelected(created.id);
            setSkipped([]);
            cycles.reload();
          }}
        />
      ) : null}
      {dialog?.kind === 'approve' && cycle ? (
        <ApproveDialog
          cycle={cycle}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setNotice(message);
            reloadAll();
          }}
        />
      ) : null}
      {dialog?.kind === 'pay' && cycle ? (
        <PayDialog
          cycle={cycle}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setNotice(message);
            reloadAll();
          }}
        />
      ) : null}
      {dialog?.kind === 'hold' ? (
        <ReasonDialog
          open
          title={dialog.batch.held ? 'Release this batch' : 'Put this batch on hold'}
          confirmLabel={dialog.batch.held ? 'Release' : 'Put on hold'}
          danger={!dialog.batch.held}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            unwrap(
              await api.POST('/api/v1/finance/settlements/{batchId}/hold', {
                params: { path: { batchId: dialog.batch.id } },
                body: { held: !dialog.batch.held, reason },
              }),
            );
            setNotice(
              dialog.batch.held
                ? `${dialog.batch.organizationName} is released and will be included in approval and payout.`
                : `${dialog.batch.organizationName} is on hold and will be left out of approval and payout.`,
            );
            reloadAll();
          }}
        >
          <p>
            {dialog.batch.organizationName}: {formatMoney(dialog.batch.payoutPaise)}.{' '}
            {dialog.batch.held
              ? `It is on hold because: ${dialog.batch.holdReason ?? 'no reason recorded'}.`
              : 'A batch on hold is left out when the cycle is approved and paid.'}
          </p>
        </ReasonDialog>
      ) : null}
      {dialog?.kind === 'adjust' ? (
        <AdjustDialog
          batch={dialog.batch}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setNotice(message);
            reloadAll();
          }}
        />
      ) : null}
    </>
  );
}

function CycleDetailView({
  cycle,
  canManage,
  canApprove,
  skipped,
  actionError,
  onCalculate,
  onDialog,
  onStatement,
}: {
  cycle: CycleDetail;
  canManage: boolean;
  canApprove: boolean;
  skipped: Skipped[];
  actionError: unknown;
  onCalculate: () => void;
  onDialog: (d: Dialog) => void;
  onStatement: (batch: Batch) => void;
}) {
  const stepIndex = CYCLE_STEPS.indexOf(cycle.status as (typeof CYCLE_STEPS)[number]);
  const mock = cycle.payoutAdapterMode === 'mock';
  return (
    <section aria-labelledby="cycle-detail-heading">
      <h2 id="cycle-detail-heading">
        Cycle {formatDay(cycle.periodStart)} to {formatDay(cycle.periodEnd)}
      </h2>
      <p>
        Steps: {CYCLE_STEPS.map((step) => cycleStatusLabel(step)).join(' → ')}. This cycle is{' '}
        <StatusBadge tone={cycleStatusTone(cycle.status)}>
          {cycleStatusLabel(cycle.status)}
        </StatusBadge>{' '}
        (step {stepIndex + 1} of {CYCLE_STEPS.length}).
      </p>
      <p>{cycleNextStep(cycle.status)}</p>
      {cycle.payoutAdapterMode === 'not_configured' ? (
        <Notice kind="warning" role="status">
          {payoutModeLabel(cycle.payoutAdapterMode)}. A cycle can be calculated and approved here,
          but not paid until a bank is set up.
        </Notice>
      ) : (
        <StandInBanner enabled={mock}>
          {payoutModeLabel('mock')}: paying a cycle here only changes records in this system. No
          real money moves.
        </StandInBanner>
      )}

      <StatGrid>
        <StatTile label="Payout date" value={formatDay(cycle.payoutDate)} />
        <StatTile label="Partners" value={cycle.batchCount} hint={`${cycle.heldCount} on hold`} />
        <StatTile label="Owed for the period" value={formatMoney(cycle.totalPayablePaise)} />
        <StatTile label="Adjustments" value={formatMoney(cycle.adjustmentPaise)} />
        <StatTile label="To pay" value={formatMoney(cycle.payoutPaise)} />
        {cycle.bankReference ? (
          <StatTile
            label="Bank reference"
            value={cycle.bankReference}
            hint={cycle.bankAdapter ?? undefined}
          />
        ) : null}
      </StatGrid>

      <ErrorNotice error={actionError} />
      <p>
        {canManage && (cycle.status === 'OPEN' || cycle.status === 'CALCULATED') ? (
          <Button variant="secondary" onClick={onCalculate}>
            {cycle.status === 'OPEN' ? 'Calculate' : 'Calculate again'}
          </Button>
        ) : null}{' '}
        {canApprove && cycle.status === 'CALCULATED' ? (
          <Button onClick={() => onDialog({ kind: 'approve' })}>Approve the cycle</Button>
        ) : null}{' '}
        {canManage && cycle.status === 'APPROVED' ? (
          <Button onClick={() => onDialog({ kind: 'pay' })}>Send the payout</Button>
        ) : null}
      </p>
      {cycle.status === 'CALCULATED' ? (
        <p>
          <small>
            The person who calculated a cycle cannot approve it. Ask a second finance person.
          </small>
        </p>
      ) : null}

      {skipped.length > 0 ? (
        <Notice kind="info" role="status">
          <strong>No batch for:</strong>{' '}
          {skipped.map((s) => `${s.organizationName} (${s.reason})`).join('; ')}
        </Notice>
      ) : null}

      <DataTable caption="Partner batches in this cycle">
        <thead>
          <tr>
            <th scope="col">Partner</th>
            <th scope="col">Trips</th>
            <th scope="col">Owed</th>
            <th scope="col">Adjustment</th>
            <th scope="col">To pay</th>
            <th scope="col">State</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {cycle.batches.length === 0 ? (
            <tr>
              <td colSpan={7}>
                {cycle.status === 'OPEN'
                  ? 'Calculate the cycle to see the partners who are owed money.'
                  : 'No partner was owed money for this period.'}
              </td>
            </tr>
          ) : (
            cycle.batches.map((b) => (
              <tr key={b.id}>
                <th scope="row">{b.organizationName}</th>
                <td>{b.entryCount}</td>
                <td>{formatMoney(b.totalPayablePaise)}</td>
                <td>
                  {b.adjustmentPaise === 0 ? '—' : formatMoney(b.adjustmentPaise)}
                  {b.adjustments.length > 0 ? (
                    <small>
                      {' '}
                      (
                      {b.adjustments
                        .map((a) => `${formatMoney(a.amountPaise)}: ${a.reason}`)
                        .join('; ')}
                      )
                    </small>
                  ) : null}
                </td>
                <td>{formatMoney(b.payoutPaise)}</td>
                <td>
                  <StatusBadge tone={batchStateTone(b.status, b.held)}>
                    {batchStateLabel(b.status, b.held)}
                  </StatusBadge>
                  {b.held && b.status !== 'PAID' && b.holdReason ? (
                    <small> {b.holdReason}</small>
                  ) : null}
                  {b.payoutReference ? <small> Ref {b.payoutReference}</small> : null}
                </td>
                <td>
                  <Button
                    variant="secondary"
                    className="btn-sm"
                    aria-label={`Statement ${b.organizationName}`}
                    onClick={() => onStatement(b)}
                  >
                    Statement
                  </Button>{' '}
                  {canManage && b.status !== 'PAID' ? (
                    <>
                      <Button
                        variant="secondary"
                        className="btn-sm"
                        aria-label={`${b.held ? 'Release' : 'Hold'} ${b.organizationName}`}
                        onClick={() => onDialog({ kind: 'hold', batch: b })}
                      >
                        {b.held ? 'Release' : 'Hold'}
                      </Button>{' '}
                      {b.status === 'DRAFT' ? (
                        <Button
                          variant="secondary"
                          className="btn-sm"
                          aria-label={`Adjust ${b.organizationName}`}
                          onClick={() => onDialog({ kind: 'adjust', batch: b })}
                        >
                          Adjust
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </DataTable>
    </section>
  );
}

/** What the partner sees (E5.11, the same data as the Fleet Portal's statement): balance, batches, adjustments. */
function StatementPanel({
  partner,
  onClose,
}: {
  partner: { id: string; name: string };
  onClose: () => void;
}) {
  const { api } = useSession();
  const fetchStatement = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/finance/partners/{organizationId}/statement', {
          params: { path: { organizationId: partner.id } },
        }),
      ),
    [api, partner.id],
  );
  const statement = useResource(fetchStatement);
  const data = statement.data;
  return (
    <section aria-labelledby="statement-heading">
      <h3 id="statement-heading">Partner statement: {partner.name}</h3>
      <ErrorNotice error={statement.error} />
      {data ? (
        <>
          <p>
            Still owed to the partner by the ledger:{' '}
            <strong>{formatMoney(data.balancePaise)}</strong>. {data.unsettled.length} entr
            {data.unsettled.length === 1 ? 'y' : 'ies'} not yet in a batch.
          </p>
          <DataTable caption={`Settlement batches on the statement of ${partner.name}`}>
            <thead>
              <tr>
                <th scope="col">Cut-off</th>
                <th scope="col">Status</th>
                <th scope="col">Owed</th>
                <th scope="col">Adjustment</th>
                <th scope="col">Paid or to pay</th>
                <th scope="col">Bank reference</th>
              </tr>
            </thead>
            <tbody>
              {data.batches.length === 0 ? (
                <tr>
                  <td colSpan={6}>No batch yet.</td>
                </tr>
              ) : (
                data.batches.map((b) => (
                  <tr key={b.id}>
                    <th scope="row">{formatDay(b.cutoffDate)}</th>
                    <td>{batchStateLabel(b.status, b.held)}</td>
                    <td>{formatMoney(b.totalPayablePaise)}</td>
                    <td>{b.adjustmentPaise === 0 ? '—' : formatMoney(b.adjustmentPaise)}</td>
                    <td>{formatMoney(b.payoutPaise)}</td>
                    <td>{b.payoutReference ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
        </>
      ) : statement.error ? null : (
        <p role="status">Loading the statement…</p>
      )}
      <p>
        <Button variant="secondary" className="btn-sm" onClick={onClose}>
          Close statement
        </Button>
      </p>
    </section>
  );
}

function OpenCycleDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (cycle: CycleDetail) => void;
}) {
  const { api } = useSession();
  // Finance chooses every date: nothing is filled in for them.
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [payoutDate, setPayoutDate] = useState('');
  return (
    <FormDialog
      open
      title="Open a settlement cycle"
      submitLabel="Open cycle"
      canSubmit={periodStart !== '' && periodEnd !== '' && payoutDate !== ''}
      onClose={onClose}
      onSubmit={async () => {
        const created = unwrap(
          await api.POST('/api/v1/finance/settlement-cycles', {
            body: { periodStart, periodEnd, payoutDate },
          }),
        );
        onDone(created);
      }}
    >
      <p>
        Choose the period to pay for and the day you intend to pay. The period must have ended and
        cannot overlap another cycle.
      </p>
      <TextField
        label="Period starts"
        type="date"
        value={periodStart}
        onChange={(e) => setPeriodStart(e.target.value)}
        required
      />
      <TextField
        label="Period ends"
        type="date"
        value={periodEnd}
        onChange={(e) => setPeriodEnd(e.target.value)}
        required
      />
      <TextField
        label="Payout date"
        type="date"
        value={payoutDate}
        onChange={(e) => setPayoutDate(e.target.value)}
        hint="Not before the period ends."
        required
      />
    </FormDialog>
  );
}

function ApproveDialog({
  cycle,
  onClose,
  onDone,
}: {
  cycle: CycleDetail;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  // One key for this dialog: pressing the button again after an error repeats the SAME request.
  const [key] = useState(newIdempotencyKey);
  const [note, setNote] = useState('');
  const toApprove = cycle.batches.filter((b) => !b.held && b.status === 'DRAFT');
  return (
    <FormDialog
      open
      title="Approve this cycle"
      submitLabel="Approve the cycle"
      onClose={onClose}
      onSubmit={async () => {
        unwrap(
          await api.POST('/api/v1/finance/settlement-cycles/{id}/approve', {
            params: { path: { id: cycle.id }, header: { 'Idempotency-Key': key } },
            body: note.trim() ? { reason: note.trim() } : {},
          }),
        );
        onDone('Cycle approved. The payout can now be sent.');
      }}
    >
      <p>
        Approving {toApprove.length} batch{toApprove.length === 1 ? '' : 'es'} for{' '}
        {formatMoney(toApprove.reduce((sum, b) => sum + b.payoutPaise, 0))}. Batches on hold are
        left out. Adjustments become ledger entries now.
      </p>
      <TextField
        label="Note (optional)"
        hint="Saved in the audit log with your name."
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    </FormDialog>
  );
}

function PayDialog({
  cycle,
  onClose,
  onDone,
}: {
  cycle: CycleDetail;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  const [key] = useState(newIdempotencyKey);
  const [note, setNote] = useState('');
  const toPay = cycle.batches.filter((b) => !b.held && b.status === 'APPROVED');
  return (
    <FormDialog
      open
      title="Send the payout"
      submitLabel="Send the payout"
      onClose={onClose}
      onSubmit={async () => {
        const paid = unwrap(
          await api.POST('/api/v1/finance/settlement-cycles/{id}/paid', {
            params: { path: { id: cycle.id }, header: { 'Idempotency-Key': key } },
            body: note.trim() ? { reason: note.trim() } : {},
          }),
        );
        onDone(
          `Payout sent through ${payoutModeLabel(paid.payoutAdapterMode)}. Bank reference ${paid.bankReference ?? 'not given'}.`,
        );
      }}
    >
      <p>
        Paying {toPay.length} partner{toPay.length === 1 ? '' : 's'}:{' '}
        {formatMoney(toPay.reduce((sum, b) => sum + b.payoutPaise, 0))}. It goes out once, even if
        you press the button twice.{' '}
        {cycle.payoutAdapterMode === 'mock'
          ? 'This is a mock bank: no real money moves.'
          : cycle.payoutAdapterMode === 'not_configured'
            ? 'No bank is configured, so this will be refused.'
            : ''}
      </p>
      <TextField
        label="Note (optional)"
        hint="Saved in the audit log with your name."
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    </FormDialog>
  );
}

function AdjustDialog({
  batch,
  onClose,
  onDone,
}: {
  batch: Batch;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { api } = useSession();
  const [amount, setAmount] = useState('');
  const paise = signedRupeesToPaise(amount);
  return (
    <ReasonDialog
      open
      title={`Adjust ${batch.organizationName}`}
      confirmLabel="Add adjustment"
      onClose={onClose}
      onConfirm={async (reason) => {
        if (paise === null) throw new Error('invalid amount');
        unwrap(
          await api.POST('/api/v1/finance/settlements/{batchId}/adjustments', {
            params: { path: { batchId: batch.id } },
            body: { amountPaise: paise, reason },
          }),
        );
        onDone(`Adjustment of ${formatMoney(paise)} added for ${batch.organizationName}.`);
      }}
    >
      <p>
        The partner is owed {formatMoney(batch.totalPayablePaise)}. A positive adjustment pays them
        more; a negative one (use a minus sign) pays them less. It becomes ledger entries when the
        cycle is approved.
      </p>
      <TextField
        label="Amount (₹)"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        error={
          amount !== '' && paise === null ? 'Enter an amount such as -250 or 100.50' : undefined
        }
      />
    </ReasonDialog>
  );
}
