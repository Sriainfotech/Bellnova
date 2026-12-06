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
import { LedgerAdjustment, LedgerEntry, type LedgerAdjustmentLine } from './billing.entities';
import { adjustmentProblem } from './ledger-rules';

export interface AdjustmentInput {
  bookingId?: string;
  reason: string;
  lines: {
    account: LedgerAdjustmentLine['account'];
    amountPaise: number;
    organizationId?: string;
  }[];
}

export type AdjustmentOutcome = 'PENDING' | 'POSTED';

/**
 * Manual ledger adjustments (E4.34 to E4.37, P4-D11). The ledger is append-only: an adjustment is a
 * balanced set of NEW entries with a reason, never a change to an old row. With MAKER_CHECKER_ENABLED a
 * different person must approve it before anything is posted; with it off it posts at once and the audit
 * row says it was decided by the same person.
 */
@Injectable()
export class LedgerService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  private get makerChecker(): boolean {
    return this.config.get('MAKER_CHECKER_ENABLED', { infer: true });
  }

  async create(
    input: AdjustmentInput,
    actorUserId: string,
    /** Run inside the caller's transaction (a reconciliation resolution), so both commit or neither does. */
    manager?: EntityManager,
  ): Promise<{ id: string; outcome: AdjustmentOutcome }> {
    const reason = input.reason.trim();
    const problem = adjustmentProblem(input.lines, reason);
    if (problem) throw new BadRequestException(problem);

    const run = <T>(work: (tx: EntityManager) => Promise<T>): Promise<T> =>
      manager ? work(manager) : this.dataSource.transaction(work);
    return run(async (tx) => {
      const lines = await this.resolveLines(tx, input);
      const repo = tx.getRepository(LedgerAdjustment);
      const adjustment = await repo.save(
        repo.create({
          bookingId: input.bookingId ?? null,
          reason,
          lines,
          status: 'PENDING',
          createdBy: actorUserId,
        }),
      );
      if (this.makerChecker) {
        await this.audit.record(
          {
            action: 'ledger.adjustment_proposed',
            entityType: 'ledger_adjustment',
            entityId: adjustment.id,
            actorUserId,
            reason,
            metadata: { bookingId: input.bookingId ?? null, lineCount: lines.length },
          },
          tx,
        );
        return { id: adjustment.id, outcome: 'PENDING' as const };
      }
      await this.post(tx, adjustment, actorUserId, reason, true);
      return { id: adjustment.id, outcome: 'POSTED' as const };
    });
  }

  async decide(
    id: string,
    decision: 'APPROVE' | 'REJECT',
    rawReason: string,
    actorUserId: string,
  ): Promise<{ id: string; status: 'APPROVED' | 'REJECTED' }> {
    const reason = rawReason.trim();
    if (!reason) throw new BadRequestException('reason is required');
    return this.dataSource.transaction(async (tx) => {
      const adjustment = await tx
        .getRepository(LedgerAdjustment)
        .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!adjustment) throw new NotFoundException('Ledger adjustment not found');
      if (adjustment.status !== 'PENDING') {
        throw new ConflictException('This adjustment has already been decided');
      }
      if (this.makerChecker && adjustment.createdBy === actorUserId) {
        throw new ForbiddenException(
          'An adjustment must be approved by someone other than the person who made it',
        );
      }
      if (decision === 'APPROVE') {
        await this.post(tx, adjustment, actorUserId, reason, adjustment.createdBy === actorUserId);
        return { id, status: 'APPROVED' as const };
      }
      adjustment.status = 'REJECTED';
      adjustment.approvedBy = actorUserId;
      adjustment.decidedAt = new Date();
      adjustment.decisionReason = reason;
      await tx.getRepository(LedgerAdjustment).save(adjustment);
      await this.audit.record(
        {
          action: 'ledger.adjustment_rejected',
          entityType: 'ledger_adjustment',
          entityId: id,
          actorUserId,
          reason,
          metadata: { bookingId: adjustment.bookingId, madeBy: adjustment.createdBy },
        },
        tx,
      );
      return { id, status: 'REJECTED' as const };
    });
  }

  /** Posts the entries (new rows only) and records who decided. Runs inside the caller's transaction. */
  private async post(
    tx: EntityManager,
    adjustment: LedgerAdjustment,
    actorUserId: string,
    reason: string,
    selfDecided: boolean,
  ): Promise<void> {
    await tx.getRepository(LedgerEntry).insert(
      adjustment.lines.map((line) => ({
        bookingId: adjustment.bookingId,
        invoiceId: null,
        paymentId: null,
        refundId: null,
        adjustmentId: adjustment.id,
        organizationId: line.organizationId ?? null,
        account: line.account,
        amountPaise: line.amountPaise,
        entryType: 'ADJUSTMENT',
      })),
    );
    adjustment.status = 'APPROVED';
    adjustment.approvedBy = actorUserId;
    adjustment.decidedAt = new Date();
    adjustment.decisionReason = reason;
    await tx.getRepository(LedgerAdjustment).save(adjustment);
    await this.audit.record(
      {
        action: 'ledger.adjustment_posted',
        entityType: 'ledger_adjustment',
        entityId: adjustment.id,
        actorUserId,
        reason,
        metadata: {
          bookingId: adjustment.bookingId,
          lineCount: adjustment.lines.length,
          selfDecided,
          madeBy: adjustment.createdBy,
        },
      },
      tx,
    );
  }

  /**
   * Fills in each line's organisation: a partner line needs one. It comes from the line, else from the
   * booking's assigned partner; with neither the adjustment is refused.
   */
  private async resolveLines(
    tx: EntityManager,
    input: AdjustmentInput,
  ): Promise<LedgerAdjustmentLine[]> {
    let bookingPartner: string | null = null;
    let bookingHospital: string | null = null;
    if (input.bookingId) {
      const [booking] = await tx.query<
        { assigned_organization_id: string | null; hospital_organization_id: string | null }[]
      >('SELECT assigned_organization_id, hospital_organization_id FROM bookings WHERE id = $1', [
        input.bookingId,
      ]);
      if (!booking) throw new NotFoundException('Booking not found');
      bookingPartner = booking.assigned_organization_id;
      bookingHospital = booking.hospital_organization_id;
    }
    return input.lines.map((line) => {
      const fallback =
        line.account === 'PARTNER_PAYABLE'
          ? bookingPartner
          : line.account === 'CUSTOMER_RECEIVABLE'
            ? bookingHospital
            : null;
      const organizationId = line.organizationId ?? fallback;
      if (line.account === 'PARTNER_PAYABLE' && !organizationId) {
        throw new BadRequestException(
          'A partner payable line needs a partner: give a booking that has one, or the partner',
        );
      }
      return { account: line.account, amountPaise: line.amountPaise, organizationId };
    });
  }
}
