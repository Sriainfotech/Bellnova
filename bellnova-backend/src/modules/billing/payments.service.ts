import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import {
  BookingFinancials,
  Invoice,
  LedgerEntry,
  Payment,
  type PaymentMethod,
  type PaymentStatus,
  Refund,
} from './billing.entities';

export const TEST_SIGNATURE_HEADER = 'x-test-signature';

interface TestWebhookPayload {
  eventId: string;
  type: 'payment.succeeded' | 'payment.failed';
  bookingId: string;
  amountPaise: number;
  reference: string;
}

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof QueryFailedError &&
  (error.driverError as { code?: string } | undefined)?.code === '23505';

/**
 * Payment recording, gateway webhooks (signature-verified, idempotent) and
 * refunds, with ledger postings (MILESTONE_4_PLAN §4–5). No card data is ever
 * stored; gateways send only references and amounts.
 */
@Injectable()
export class PaymentsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  // --- Recording -----------------------------------------------------------------

  /**
   * Cash. Collected by the CREW, the money is held by the partner, so it
   * reduces the partner payable instead of increasing platform cash.
   */
  async recordCash(
    bookingId: string,
    amountPaise: number,
    collectedBy: 'CREW' | 'PLATFORM',
    actorUserId: string,
  ): Promise<Payment> {
    return this.dataSource.transaction((tx) =>
      this.apply(tx, bookingId, {
        method: 'CASH',
        collectedBy,
        provider: 'MANUAL',
        reference: null,
        amountPaise,
        actorUserId,
      }),
    );
  }

  async recordBankTransfer(
    bookingId: string,
    amountPaise: number,
    reference: string,
    actorUserId: string,
  ): Promise<Payment> {
    try {
      return await this.dataSource.transaction((tx) =>
        this.apply(tx, bookingId, {
          method: 'BANK_TRANSFER',
          collectedBy: null,
          provider: 'BANK',
          reference: reference.trim(),
          amountPaise,
          actorUserId,
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException('This bank reference is already recorded');
      throw error;
    }
  }

  private async apply(
    tx: EntityManager,
    bookingId: string,
    p: {
      method: PaymentMethod;
      collectedBy: 'CREW' | 'PLATFORM' | null;
      provider: string;
      reference: string | null;
      amountPaise: number;
      actorUserId: string | null;
    },
  ): Promise<Payment> {
    if (!Number.isInteger(p.amountPaise) || p.amountPaise <= 0) {
      throw new BadRequestException('amountPaise must be a positive whole number');
    }
    const financials = await tx
      .getRepository(BookingFinancials)
      .findOne({ where: { bookingId }, lock: { mode: 'pessimistic_write' } });
    if (!financials || financials.billingStatus !== 'INVOICED') {
      throw new ConflictException('Payments can be recorded only after the invoice is issued');
    }
    const invoice = await tx.getRepository(Invoice).findOneOrFail({ where: { bookingId } });
    const paid = await this.netPaid(tx, bookingId);
    if (paid + p.amountPaise > invoice.totalPaise) {
      throw new ConflictException(
        `Payment exceeds the outstanding balance (${invoice.totalPaise - paid} paise)`,
      );
    }

    const repo = tx.getRepository(Payment);
    const payment = await repo.save(
      repo.create({
        bookingId,
        invoiceId: invoice.id,
        method: p.method,
        collectedBy: p.collectedBy,
        provider: p.provider,
        providerReference: p.reference,
        amountPaise: p.amountPaise,
        refundedPaise: 0,
        status: 'SUCCEEDED',
        recordedByUserId: p.actorUserId,
      }),
    );

    const base = { bookingId, invoiceId: invoice.id, paymentId: payment.id };
    const entries =
      p.collectedBy === 'CREW'
        ? [
            {
              ...base,
              account: 'CUSTOMER_RECEIVABLE' as const,
              amountPaise: -p.amountPaise,
              organizationId: invoice.hospitalOrganizationId,
              entryType: 'CASH_COLLECTED_BY_PARTNER',
            },
            {
              ...base,
              account: 'PARTNER_PAYABLE' as const,
              amountPaise: -p.amountPaise,
              organizationId: invoice.partnerOrganizationId,
              entryType: 'CASH_COLLECTED_BY_PARTNER',
            },
          ]
        : [
            {
              ...base,
              account: 'CASH_AND_BANK' as const,
              amountPaise: p.amountPaise,
              organizationId: null,
              entryType: 'PAYMENT',
            },
            {
              ...base,
              account: 'CUSTOMER_RECEIVABLE' as const,
              amountPaise: -p.amountPaise,
              organizationId: invoice.hospitalOrganizationId,
              entryType: 'PAYMENT',
            },
          ];
    await tx.getRepository(LedgerEntry).insert(entries);
    await this.updateStatus(tx, financials, invoice);
    await this.audit.record(
      {
        action: 'payment.recorded',
        entityType: 'booking',
        entityId: bookingId,
        organizationId: invoice.hospitalOrganizationId,
        actorUserId: p.actorUserId,
        metadata: {
          paymentId: payment.id,
          method: p.method,
          collectedBy: p.collectedBy,
          amountPaise: p.amountPaise,
        },
      },
      tx,
    );
    return payment;
  }

  // --- Gateway webhooks ------------------------------------------------------------

  /**
   * Verifies and processes a provider webhook exactly once per provider event
   * (DRD §7 "webhook verification and idempotent payment posting").
   * Business rejections (e.g. overpayment) are recorded and acknowledged so the
   * gateway does not retry forever; they appear in reconciliation.
   */
  async processWebhook(
    provider: string,
    rawBody: Buffer | undefined,
    signature: string | undefined,
  ): Promise<{ outcome: string; duplicate: boolean }> {
    const configured = this.config.get('PAYMENT_PROVIDER', { infer: true });
    if (configured === 'none' || provider !== configured) throw new NotFoundException();
    if (!rawBody) throw new BadRequestException('Missing body');
    this.verifyTestSignature(rawBody, signature);

    let payload: TestWebhookPayload;
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as TestWebhookPayload;
    } catch {
      throw new BadRequestException('Invalid JSON');
    }
    if (
      typeof payload.eventId !== 'string' ||
      !payload.eventId ||
      typeof payload.type !== 'string'
    ) {
      throw new BadRequestException('Invalid event');
    }

    const existing = await this.dataSource.query<{ outcome: string }[]>(
      'SELECT outcome FROM payment_webhook_events WHERE provider = $1 AND event_id = $2',
      [provider, payload.eventId],
    );
    if (existing.length > 0) return { outcome: existing[0].outcome, duplicate: true };

    let outcome: string;
    // Gateways may re-send the same payment under a new event id: the payment
    // reference, not the event id, decides whether money was already recorded.
    const known =
      payload.type === 'payment.succeeded'
        ? await this.dataSource.query<unknown[]>(
            'SELECT 1 FROM payments WHERE provider = $1 AND provider_reference = $2',
            [provider, String(payload.reference)],
          )
        : [];
    if (known.length > 0) {
      outcome = 'DUPLICATE_PAYMENT';
    } else if (payload.type === 'payment.succeeded') {
      try {
        await this.dataSource.transaction((tx) =>
          this.apply(tx, payload.bookingId, {
            method: 'GATEWAY',
            collectedBy: null,
            provider,
            reference: String(payload.reference),
            amountPaise: Number(payload.amountPaise),
            actorUserId: null,
          }),
        );
        outcome = 'PAYMENT_RECORDED';
      } catch (error) {
        if (isUniqueViolation(error)) return { outcome: 'PAYMENT_RECORDED', duplicate: true };
        outcome = `REJECTED: ${error instanceof Error ? error.message : 'unknown'}`.slice(0, 30);
      }
    } else {
      outcome = 'IGNORED';
    }

    try {
      await this.dataSource.query(
        `INSERT INTO payment_webhook_events (provider, event_id, event_type, payload_sha256, outcome)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          provider,
          payload.eventId,
          payload.type.slice(0, 60),
          createHash('sha256').update(rawBody).digest('hex'),
          outcome,
        ],
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return { outcome, duplicate: true };
    }
    return { outcome, duplicate: outcome === 'DUPLICATE_PAYMENT' };
  }

  /** Development-only test provider: HMAC-SHA256 of the raw body, hex. */
  private verifyTestSignature(rawBody: Buffer, signature: string | undefined): void {
    const secret = this.config.get('PAYMENT_TEST_WEBHOOK_SECRET', { infer: true });
    if (!secret || !signature) throw new UnauthorizedException('Invalid signature');
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new UnauthorizedException('Invalid signature');
  }

  // --- Refunds ----------------------------------------------------------------------

  /**
   * Manual, authorised refund of money received by the platform. Refund
   * policy (when and how much) is not defined by the client yet, so nothing is
   * automatic. Re-opens the receivable; credit notes come with the refund policy.
   */
  async refund(
    paymentId: string,
    amountPaise: number,
    reason: string,
    actorUserId: string,
  ): Promise<Refund> {
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('amountPaise must be a positive whole number');
    }
    return this.dataSource.transaction(async (tx) => {
      const payment = await tx
        .getRepository(Payment)
        .findOne({ where: { id: paymentId }, lock: { mode: 'pessimistic_write' } });
      if (!payment) throw new NotFoundException('Payment not found');
      if (payment.collectedBy === 'CREW') {
        throw new ConflictException(
          'Cash collected by the crew is refunded by the partner, not the platform',
        );
      }
      if (payment.refundedPaise + amountPaise > payment.amountPaise) {
        throw new ConflictException(
          `Refund exceeds the refundable amount (${payment.amountPaise - payment.refundedPaise} paise)`,
        );
      }
      payment.refundedPaise += amountPaise;
      await tx.getRepository(Payment).save(payment);
      const repo = tx.getRepository(Refund);
      const refund = await repo.save(
        repo.create({
          paymentId,
          amountPaise,
          reason: reason.trim(),
          createdByUserId: actorUserId,
        }),
      );
      const invoice = await tx
        .getRepository(Invoice)
        .findOneOrFail({ where: { id: payment.invoiceId as string } });
      const base = {
        bookingId: payment.bookingId,
        invoiceId: invoice.id,
        paymentId,
        refundId: refund.id,
        entryType: 'REFUND',
      };
      await tx.getRepository(LedgerEntry).insert([
        { ...base, account: 'CASH_AND_BANK', amountPaise: -amountPaise, organizationId: null },
        {
          ...base,
          account: 'CUSTOMER_RECEIVABLE',
          amountPaise,
          organizationId: invoice.hospitalOrganizationId,
        },
      ]);
      const financials = await tx.getRepository(BookingFinancials).findOneOrFail({
        where: { bookingId: payment.bookingId },
        lock: { mode: 'pessimistic_write' },
      });
      await this.updateStatus(tx, financials, invoice);
      await this.audit.record(
        {
          action: 'payment.refunded',
          entityType: 'booking',
          entityId: payment.bookingId,
          organizationId: invoice.hospitalOrganizationId,
          actorUserId,
          reason: reason.trim(),
          metadata: { paymentId, refundId: refund.id, amountPaise },
        },
        tx,
      );
      return refund;
    });
  }

  // --- helpers ------------------------------------------------------------------------

  private async netPaid(tx: EntityManager, bookingId: string): Promise<number> {
    const [{ net }] = await tx.query<{ net: string }[]>(
      `SELECT COALESCE(sum(amount_paise - refunded_paise), 0)::text AS net
         FROM payments WHERE booking_id = $1 AND status = 'SUCCEEDED'`,
      [bookingId],
    );
    return Number(net);
  }

  private async updateStatus(
    tx: EntityManager,
    financials: BookingFinancials,
    invoice: Invoice,
  ): Promise<void> {
    const net = await this.netPaid(tx, financials.bookingId);
    const [{ refunded }] = await tx.query<{ refunded: string }[]>(
      `SELECT COALESCE(sum(refunded_paise), 0)::text AS refunded FROM payments WHERE booking_id = $1`,
      [financials.bookingId],
    );
    let status: PaymentStatus;
    if (net >= invoice.totalPaise) status = 'PAID';
    else if (net > 0) status = 'PART_PAID';
    else if (Number(refunded) > 0) status = 'REFUNDED';
    else status = invoice.payerType === 'HOSPITAL' ? 'ON_CREDIT' : 'UNPAID';
    financials.paymentStatus = status;
    await tx.getRepository(BookingFinancials).save(financials);
  }
}
