import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import { ActionIdempotencyService } from '../dispatch/action-idempotency.service';
import { todayIn } from '../fleet/compliance-rules';
import { BANK_PAYOUT, PayoutError, type BankPayoutAdapter } from './adapters/bank-payout.adapter';
import { PayoutCycle, SettlementBatch } from './billing.entities';
import type {
  CalculateCycleResponse,
  OpenCycleDto,
  SettlementAdjustmentRow,
  SettlementBatchLine,
  SettlementCycleDetail,
  SettlementCyclePage,
  SettlementCycleSummary,
  SkippedPartner,
} from './dto/settlement.dto';
import {
  approvableBatches,
  approvalDecision,
  autoHoldReason,
  cycleDatesProblem,
  cycleRefusal,
  FOUR_EYES_MESSAGE,
  payableBatches,
  payoutOf,
} from './settlement-rules';
import { SettlementsService } from './settlements.service';

interface CycleRow {
  id: string;
  period_start: string;
  period_end: string;
  payout_date: string;
  status: string;
  calculated_at: Date | null;
  approved_at: Date | null;
  paid_at: Date | null;
  bank_reference: string | null;
  bank_adapter: string | null;
  calculated_by: string | null;
  approved_by: string | null;
  batch_count: string;
  held_count: string;
  total_payable: string;
  adjustment: string;
}

const iso = (value: Date | null): string | null => (value ? new Date(value).toISOString() : null);

/**
 * Settlement cycles (E5.01 to E5.03, E5.07, E5.09, D-21): finance opens a cycle for a period, calculates one
 * DRAFT batch per partner (through SettlementsService.createBatch), a second person approves, and the payout
 * goes through the bank payout adapter. Held batches are left out of approval and payout (P5-D5).
 */
@Injectable()
export class SettlementCyclesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    @Inject(BANK_PAYOUT) private readonly bank: BankPayoutAdapter | null,
    private readonly settlements: SettlementsService,
    private readonly audit: AuditService,
    private readonly idempotency: ActionIdempotencyService,
  ) {}

  private get timeZone(): string {
    return this.config.get('COMPLIANCE_TIMEZONE', { infer: true });
  }

  private get makerChecker(): boolean {
    return this.config.get('MAKER_CHECKER_ENABLED', { infer: true });
  }

  get payoutAdapterMode(): string {
    if (!this.bank) return 'not_configured';
    return this.bank.isMock ? 'mock' : 'live';
  }

  // --- Reads ----------------------------------------------------------------------------------

  async list(page: number, pageSize: number, status?: string): Promise<SettlementCyclePage> {
    const where = status ? 'WHERE c.status = $1' : '';
    const params: unknown[] = status ? [status] : [];
    const [{ total }] = await this.dataSource.query<{ total: string }[]>(
      `SELECT count(*)::text AS total FROM settlement_cycles c ${where}`,
      params,
    );
    const rows = await this.dataSource.query<CycleRow[]>(
      `${this.summarySql()} ${where}
        ORDER BY c.created_at DESC, c.id
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize],
    );
    return { items: rows.map((r) => this.summary(r)), page, pageSize, total: Number(total) };
  }

  async get(cycleId: string, tx?: EntityManager): Promise<SettlementCycleDetail> {
    const db = tx ?? this.dataSource;
    const [row] = await db.query<CycleRow[]>(`${this.summarySql()} WHERE c.id = $1`, [cycleId]);
    if (!row) throw new NotFoundException('Settlement cycle not found');
    const batches = await db.query<
      {
        id: string;
        organization_id: string;
        organization_name: string;
        cutoff_date: string;
        status: string;
        entry_count: number;
        total_payable_paise: string;
        adjustment_paise: string;
        held: boolean;
        hold_reason: string | null;
        payout_reference: string | null;
      }[]
    >(
      `SELECT b.id, b.organization_id, o.name AS organization_name, b.cutoff_date::text,
              b.status, b.entry_count, b.total_payable_paise, b.adjustment_paise, b.held,
              b.hold_reason, b.payout_reference
         FROM settlement_batches b JOIN organizations o ON o.id = b.organization_id
        WHERE b.cycle_id = $1
        ORDER BY o.name, b.id`,
      [cycleId],
    );
    const adjustments = batches.length
      ? await db.query<
          {
            id: string;
            batch_id: string;
            amount_paise: string;
            reason: string;
            created_at: Date;
          }[]
        >(
          `SELECT id, batch_id, amount_paise, reason, created_at FROM settlement_adjustments
            WHERE batch_id = ANY($1::uuid[]) ORDER BY created_at, id`,
          [batches.map((b) => b.id)],
        )
      : [];
    const rows: SettlementAdjustmentRow[] = adjustments.map((a) => ({
      id: a.id,
      batchId: a.batch_id,
      amountPaise: Number(a.amount_paise),
      reason: a.reason,
      createdAt: new Date(a.created_at).toISOString(),
    }));
    return {
      ...this.summary(row),
      batches: batches.map((b): SettlementBatchLine => ({
        id: b.id,
        organizationId: b.organization_id,
        organizationName: b.organization_name,
        cutoffDate: b.cutoff_date,
        status: b.status,
        entryCount: b.entry_count,
        totalPayablePaise: Number(b.total_payable_paise),
        adjustmentPaise: Number(b.adjustment_paise),
        payoutPaise: payoutOf(Number(b.total_payable_paise), Number(b.adjustment_paise)),
        held: b.held,
        holdReason: b.hold_reason,
        payoutReference: b.payout_reference,
        adjustments: rows.filter((a) => a.batchId === b.id),
      })),
      payoutAdapterMode: this.payoutAdapterMode,
    };
  }

  /** One batch as the F-07 line shows it (used after a hold or an adjustment). */
  async batchLine(batchId: string): Promise<SettlementBatchLine> {
    const [row] = await this.dataSource.query<
      { cycle_id: string | null; organization_id: string }[]
    >(`SELECT cycle_id, organization_id FROM settlement_batches WHERE id = $1`, [batchId]);
    if (!row) throw new NotFoundException('Settlement batch not found');
    if (row.cycle_id) {
      const cycle = await this.get(row.cycle_id);
      const line = cycle.batches.find((b) => b.id === batchId);
      if (line) return line;
    }
    const [b] = await this.dataSource.query<
      {
        id: string;
        organization_name: string;
        cutoff_date: string;
        status: string;
        entry_count: number;
        total_payable_paise: string;
        adjustment_paise: string;
        held: boolean;
        hold_reason: string | null;
        payout_reference: string | null;
      }[]
    >(
      `SELECT b.id, o.name AS organization_name, b.cutoff_date::text, b.status, b.entry_count,
              b.total_payable_paise, b.adjustment_paise, b.held, b.hold_reason, b.payout_reference
         FROM settlement_batches b JOIN organizations o ON o.id = b.organization_id WHERE b.id = $1`,
      [batchId],
    );
    const adjustments = await this.dataSource.query<
      { id: string; amount_paise: string; reason: string; created_at: Date }[]
    >(
      `SELECT id, amount_paise, reason, created_at FROM settlement_adjustments
        WHERE batch_id = $1 ORDER BY created_at, id`,
      [batchId],
    );
    return {
      id: b.id,
      organizationId: row.organization_id,
      organizationName: b.organization_name,
      cutoffDate: b.cutoff_date,
      status: b.status,
      entryCount: b.entry_count,
      totalPayablePaise: Number(b.total_payable_paise),
      adjustmentPaise: Number(b.adjustment_paise),
      payoutPaise: payoutOf(Number(b.total_payable_paise), Number(b.adjustment_paise)),
      held: b.held,
      holdReason: b.hold_reason,
      payoutReference: b.payout_reference,
      adjustments: adjustments.map((a) => ({
        id: a.id,
        batchId,
        amountPaise: Number(a.amount_paise),
        reason: a.reason,
        createdAt: new Date(a.created_at).toISOString(),
      })),
    };
  }

  // --- Open and calculate -------------------------------------------------------------------

  async open(input: OpenCycleDto, actorUserId: string): Promise<SettlementCycleDetail> {
    const problem = cycleDatesProblem(input, todayIn(this.timeZone));
    if (problem) throw new BadRequestException(problem);
    const id = await this.dataSource.transaction(async (tx) => {
      const [overlap] = await tx.query<{ id: string }[]>(
        `SELECT id FROM settlement_cycles
          WHERE period_start <= $2::date AND period_end >= $1::date LIMIT 1`,
        [input.periodStart, input.periodEnd],
      );
      if (overlap) {
        throw new ConflictException('Another settlement cycle already covers part of this period.');
      }
      const repo = tx.getRepository(PayoutCycle);
      const cycle = await repo.save(
        repo.create({
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          payoutDate: input.payoutDate,
          status: 'OPEN',
          createdByUserId: actorUserId,
        }),
      );
      await this.audit.record(
        {
          action: 'settlement_cycle.opened',
          entityType: 'settlement_cycle',
          entityId: cycle.id,
          actorUserId,
          metadata: {
            periodStart: input.periodStart,
            periodEnd: input.periodEnd,
            payoutDate: input.payoutDate,
          },
        },
        tx,
      );
      return cycle.id;
    });
    return this.get(id);
  }

  /**
   * Calculate (E5.03): one DRAFT batch per partner that has an active agreement, no batch in this cycle yet
   * and something due. Repeating it creates nothing twice. A suspended partner's batch starts on hold.
   */
  async calculate(cycleId: string, actorUserId: string): Promise<CalculateCycleResponse> {
    const cycle = await this.dataSource.getRepository(PayoutCycle).findOneBy({ id: cycleId });
    if (!cycle) throw new NotFoundException('Settlement cycle not found');
    const refusal = cycleRefusal('CALCULATE', cycle.status);
    if (refusal) throw new ConflictException(refusal);

    const partners = await this.dataSource.query<
      { id: string; name: string; status: string; has_batch: boolean }[]
    >(
      `SELECT o.id, o.name, o.status,
              EXISTS (SELECT 1 FROM settlement_batches b
                       WHERE b.cycle_id = $1 AND b.organization_id = o.id) AS has_batch
         FROM organizations o WHERE o.type = 'FLEET_PARTNER' ORDER BY o.name, o.id`,
      [cycleId],
    );
    const skipped: SkippedPartner[] = [];
    let created = 0;
    for (const partner of partners) {
      if (partner.has_batch) continue; // already in this cycle: repeating changes nothing
      try {
        await this.settlements.createBatch(partner.id, cycle.periodEnd, actorUserId, {
          cycleId,
          holdReason: autoHoldReason(partner.status),
        });
        created += 1;
      } catch (error) {
        if (error instanceof ConflictException) {
          skipped.push({
            organizationId: partner.id,
            organizationName: partner.name,
            reason: error.message,
          });
        } else if (isUniqueViolation(error)) {
          // A second calculate raced this one and made the batch first.
        } else {
          throw error;
        }
      }
    }

    await this.dataSource.transaction(async (tx) => {
      const locked = await tx
        .getRepository(PayoutCycle)
        .findOne({ where: { id: cycleId }, lock: { mode: 'pessimistic_write' } });
      if (!locked) throw new NotFoundException('Settlement cycle not found');
      const again = cycleRefusal('CALCULATE', locked.status);
      if (again) throw new ConflictException(again);
      if (locked.status === 'OPEN') {
        locked.status = 'CALCULATED';
        locked.calculatedByUserId = actorUserId;
        locked.calculatedAt = new Date();
        await tx.getRepository(PayoutCycle).save(locked);
      }
      await this.audit.record(
        {
          action: 'settlement_cycle.calculated',
          entityType: 'settlement_cycle',
          entityId: cycleId,
          actorUserId,
          metadata: {
            createdBatches: created,
            skippedPartners: skipped.length,
            repeated: created === 0 && locked.status === 'CALCULATED',
          },
        },
        tx,
      );
    });
    return { cycle: await this.get(cycleId), createdBatches: created, skipped };
  }

  // --- Approve and pay ---------------------------------------------------------------------

  /** E5.07: approve every batch that is not on hold. Idempotency-Key required; four-eyes when enabled. */
  approve(
    cycleId: string,
    actorUserId: string,
    key: string,
    note: string | null,
  ): Promise<{ value: SettlementCycleDetail; replayed: boolean }> {
    return this.idempotency.run(
      {
        actorUserId,
        key,
        action: 'settlement.cycle.approve',
        subjectId: cycleId,
        payload: { note },
      },
      async () => {
        await this.dataSource.transaction(async (tx) => {
          const cycle = await this.lockCycle(tx, cycleId);
          const refusal = cycleRefusal('APPROVE', cycle.status);
          if (refusal) throw new ConflictException(refusal);
          const decision = approvalDecision(
            this.makerChecker,
            actorUserId,
            cycle.calculatedByUserId,
          );
          if (decision === 'REFUSED') throw new ForbiddenException(FOUR_EYES_MESSAGE);

          const batches = await tx
            .getRepository(SettlementBatch)
            .find({ where: { cycleId }, lock: { mode: 'pessimistic_write' } });
          const toApprove = approvableBatches(batches);
          if (toApprove.length === 0) {
            throw new ConflictException(
              'Nothing to approve: every batch in this cycle is on hold or already approved.',
            );
          }
          let totalPayout = 0;
          for (const batch of toApprove) {
            await this.settlements.approveInTx(
              tx,
              batch,
              actorUserId,
              note,
              cycle.calculatedByUserId,
            );
            totalPayout += payoutOf(batch.totalPayablePaise, batch.adjustmentPaise);
          }
          cycle.status = 'APPROVED';
          cycle.approvedByUserId = actorUserId;
          cycle.approvedAt = new Date();
          await tx.getRepository(PayoutCycle).save(cycle);
          await this.audit.record(
            {
              action: 'settlement_cycle.approved',
              entityType: 'settlement_cycle',
              entityId: cycleId,
              actorUserId,
              reason: note,
              metadata: {
                approvedBatches: toApprove.length,
                heldBatches: batches.filter((b) => b.held).length,
                payoutPaise: totalPayout,
                ...(decision === 'SELF_DECIDED' ? { selfDecided: true } : {}),
              },
            },
            tx,
          );
        });
        return this.get(cycleId);
      },
    );
  }

  /**
   * E5.09: send one payout file through the bank adapter, record its reference, and close each partner's
   * payable with new ledger entries. Idempotency-Key required. A bank refusal answers 502 and changes nothing.
   * The adapter must be idempotent by cycle id: if recording fails after the bank accepted, a retry sends the
   * same cycle again.
   */
  pay(
    cycleId: string,
    actorUserId: string,
    key: string,
    note: string | null,
  ): Promise<{ value: SettlementCycleDetail; replayed: boolean }> {
    return this.idempotency.run(
      {
        actorUserId,
        key,
        action: 'settlement.cycle.paid',
        subjectId: cycleId,
        payload: { note },
      },
      async () => {
        const bank = this.bank;
        if (!bank) {
          throw new ConflictException(
            'No bank payout adapter is configured (PAYOUT_PROVIDER=none), so a cycle cannot be paid here.',
          );
        }
        const cycle = await this.dataSource.getRepository(PayoutCycle).findOneBy({ id: cycleId });
        if (!cycle) throw new NotFoundException('Settlement cycle not found');
        const refusal = cycleRefusal('PAY', cycle.status);
        if (refusal) throw new ConflictException(refusal);
        const batches = await this.dataSource
          .getRepository(SettlementBatch)
          .find({ where: { cycleId }, order: { id: 'ASC' } });
        const payable = payableBatches(batches);
        if (payable.length === 0) {
          throw new ConflictException('Nothing to pay: every approved batch is on hold.');
        }

        let result;
        try {
          result = await bank.pay({
            cycleId,
            payoutDate: cycle.payoutDate,
            lines: payable.map((b) => ({
              batchId: b.id,
              organizationId: b.organizationId,
              amountPaise: payoutOf(b.totalPayablePaise, b.adjustmentPaise),
            })),
          });
        } catch (error) {
          if (error instanceof PayoutError) {
            throw new BadGatewayException('The bank did not accept the payout file.');
          }
          throw error;
        }

        await this.dataSource.transaction(async (tx) => {
          const locked = await this.lockCycle(tx, cycleId);
          const again = cycleRefusal('PAY', locked.status);
          if (again) throw new ConflictException(again);
          let total = 0;
          for (const [index, batch] of payable.entries()) {
            const fresh = await this.settlements.lock(tx, batch.id);
            await this.settlements.payInTx(
              tx,
              fresh,
              result.lineReferences[index] ?? result.fileReference,
              actorUserId,
              note,
              cycleId,
            );
            total += payoutOf(fresh.totalPayablePaise, fresh.adjustmentPaise);
          }
          locked.status = 'PAID';
          locked.paidByUserId = actorUserId;
          locked.paidAt = new Date();
          locked.bankReference = result.fileReference;
          locked.bankAdapter = bank.name;
          await tx.getRepository(PayoutCycle).save(locked);
          await this.audit.record(
            {
              action: 'settlement_cycle.paid',
              entityType: 'settlement_cycle',
              entityId: cycleId,
              actorUserId,
              reason: note,
              metadata: {
                paidBatches: payable.length,
                payoutPaise: total,
                bankAdapter: bank.name,
                bankMode: bank.isMock ? 'mock' : 'live',
                bankReference: result.fileReference,
              },
            },
            tx,
          );
        });
        return this.get(cycleId);
      },
    );
  }

  // --- helpers -----------------------------------------------------------------------------

  private async lockCycle(tx: EntityManager, id: string): Promise<PayoutCycle> {
    const cycle = await tx
      .getRepository(PayoutCycle)
      .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!cycle) throw new NotFoundException('Settlement cycle not found');
    return cycle;
  }

  private summarySql(): string {
    return `SELECT c.id, c.period_start::text, c.period_end::text, c.payout_date::text, c.status,
                   c.calculated_at, c.approved_at, c.paid_at, c.bank_reference, c.bank_adapter,
                   cu.display_name AS calculated_by, au.display_name AS approved_by,
                   COALESCE(t.batch_count, 0)::text AS batch_count,
                   COALESCE(t.held_count, 0)::text AS held_count,
                   COALESCE(t.total_payable, 0)::text AS total_payable,
                   COALESCE(t.adjustment, 0)::text AS adjustment
              FROM settlement_cycles c
              LEFT JOIN users cu ON cu.id = c.calculated_by_user_id
              LEFT JOIN users au ON au.id = c.approved_by_user_id
              LEFT JOIN LATERAL (
                SELECT count(*) AS batch_count,
                       count(*) FILTER (WHERE b.held) AS held_count,
                       sum(b.total_payable_paise) AS total_payable,
                       sum(b.adjustment_paise) AS adjustment
                  FROM settlement_batches b WHERE b.cycle_id = c.id) t ON true`;
  }

  private summary(r: CycleRow): SettlementCycleSummary {
    const total = Number(r.total_payable);
    const adjustment = Number(r.adjustment);
    return {
      id: r.id,
      periodStart: r.period_start,
      periodEnd: r.period_end,
      payoutDate: r.payout_date,
      status: r.status,
      batchCount: Number(r.batch_count),
      heldCount: Number(r.held_count),
      totalPayablePaise: total,
      adjustmentPaise: adjustment,
      payoutPaise: payoutOf(total, adjustment),
      calculatedAt: iso(r.calculated_at),
      approvedAt: iso(r.approved_at),
      paidAt: iso(r.paid_at),
      bankReference: r.bank_reference,
      bankAdapter: r.bank_adapter,
      calculatedBy: r.calculated_by,
      approvedBy: r.approved_by,
    };
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505'
  );
}
