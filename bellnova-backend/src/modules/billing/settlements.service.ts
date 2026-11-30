import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import { addDays, todayIn } from '../fleet/compliance-rules';
import { LedgerEntry, SettlementBatch } from './billing.entities';
import { TariffsService } from './tariffs.service';

/**
 * Partner settlements (DRD §7): batches of due, unsettled partner-payable
 * entries, DRAFT → APPROVED → PAID. A ledger entry can be in one batch only
 * (primary key on settlement_items).
 */
@Injectable()
export class SettlementsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly tariffs: TariffsService,
    private readonly audit: AuditService,
  ) {}

  private get timeZone(): string {
    return this.config.get('COMPLIANCE_TIMEZONE', { infer: true });
  }

  /** Creates a DRAFT batch of entries due on or before `cutoffDate` under the agreement. */
  async createBatch(
    organizationId: string,
    cutoffDate: string,
    actorUserId: string,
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

      const repo = tx.getRepository(SettlementBatch);
      const batch = await repo.save(
        repo.create({
          organizationId,
          cutoffDate,
          status: 'DRAFT',
          totalPayablePaise: total,
          entryCount: due.length,
          createdByUserId: actorUserId,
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
          metadata: { cutoffDate, entryCount: due.length, totalPayablePaise: total },
        },
        tx,
      );
      return batch;
    });
  }

  async approve(batchId: string, actorUserId: string): Promise<SettlementBatch> {
    return this.dataSource.transaction(async (tx) => {
      const batch = await this.lock(tx.getRepository(SettlementBatch), batchId);
      if (batch.status !== 'DRAFT') throw new ConflictException(`Batch is already ${batch.status}`);
      batch.status = 'APPROVED';
      batch.approvedByUserId = actorUserId;
      batch.approvedAt = new Date();
      await tx.getRepository(SettlementBatch).save(batch);
      await this.audit.record(
        {
          action: 'settlement.approved',
          entityType: 'settlement_batch',
          entityId: batchId,
          organizationId: batch.organizationId,
          actorUserId,
        },
        tx,
      );
      return batch;
    });
  }

  /** Records the payout (bank details and payout rails come later, M2-D4). */
  async markPaid(
    batchId: string,
    payoutReference: string,
    actorUserId: string,
  ): Promise<SettlementBatch> {
    return this.dataSource.transaction(async (tx) => {
      const batch = await this.lock(tx.getRepository(SettlementBatch), batchId);
      if (batch.status !== 'APPROVED')
        throw new ConflictException('Only APPROVED batches can be marked paid');
      batch.status = 'PAID';
      batch.paidByUserId = actorUserId;
      batch.paidAt = new Date();
      batch.payoutReference = payoutReference.trim();
      await tx.getRepository(SettlementBatch).save(batch);
      await tx.getRepository(LedgerEntry).insert([
        {
          organizationId: batch.organizationId,
          account: 'PARTNER_PAYABLE',
          amountPaise: -batch.totalPayablePaise,
          entryType: 'SETTLEMENT_PAYOUT',
        },
        {
          organizationId: null,
          account: 'CASH_AND_BANK',
          amountPaise: -batch.totalPayablePaise,
          entryType: 'SETTLEMENT_PAYOUT',
        },
      ]);
      await this.audit.record(
        {
          action: 'settlement.paid',
          entityType: 'settlement_batch',
          entityId: batchId,
          organizationId: batch.organizationId,
          actorUserId,
          metadata: { totalPayablePaise: batch.totalPayablePaise },
        },
        tx,
      );
      return batch;
    });
  }

  /** Partner statement: balance, unsettled entries and batches (fleet portal). */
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
      })),
    };
  }

  /**
   * Reconciliation (DRD §13): per invoice, invoice total vs net payments vs the
   * customer-receivable ledger balance. Rows that do not agree are exceptions.
   */
  async reconciliation(onlyExceptions: boolean) {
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

  private async lock(
    repo: ReturnType<DataSource['getRepository']>,
    id: string,
  ): Promise<SettlementBatch> {
    const batch = (await repo.findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    })) as SettlementBatch | null;
    if (!batch) throw new NotFoundException('Settlement batch not found');
    return batch;
  }
}
