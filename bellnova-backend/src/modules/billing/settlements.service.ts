import {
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
import { addDays, todayIn } from '../fleet/compliance-rules';
import { LedgerEntry, SettlementAdjustment, SettlementBatch } from './billing.entities';
import type { ReconciliationSummaryResponse } from './dto/reconciliation.dto';
import {
  adjustmentProblem,
  approvalDecision,
  FOUR_EYES_MESSAGE,
  payoutOf,
} from './settlement-rules';
import { TariffsService } from './tariffs.service';

export interface CreateBatchOptions {
  /** The settlement cycle this batch belongs to (E5.03). */
  cycleId?: string | null;
  /** When set, the batch is created on hold for this reason (a suspended partner, P5-D3). */
  holdReason?: string | null;
}

/**
 * Partner settlements (DRD §7, D-21): batches of due, unsettled partner-payable entries, DRAFT → APPROVED →
 * PAID, optionally inside a settlement cycle. A ledger entry can be in one batch only (primary key on
 * settlement_items). Approve and paid are money-moving: they take an Idempotency-Key (rule 11), approval
 * follows the four-eyes rule (D-14), and a batch on hold is never approved or paid.
 */
@Injectable()
export class SettlementsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly tariffs: TariffsService,
    private readonly audit: AuditService,
    private readonly idempotency: ActionIdempotencyService,
  ) {}

  private get timeZone(): string {
    return this.config.get('COMPLIANCE_TIMEZONE', { infer: true });
  }

  private get makerChecker(): boolean {
    return this.config.get('MAKER_CHECKER_ENABLED', { infer: true });
  }

  /** Creates a DRAFT batch of entries due on or before `cutoffDate` under the agreement. */
  async createBatch(
    organizationId: string,
    cutoffDate: string,
    actorUserId: string,
    options: CreateBatchOptions = {},
  ): Promise<SettlementBatch> {
    const today = todayIn(this.timeZone);
    if (cutoffDate > today) throw new BadRequestException('cutoffDate cannot be in the future');
    return this.dataSource.transaction(async (tx) => {
      const agreement = await this.tariffs.activeAgreement(tx, organizationId);
      if (!agreement) throw new ConflictException('The partner has no active agreement');
      const lastDay =
        agreement.settlementCycle === 'DAYS_AFTER_TRIP'
          ? addDays(cutoffDate, -agreement.settlementDelayDays)
          : cutoffDate;

      // Serialise batch creation per partner so entries are never picked twice.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `settlement:${organizationId}`,
      ]);
      const due = await tx.query<{ id: string; amount_paise: string }[]>(
        `SELECT e.id, e.amount_paise FROM ledger_entries e
          WHERE e.organization_id = $1 AND e.account = 'PARTNER_PAYABLE'
            AND e.entry_type IN ('INVOICE', 'CASH_COLLECTED_BY_PARTNER')
            AND (e.occurred_at AT TIME ZONE $2)::date <= $3::date
            AND NOT EXISTS (SELECT 1 FROM settlement_items s WHERE s.ledger_entry_id = e.id)
          ORDER BY e.id`,
        [organizationId, this.timeZone, lastDay],
      );
      if (due.length === 0) throw new ConflictException('Nothing is due for settlement');
      const total = due.reduce((sum, e) => sum + Number(e.amount_paise), 0);

      const holdReason = options.holdReason ?? null;
      const repo = tx.getRepository(SettlementBatch);
      const batch = await repo.save(
        repo.create({
          organizationId,
          cutoffDate,
          status: 'DRAFT',
          totalPayablePaise: total,
          entryCount: due.length,
          createdByUserId: actorUserId,
          cycleId: options.cycleId ?? null,
          held: holdReason !== null,
          holdReason,
          adjustmentPaise: 0,
        }),
      );
      await tx.query(
        `INSERT INTO settlement_items (ledger_entry_id, batch_id)
         SELECT unnest($1::bigint[]), $2`,
        [due.map((e) => e.id), batch.id],
      );
      await this.audit.record(
        {
          action: 'settlement.created',
          entityType: 'settlement_batch',
          entityId: batch.id,
          organizationId,
          actorUserId,
          reason: holdReason,
          metadata: {
            cutoffDate,
            entryCount: due.length,
            totalPayablePaise: total,
            cycleId: options.cycleId ?? null,
            heldOnCreation: holdReason !== null,
          },
        },
        tx,
      );
      return batch;
    });
  }

  /** E5.08: approve one batch. Idempotency-Key required; the person who created it cannot approve it. */
  approve(
    batchId: string,
    actorUserId: string,
    key: string,
    note: string | null,
  ): Promise<{ value: SettlementBatch; replayed: boolean }> {
    return this.idempotency.run(
      {
        actorUserId,
        key,
        action: 'settlement.approve',
        subjectId: batchId,
        payload: { note },
      },
      () =>
        this.dataSource.transaction(async (tx) => {
          const batch = await this.lock(tx, batchId);
          return this.approveInTx(tx, batch, actorUserId, note, null);
        }),
    );
  }

  /**
   * Approves a locked batch inside the caller's transaction (also used by the cycle approval). Posts the
   * adjustments as NEW ledger entries (P5-D4). `cycleDecision` is the cycle-level four-eyes verdict, if any.
   */
  async approveInTx(
    tx: EntityManager,
    batch: SettlementBatch,
    actorUserId: string,
    note: string | null,
    cycleMakerUserId: string | null,
  ): Promise<SettlementBatch> {
    if (batch.status !== 'DRAFT') throw new ConflictException(`Batch is already ${batch.status}`);
    if (batch.held) {
      throw new ConflictException(
        `This batch is on hold (${batch.holdReason ?? 'no reason recorded'}); release it first.`,
      );
    }
    const decisions = [
      approvalDecision(this.makerChecker, actorUserId, batch.createdByUserId),
      approvalDecision(this.makerChecker, actorUserId, cycleMakerUserId),
    ];
    if (decisions.includes('REFUSED')) throw new ForbiddenException(FOUR_EYES_MESSAGE);
    const selfDecided = decisions.includes('SELF_DECIDED');

    if (batch.adjustmentPaise !== 0) await this.postAdjustmentEntries(tx, batch);
    batch.status = 'APPROVED';
    batch.approvedByUserId = actorUserId;
    batch.approvedAt = new Date();
    await tx.getRepository(SettlementBatch).save(batch);
    await this.audit.record(
      {
        action: 'settlement.approved',
        entityType: 'settlement_batch',
        entityId: batch.id,
        organizationId: batch.organizationId,
        actorUserId,
        reason: note,
        metadata: {
          cycleId: batch.cycleId,
          totalPayablePaise: batch.totalPayablePaise,
          adjustmentPaise: batch.adjustmentPaise,
          ...(selfDecided ? { selfDecided: true } : {}),
        },
      },
      tx,
    );
    return batch;
  }

  /** The adjustments become new, balanced ledger entries and are linked to the batch like its trips. */
  private async postAdjustmentEntries(tx: EntityManager, batch: SettlementBatch): Promise<void> {
    const amount = batch.adjustmentPaise;
    const posted = await tx.query<{ id: string; account: string }[]>(
      `INSERT INTO ledger_entries (organization_id, account, amount_paise, entry_type)
       VALUES ($1, 'PARTNER_PAYABLE', $2, 'SETTLEMENT_ADJUSTMENT'),
              (NULL, 'PLATFORM_REVENUE', $3, 'SETTLEMENT_ADJUSTMENT')
       RETURNING id, account`,
      [batch.organizationId, amount, -amount],
    );
    const payable = posted.find((e) => e.account === 'PARTNER_PAYABLE');
    if (payable) {
      await tx.query(`INSERT INTO settlement_items (ledger_entry_id, batch_id) VALUES ($1, $2)`, [
        payable.id,
        batch.id,
      ]);
    }
  }

  /**
   * E5.10: mark one batch paid with the bank reference finance typed (the payment was made outside the
   * payout adapter). Idempotency-Key required.
   */
  markPaid(
    batchId: string,
    payoutReference: string,
    actorUserId: string,
    key: string,
    note: string | null,
  ): Promise<{ value: SettlementBatch; replayed: boolean }> {
    return this.idempotency.run(
      {
        actorUserId,
        key,
        action: 'settlement.paid',
        subjectId: batchId,
        payload: { payoutReference: payoutReference.trim(), note },
      },
      () =>
        this.dataSource.transaction(async (tx) => {
          const batch = await this.lock(tx, batchId);
          return this.payInTx(tx, batch, payoutReference.trim(), actorUserId, note, null);
        }),
    );
  }

  /** Pays a locked, approved batch inside the caller's transaction (also used by the cycle payout). */
  async payInTx(
    tx: EntityManager,
    batch: SettlementBatch,
    payoutReference: string,
    actorUserId: string,
    note: string | null,
    cycleId: string | null,
  ): Promise<SettlementBatch> {
    if (batch.status !== 'APPROVED') {
      throw new ConflictException('Only APPROVED batches can be marked paid');
    }
    if (batch.held) {
      throw new ConflictException(
        `This batch is on hold (${batch.holdReason ?? 'no reason recorded'}); release it first.`,
      );
    }
    const payout = payoutOf(batch.totalPayablePaise, batch.adjustmentPaise);
    batch.status = 'PAID';
    batch.paidByUserId = actorUserId;
    batch.paidAt = new Date();
    batch.payoutReference = payoutReference;
    await tx.getRepository(SettlementBatch).save(batch);
    await tx.getRepository(LedgerEntry).insert([
      {
        organizationId: batch.organizationId,
        account: 'PARTNER_PAYABLE',
        amountPaise: -payout,
        entryType: 'SETTLEMENT_PAYOUT',
      },
      {
        organizationId: null,
        account: 'CASH_AND_BANK',
        amountPaise: -payout,
        entryType: 'SETTLEMENT_PAYOUT',
      },
    ]);
    await this.audit.record(
      {
        action: 'settlement.paid',
        entityType: 'settlement_batch',
        entityId: batch.id,
        organizationId: batch.organizationId,
        actorUserId,
        reason: note,
        metadata: {
          cycleId: cycleId ?? batch.cycleId,
          totalPayablePaise: batch.totalPayablePaise,
          adjustmentPaise: batch.adjustmentPaise,
          payoutPaise: payout,
        },
      },
      tx,
    );
    return batch;
  }

  /** E5.06: put a batch on hold, or release it. A reason is required either way. */
  async setHold(
    batchId: string,
    held: boolean,
    reason: string,
    actorUserId: string,
  ): Promise<SettlementBatch> {
    const why = reason.trim();
    if (why === '') throw new BadRequestException('A reason is required');
    return this.dataSource.transaction(async (tx) => {
      const batch = await this.lock(tx, batchId);
      if (batch.status === 'PAID') throw new ConflictException('A paid batch cannot be held');
      if (batch.held === held) {
        throw new ConflictException(
          held ? 'The batch is already on hold' : 'The batch is not on hold',
        );
      }
      batch.held = held;
      batch.holdReason = held ? why : null;
      await tx.getRepository(SettlementBatch).save(batch);
      await this.audit.record(
        {
          action: held ? 'settlement.held' : 'settlement.released',
          entityType: 'settlement_batch',
          entityId: batch.id,
          organizationId: batch.organizationId,
          actorUserId,
          reason: why,
          metadata: { cycleId: batch.cycleId },
        },
        tx,
      );
      return batch;
    });
  }

  /** E5.05: add a signed adjustment to a DRAFT batch. It becomes ledger entries when the batch is approved. */
  async addAdjustment(
    batchId: string,
    amountPaise: number,
    reason: string,
    actorUserId: string,
  ): Promise<{ batch: SettlementBatch; adjustment: SettlementAdjustment }> {
    const why = reason.trim();
    if (why === '') throw new BadRequestException('A reason is required');
    return this.dataSource.transaction(async (tx) => {
      const batch = await this.lock(tx, batchId);
      if (batch.status !== 'DRAFT') {
        throw new ConflictException('Adjustments can only be added to a DRAFT batch');
      }
      const problem = adjustmentProblem(
        batch.totalPayablePaise,
        batch.adjustmentPaise,
        amountPaise,
      );
      if (problem) throw new BadRequestException(problem);
      const repo = tx.getRepository(SettlementAdjustment);
      const adjustment = await repo.save(
        repo.create({ batchId: batch.id, amountPaise, reason: why, createdByUserId: actorUserId }),
      );
      batch.adjustmentPaise += amountPaise;
      await tx.getRepository(SettlementBatch).save(batch);
      await this.audit.record(
        {
          action: 'settlement.adjusted',
          entityType: 'settlement_batch',
          entityId: batch.id,
          organizationId: batch.organizationId,
          actorUserId,
          reason: why,
          metadata: { amountPaise, adjustmentPaise: batch.adjustmentPaise, cycleId: batch.cycleId },
        },
        tx,
      );
      return { batch, adjustment };
    });
  }

  /**
   * Partner statement: balance, unsettled entries, batches, cycles and adjustments (E5.11 and the Fleet
   * Portal's E5.12). Phase 5 only ADDED fields; every earlier field keeps its name and meaning (P5-D8).
   */
  async statement(organizationId: string) {
    const [{ balance }] = await this.dataSource.query<{ balance: string }[]>(
      `SELECT COALESCE(sum(amount_paise), 0)::text AS balance FROM ledger_entries
        WHERE organization_id = $1 AND account = 'PARTNER_PAYABLE'`,
      [organizationId],
    );
    const unsettled = await this.dataSource.query<
      {
        id: string;
        booking_id: string | null;
        amount_paise: string;
        entry_type: string;
        occurred_at: Date;
      }[]
    >(
      `SELECT e.id, e.booking_id, e.amount_paise, e.entry_type, e.occurred_at FROM ledger_entries e
        WHERE e.organization_id = $1 AND e.account = 'PARTNER_PAYABLE'
          AND e.entry_type <> 'SETTLEMENT_PAYOUT'
          AND NOT EXISTS (SELECT 1 FROM settlement_items s WHERE s.ledger_entry_id = e.id)
        ORDER BY e.id`,
      [organizationId],
    );
    const batches = await this.dataSource
      .getRepository(SettlementBatch)
      .find({ where: { organizationId }, order: { createdAt: 'DESC' } });
    const cycleIds = [...new Set(batches.map((b) => b.cycleId).filter((id): id is string => !!id))];
    const cycles = cycleIds.length
      ? await this.dataSource.query<
          {
            id: string;
            period_start: string;
            period_end: string;
            payout_date: string;
            status: string;
            bank_reference: string | null;
          }[]
        >(
          `SELECT id, period_start::text, period_end::text, payout_date::text, status, bank_reference
             FROM settlement_cycles WHERE id = ANY($1::uuid[]) ORDER BY created_at DESC`,
          [cycleIds],
        )
      : [];
    const adjustments = batches.length
      ? await this.dataSource.getRepository(SettlementAdjustment).find({
          where: batches.map((b) => ({ batchId: b.id })),
          order: { createdAt: 'ASC' },
        })
      : [];
    return {
      organizationId,
      balancePaise: Number(balance),
      unsettled: unsettled.map((e) => ({
        entryId: e.id,
        bookingId: e.booking_id,
        amountPaise: Number(e.amount_paise),
        type: e.entry_type,
        at: new Date(e.occurred_at).toISOString(),
      })),
      batches: batches.map((b) => ({
        id: b.id,
        cutoffDate: b.cutoffDate,
        status: b.status,
        totalPayablePaise: b.totalPayablePaise,
        entryCount: b.entryCount,
        payoutReference: b.payoutReference,
        createdAt: b.createdAt.toISOString(),
        paidAt: b.paidAt?.toISOString() ?? null,
        cycleId: b.cycleId,
        held: b.held,
        holdReason: b.holdReason,
        adjustmentPaise: b.adjustmentPaise,
        payoutPaise: payoutOf(b.totalPayablePaise, b.adjustmentPaise),
      })),
      cycles: cycles.map((c) => ({
        id: c.id,
        periodStart: c.period_start,
        periodEnd: c.period_end,
        payoutDate: c.payout_date,
        status: c.status,
        bankReference: c.bank_reference,
      })),
      adjustments: adjustments.map((a) => ({
        id: a.id,
        batchId: a.batchId,
        amountPaise: a.amountPaise,
        reason: a.reason,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Reconciliation (DRD §13): per invoice, invoice total vs net payments vs the
   * customer-receivable ledger balance. Rows that do not agree are exceptions.
   */
  async reconciliation(onlyExceptions: boolean): Promise<ReconciliationSummaryResponse> {
    const rows = await this.dataSource.query<
      {
        number: string;
        booking_id: string;
        total: string;
        paid: string;
        receivable: string;
        payment_status: string;
      }[]
    >(
      `SELECT i.number, i.booking_id, i.total_paise::text AS total,
              COALESCE((SELECT sum(p.amount_paise - p.refunded_paise) FROM payments p
                         WHERE p.booking_id = i.booking_id AND p.status = 'SUCCEEDED'), 0)::text AS paid,
              COALESCE((SELECT sum(e.amount_paise) FROM ledger_entries e
                         WHERE e.booking_id = i.booking_id AND e.account = 'CUSTOMER_RECEIVABLE'), 0)::text AS receivable,
              f.payment_status
         FROM invoices i JOIN booking_financials f ON f.booking_id = i.booking_id
        ORDER BY i.issued_at DESC
        LIMIT 1000`,
    );
    const result = rows.map((r) => {
      const total = Number(r.total);
      const paid = Number(r.paid);
      const receivable = Number(r.receivable);
      const issues: string[] = [];
      if (receivable !== total - paid)
        issues.push('Ledger receivable does not equal total minus payments');
      if (paid > total) issues.push('Payments exceed invoice total');
      if (paid === total && r.payment_status !== 'PAID')
        issues.push('Fully paid but status is not PAID');
      return {
        invoiceNumber: r.number,
        bookingId: r.booking_id,
        totalPaise: total,
        paidPaise: paid,
        receivablePaise: receivable,
        paymentStatus: r.payment_status,
        issues,
      };
    });
    const ledger = await this.dataSource.query<{ assets: string; claims: string }[]>(
      `SELECT COALESCE(sum(amount_paise) FILTER (WHERE account IN ('CUSTOMER_RECEIVABLE', 'CASH_AND_BANK')), 0)::text AS assets,
              COALESCE(sum(amount_paise) FILTER (WHERE account IN ('TAX_PAYABLE', 'PLATFORM_REVENUE', 'PARTNER_PAYABLE')), 0)::text AS claims
         FROM ledger_entries`,
    );
    return {
      ledgerBalanced: ledger[0].assets === ledger[0].claims,
      invoices: onlyExceptions ? result.filter((r) => r.issues.length > 0) : result,
    };
  }

  /** Loads a batch and locks its row for the rest of the transaction. */
  async lock(tx: EntityManager, id: string): Promise<SettlementBatch> {
    const batch = await tx.getRepository(SettlementBatch).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!batch) throw new NotFoundException('Settlement batch not found');
    return batch;
  }
}
