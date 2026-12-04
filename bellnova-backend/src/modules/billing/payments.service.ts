import {
  BadGatewayException,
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
import { ActionIdempotencyService } from '../dispatch/action-idempotency.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { formatRupees } from '../notifications/templates';
import {
  GatewayError,
  PAYMENT_GATEWAY,
  type PaymentGatewayAdapter,
} from './adapters/payment-gateway.adapter';
import {
  BookingFinancials,
  CreditNote,
  Invoice,
  LedgerEntry,
  Payment,
  type PaymentMethod,
  type PaymentStatus,
  Refund,
} from './billing.entities';
import { BillingService, fiscalYear } from './billing.service';
import { nextDocumentNumber } from './document-numbers';
import { isCapturable, refundProblem } from './finance-rules';

export const TEST_SIGNATURE_HEADER = 'x-test-signature';

interface TestWebhookPayload {
  eventId: string;
  type: 'payment.authorised' | 'payment.succeeded' | 'payment.failed';
  bookingId: string;
  amountPaise: number;
  reference: string;
  /** Short gateway reason for a failure (shown to staff, never to the patient). */
  reason?: string;
}

export type GatewayMode = 'mock' | 'live' | 'not_used';

export interface CaptureResult {
  paymentId: string;
  bookingId: string;
  amountPaise: number;
  invoiceNumber: string;
  gatewayMode: GatewayMode;
  gatewayReference: string;
}

export interface RefundResult {
  refundId: string;
  amountPaise: number;
  creditNoteId: string;
  creditNoteNumber: string;
  gatewayMode: GatewayMode;
}

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof QueryFailedError &&
  (error.driverError as { code?: string } | undefined)?.code === '23505';

/** A short, single-line reason from the gateway; control characters are dropped. */
const cleanReason = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const text = [...value]
    .map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c))
    .join('')
    .trim()
    .slice(0, 200);
  return text || null;
};

/**
 * Payment recording, gateway webhooks (signature-verified, idempotent), capture
 * of authorised payments and refunds, with ledger postings (MILESTONE_4_PLAN §4–5,
 * Phase 4). No card data is ever stored; gateways send only references and amounts.
 * Lock order everywhere: booking financials first, then the payment row.
 */
@Injectable()
export class PaymentsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayAdapter | null,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
    private readonly idempotency: ActionIdempotencyService,
    private readonly notifications: NotificationsService,
  ) {}

  private get timeZone(): string {
    return this.config.get('COMPLIANCE_TIMEZONE', { infer: true });
  }

  /** What F-04 and the refund/capture responses say about the gateway. */
  get gatewayMode(): 'mock' | 'live' | 'not_configured' {
    if (!this.gateway) return 'not_configured';
    return this.gateway.isMock ? 'mock' : 'live';
  }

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

  /** Bank transfer inside the caller's transaction (hospital invoice payments, P4-D10). */
  recordBankTransferIn(
    tx: EntityManager,
    bookingId: string,
    amountPaise: number,
    reference: string,
    actorUserId: string,
  ): Promise<Payment> {
    return this.apply(tx, bookingId, {
      method: 'BANK_TRANSFER',
      collectedBy: null,
      provider: 'BANK',
      reference: reference.trim(),
      amountPaise,
      actorUserId,
    });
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
    await this.assertWithinBalance(tx, bookingId, invoice, p.amountPaise);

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
    await this.post(tx, financials, invoice, payment, 'payment.recorded', p.actorUserId, null);
    return payment;
  }

  /** Ledger entries, booking payment status and the audit row for money that has arrived. */
  private async post(
    tx: EntityManager,
    financials: BookingFinancials,
    invoice: Invoice,
    payment: Payment,
    auditAction: 'payment.recorded' | 'payment.captured',
    actorUserId: string | null,
    reason: string | null,
  ): Promise<void> {
    const base = { bookingId: payment.bookingId, invoiceId: invoice.id, paymentId: payment.id };
    const entries =
      payment.collectedBy === 'CREW'
        ? [
            {
              ...base,
              account: 'CUSTOMER_RECEIVABLE' as const,
              amountPaise: -payment.amountPaise,
              organizationId: invoice.hospitalOrganizationId,
              entryType: 'CASH_COLLECTED_BY_PARTNER',
            },
            {
              ...base,
              account: 'PARTNER_PAYABLE' as const,
              amountPaise: -payment.amountPaise,
              organizationId: invoice.partnerOrganizationId,
              entryType: 'CASH_COLLECTED_BY_PARTNER',
            },
          ]
        : [
            {
              ...base,
              account: 'CASH_AND_BANK' as const,
              amountPaise: payment.amountPaise,
              organizationId: null,
              entryType: 'PAYMENT',
            },
            {
              ...base,
              account: 'CUSTOMER_RECEIVABLE' as const,
              amountPaise: -payment.amountPaise,
              organizationId: invoice.hospitalOrganizationId,
              entryType: 'PAYMENT',
            },
          ];
    await tx.getRepository(LedgerEntry).insert(entries);
    await this.updateStatus(tx, financials, invoice);
    await this.audit.record(
      {
        action: auditAction,
        entityType: 'booking',
        entityId: payment.bookingId,
        organizationId: invoice.hospitalOrganizationId,
        actorUserId,
        reason,
        metadata: {
          paymentId: payment.id,
          method: payment.method,
          collectedBy: payment.collectedBy,
          amountPaise: payment.amountPaise,
        },
      },
      tx,
    );
  }

  private async assertWithinBalance(
    tx: EntityManager,
    bookingId: string,
    invoice: Invoice,
    amountPaise: number,
  ): Promise<void> {
    const paid = await this.netPaid(tx, bookingId);
    if (paid + amountPaise > invoice.totalPaise) {
      throw new ConflictException(
        `Payment exceeds the outstanding balance (${invoice.totalPaise - paid} paise)`,
      );
    }
  }

  // --- Gateway webhooks ------------------------------------------------------------

  /**
   * Verifies and processes a provider webhook exactly once per provider event
   * (DRD §7 "webhook verification and idempotent payment posting").
   * Business rejections (e.g. overpayment) are recorded and acknowledged so the
   * gateway does not retry forever; they appear in reconciliation.
   *
   * `payment.authorised` records money the gateway holds (no ledger yet, D-18),
   * `payment.failed` records the failure with a short reason, and
   * `payment.succeeded` posts the money, capturing an authorised payment that
   * carries the same reference.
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
    // reference, not the event id, decides whether it was already recorded.
    const handled = ['payment.authorised', 'payment.succeeded', 'payment.failed'];
    const known = handled.includes(payload.type)
      ? await this.dataSource.query<{ id: string; status: string }[]>(
          'SELECT id, status FROM payments WHERE provider = $1 AND provider_reference = $2',
          [provider, String(payload.reference)],
        )
      : [];
    if (
      known.length > 0 &&
      !(payload.type === 'payment.succeeded' && known[0].status === 'AUTHORISED')
    ) {
      outcome = 'DUPLICATE_PAYMENT';
    } else if (payload.type === 'payment.succeeded') {
      try {
        await this.dataSource.transaction(async (tx) => {
          if (known.length > 0) {
            await this.captureAuthorised(tx, known[0].id, null, null);
          } else {
            await this.apply(tx, payload.bookingId, {
              method: 'GATEWAY',
              collectedBy: null,
              provider,
              reference: String(payload.reference),
              amountPaise: Number(payload.amountPaise),
              actorUserId: null,
            });
          }
        });
        outcome = 'PAYMENT_RECORDED';
      } catch (error) {
        if (isUniqueViolation(error)) return { outcome: 'PAYMENT_RECORDED', duplicate: true };
        outcome = `REJECTED: ${error instanceof Error ? error.message : 'unknown'}`.slice(0, 30);
      }
    } else if (payload.type === 'payment.authorised' || payload.type === 'payment.failed') {
      const status = payload.type === 'payment.authorised' ? 'AUTHORISED' : 'FAILED';
      try {
        await this.dataSource.transaction((tx) =>
          this.recordGatewayState(tx, provider, payload, status),
        );
        outcome = status === 'AUTHORISED' ? 'PAYMENT_AUTHORISED' : 'PAYMENT_FAILED';
      } catch (error) {
        if (isUniqueViolation(error)) return { outcome: 'DUPLICATE_PAYMENT', duplicate: true };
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

  /** An authorised or failed payment from the gateway. Neither touches the ledger. */
  private async recordGatewayState(
    tx: EntityManager,
    provider: string,
    payload: TestWebhookPayload,
    status: 'AUTHORISED' | 'FAILED',
  ): Promise<void> {
    const amountPaise = Number(payload.amountPaise);
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('amountPaise must be a positive whole number');
    }
    const invoice = await tx
      .getRepository(Invoice)
      .findOne({ where: { bookingId: payload.bookingId } });
    const repo = tx.getRepository(Payment);
    const payment = await repo.save(
      repo.create({
        bookingId: payload.bookingId,
        invoiceId: invoice?.id ?? null,
        method: 'GATEWAY',
        collectedBy: null,
        provider,
        providerReference: String(payload.reference),
        amountPaise,
        refundedPaise: 0,
        status,
        failureReason: status === 'FAILED' ? (cleanReason(payload.reason) ?? 'Declined') : null,
        recordedByUserId: null,
      }),
    );
    await this.audit.record(
      {
        action: status === 'AUTHORISED' ? 'payment.authorised' : 'payment.failed',
        entityType: 'booking',
        entityId: payment.bookingId,
        organizationId: invoice?.hospitalOrganizationId ?? null,
        actorUserId: null,
        metadata: { paymentId: payment.id, amountPaise, failureReason: payment.failureReason },
      },
      tx,
    );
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

  // --- Capture (E4.17) ---------------------------------------------------------------

  /**
   * Staff capture of an authorised gateway payment (D-18). The invoice is issued in
   * the same transaction when it is not yet. One payment, one invoice and one set
   * of ledger entries per key: a replay returns the first result.
   */
  async capture(
    bookingId: string,
    actorUserId: string,
    key: string | undefined,
    reason: string | null,
  ): Promise<{ value: CaptureResult; replayed: boolean }> {
    // Idempotent actions reference the booking, so an unknown id is a 404 here, not a database error.
    const [known] = await this.dataSource.query<{ id: string }[]>(
      'SELECT id FROM bookings WHERE id = $1',
      [bookingId],
    );
    if (!known) throw new NotFoundException('Booking not found');
    return this.idempotency.run(
      { actorUserId, key, action: 'payment.capture', bookingId, payload: { reason } },
      () => this.captureNow(bookingId, actorUserId, reason),
    );
  }

  private async captureNow(
    bookingId: string,
    actorUserId: string,
    reason: string | null,
  ): Promise<CaptureResult> {
    const gateway = this.gateway;
    if (!gateway) {
      throw new ConflictException('No payment gateway is configured, so nothing can be captured.');
    }
    return this.dataSource.transaction(async (tx) => {
      const financials = await tx
        .getRepository(BookingFinancials)
        .findOne({ where: { bookingId }, lock: { mode: 'pessimistic_write' } });
      if (!financials) throw new NotFoundException('No billing record for this booking');
      const payment = await tx.getRepository(Payment).findOne({
        where: { bookingId, status: 'AUTHORISED' },
        order: { createdAt: 'DESC' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!payment || !isCapturable(payment.status, financials.billingStatus)) {
        throw new ConflictException('There is no authorised payment to capture for this booking.');
      }
      let invoice = await tx.getRepository(Invoice).findOne({ where: { bookingId } });
      if (!invoice) invoice = await this.billing.issueInvoiceIn(tx, bookingId, actorUserId);
      await this.assertWithinBalance(tx, bookingId, invoice, payment.amountPaise);

      let gatewayReference: string;
      try {
        ({ gatewayReference } = await gateway.capture({
          providerReference: payment.providerReference as string,
          amountPaise: payment.amountPaise,
        }));
      } catch (error) {
        if (error instanceof GatewayError) {
          throw new BadGatewayException(
            'The payment gateway did not capture the payment. Nothing was changed; try again with the same key.',
          );
        }
        throw error;
      }
      await this.markCaptured(tx, payment, invoice, actorUserId, reason);
      return {
        paymentId: payment.id,
        bookingId,
        amountPaise: payment.amountPaise,
        invoiceNumber: invoice.number,
        gatewayMode: gateway.isMock ? 'mock' : 'live',
        gatewayReference,
      };
    });
  }

  /** A `payment.succeeded` webhook for a payment that was authorised earlier. */
  private async captureAuthorised(
    tx: EntityManager,
    paymentId: string,
    actorUserId: string | null,
    reason: string | null,
  ): Promise<void> {
    const peek = await tx.getRepository(Payment).findOneOrFail({ where: { id: paymentId } });
    const financials = await tx
      .getRepository(BookingFinancials)
      .findOne({ where: { bookingId: peek.bookingId }, lock: { mode: 'pessimistic_write' } });
    if (!financials) throw new ConflictException('No billing record for this booking');
    const payment = await tx
      .getRepository(Payment)
      .findOneOrFail({ where: { id: paymentId }, lock: { mode: 'pessimistic_write' } });
    if (payment.status !== 'AUTHORISED')
      throw new ConflictException('Payment is no longer authorised');
    let invoice = await tx
      .getRepository(Invoice)
      .findOne({ where: { bookingId: payment.bookingId } });
    if (!invoice) {
      if (financials.billingStatus !== 'AWAITING_INVOICE') {
        throw new ConflictException('The invoice is not ready yet');
      }
      invoice = await this.billing.issueInvoiceIn(tx, payment.bookingId, actorUserId);
    }
    await this.assertWithinBalance(tx, payment.bookingId, invoice, payment.amountPaise);
    await this.markCaptured(tx, payment, invoice, actorUserId, reason);
  }

  private async markCaptured(
    tx: EntityManager,
    payment: Payment,
    invoice: Invoice,
    actorUserId: string | null,
    reason: string | null,
  ): Promise<void> {
    payment.status = 'SUCCEEDED';
    payment.capturedAt = new Date();
    payment.invoiceId = invoice.id;
    payment.recordedByUserId = actorUserId;
    await tx.getRepository(Payment).save(payment);
    const financials = await tx
      .getRepository(BookingFinancials)
      .findOneOrFail({ where: { bookingId: payment.bookingId } });
    await this.post(tx, financials, invoice, payment, 'payment.captured', actorUserId, reason);
  }

  // --- Retry link (E4.18) --------------------------------------------------------------

  /**
   * Tells the person who booked that a payment did not go through. The notification
   * adapter delivers it; the development adapter only records it. No link is
   * invented: the patient app has no payment screen yet (OQ-020).
   */
  async sendRetryLink(
    bookingId: string,
    actorUserId: string,
  ): Promise<{ paymentId: string; retryLinkSentAt: string }> {
    return this.dataSource.transaction(async (tx) => {
      await tx
        .getRepository(BookingFinancials)
        .findOne({ where: { bookingId }, lock: { mode: 'pessimistic_write' } });
      const payments = await tx
        .getRepository(Payment)
        .find({ where: { bookingId }, order: { createdAt: 'DESC' } });
      const failed = payments.find((p) => p.status === 'FAILED');
      if (!failed) throw new ConflictException('This booking has no failed payment.');
      if (payments.some((p) => p.status === 'AUTHORISED' || p.status === 'SUCCEEDED')) {
        throw new ConflictException('A later payment for this booking has not failed.');
      }
      const [booking] = await tx.query<{ reference: string; requested_by_user_id: string }[]>(
        'SELECT reference, requested_by_user_id FROM bookings WHERE id = $1',
        [bookingId],
      );
      if (!booking) throw new NotFoundException('Booking not found');
      const sentAt = new Date();
      failed.retryLinkSentAt = sentAt;
      await tx.getRepository(Payment).save(failed);
      await this.notifications.create(tx, {
        event: 'PAYMENT_RETRY_LINK',
        recipientUserIds: [booking.requested_by_user_id],
        variables: { reference: booking.reference, amount: formatRupees(failed.amountPaise) },
        bookingId,
        sourceKey: `retry:${failed.id}:${sentAt.getTime()}`,
      });
      await this.audit.record(
        {
          action: 'payment.retry_link_sent',
          entityType: 'booking',
          entityId: bookingId,
          actorUserId,
          metadata: { paymentId: failed.id, amountPaise: failed.amountPaise },
        },
        tx,
      );
      return { paymentId: failed.id, retryLinkSentAt: sentAt.toISOString() };
    });
  }

  // --- Refunds ----------------------------------------------------------------------

  /**
   * Manual, authorised refund of money received by the platform. Refund policy
   * (when and how much) is not defined by the client yet (OQ-019), so nothing is
   * automatic. It needs an Idempotency-Key and a reason, goes to the gateway only
   * for gateway payments, posts reversing cash entries and issues one credit note.
   */
  async refund(
    paymentId: string,
    amountPaise: number,
    reason: string,
    actorUserId: string,
    key: string | undefined,
  ): Promise<{ value: RefundResult; replayed: boolean }> {
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('amountPaise must be a positive whole number');
    }
    const payment = await this.dataSource
      .getRepository(Payment)
      .findOne({ where: { id: paymentId } });
    if (!payment) throw new NotFoundException('Payment not found');
    return this.idempotency.run(
      {
        actorUserId,
        key,
        action: 'payment.refund',
        bookingId: payment.bookingId,
        payload: { paymentId, amountPaise, reason: reason.trim() },
      },
      () => this.refundNow(payment.bookingId, paymentId, amountPaise, reason.trim(), actorUserId),
    );
  }

  private async refundNow(
    bookingId: string,
    paymentId: string,
    amountPaise: number,
    reason: string,
    actorUserId: string,
  ): Promise<RefundResult> {
    return this.dataSource.transaction(async (tx) => {
      const financials = await tx.getRepository(BookingFinancials).findOne({
        where: { bookingId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!financials) throw new NotFoundException('No billing record for this booking');
      const payment = await tx
        .getRepository(Payment)
        .findOne({ where: { id: paymentId }, lock: { mode: 'pessimistic_write' } });
      if (!payment) throw new NotFoundException('Payment not found');
      const problem = refundProblem({
        amountPaise,
        paymentAmountPaise: payment.amountPaise,
        paymentRefundedPaise: payment.refundedPaise,
        paymentStatus: payment.status,
        collectedBy: payment.collectedBy,
      });
      if (problem) throw new ConflictException(problem);

      let gatewayMode: GatewayMode = 'not_used';
      if (payment.method === 'GATEWAY') {
        const gateway = this.gateway;
        if (!gateway) {
          throw new ConflictException(
            'No payment gateway is configured, so this cannot be refunded.',
          );
        }
        try {
          await gateway.refund({
            providerReference: payment.providerReference as string,
            amountPaise,
            reason,
          });
        } catch (error) {
          if (error instanceof GatewayError) {
            throw new BadGatewayException(
              'The payment gateway did not process the refund. Nothing was changed; try again with the same key.',
            );
          }
          throw error;
        }
        gatewayMode = gateway.isMock ? 'mock' : 'live';
      }

      payment.refundedPaise += amountPaise;
      await tx.getRepository(Payment).save(payment);
      const refunds = tx.getRepository(Refund);
      const refund = await refunds.save(
        refunds.create({ paymentId, amountPaise, reason, createdByUserId: actorUserId }),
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
      const number = await nextDocumentNumber(
        tx,
        'CREDIT_NOTE',
        fiscalYear(new Date(), this.timeZone),
      );
      const notes = tx.getRepository(CreditNote);
      const creditNote = await notes.save(
        notes.create({
          number,
          bookingId: payment.bookingId,
          invoiceId: invoice.id,
          refundId: refund.id,
          amountPaise,
          reason,
          issuedByUserId: actorUserId,
        }),
      );
      await this.updateStatus(tx, financials, invoice);
      await this.audit.record(
        {
          action: 'payment.refunded',
          entityType: 'booking',
          entityId: payment.bookingId,
          organizationId: invoice.hospitalOrganizationId,
          actorUserId,
          reason,
          metadata: {
            paymentId,
            refundId: refund.id,
            amountPaise,
            creditNoteNumber: number,
            gatewayMode,
          },
        },
        tx,
      );
      return {
        refundId: refund.id,
        amountPaise,
        creditNoteId: creditNote.id,
        creditNoteNumber: number,
        gatewayMode,
      };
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
