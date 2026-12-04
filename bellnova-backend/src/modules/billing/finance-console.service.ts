import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { formatRupees } from '../notifications/templates';
import { BillingService, fiscalYear } from './billing.service';
import type { TariffPlan } from './billing.entities';
import type {
  AgreementResponse,
  CreditNotePageResponse,
  FinanceBillResponse,
  FinanceSettingsResponse,
  FinanceSummaryResponse,
  InvoicePageResponse,
  LedgerResponse,
  NeedsActionItem,
  PaymentPageResponse,
  PaymentRowResponse,
  RetryLinkResponse,
  TariffPlanResponse,
} from './dto/finance-console.dto';
import {
  derivePaymentState,
  isCapturable,
  parseCancellationRule,
  type PaymentState,
} from './finance-rules';
import { columns, sideOf, totals, type PostingLine } from './ledger-rules';
import { PaymentsService } from './payments.service';
import { SettlementsService } from './settlements.service';
import { TariffsService } from './tariffs.service';
import { FINANCE_SETTINGS } from '../platform-config/config-rules';

const MAX_ROWS = 2000;
const escapeLike = (q: string): string => q.trim().replace(/[\\%_]/g, '\\$&');
const iso = (value: unknown): string | null =>
  value ? new Date(value as string).toISOString() : null;

const SETTING_LABELS: Record<string, string> = {
  CANCELLATION_FEE_RULE: 'Cancellation fee rule',
};

export const toTariffResponse = (plan: TariffPlan): TariffPlanResponse => ({
  id: plan.id,
  name: plan.name,
  versionLabel: plan.versionLabel,
  serviceCategory: plan.serviceCategoryCode,
  channel: plan.channel,
  hospitalOrganizationId: plan.hospitalOrganizationId,
  status: plan.status,
  baseFarePaise: plan.baseFarePaise,
  includedKm: Number(plan.includedKm),
  perKmPaise: plan.perKmPaise,
  waitingFreeMinutes: plan.waitingFreeMinutes,
  waitingPerMinutePaise: plan.waitingPerMinutePaise,
  categoryMultiplier: Number(plan.categoryMultiplier),
  crewEquipmentChargePaise: plan.crewEquipmentChargePaise,
  nightSurchargePercent: Number(plan.nightSurchargePercent),
  nightStart: plan.nightStart,
  nightEnd: plan.nightEnd,
  taxPercent: Number(plan.taxPercent),
  roadFactor: Number(plan.roadFactor),
  signoffReference: plan.signoffReference,
  effectiveFrom: plan.effectiveFrom,
  signedOffAt: iso(plan.signedOffAt),
  createdByUserId: plan.createdByUserId,
  activatedAt: iso(plan.activatedAt),
  retiredAt: iso(plan.retiredAt),
  isPlaceholder: plan.isPlaceholder,
  createdAt: new Date(plan.createdAt).toISOString(),
});

interface PaymentFactsRow {
  id: string;
  booking_id: string;
  method: 'CASH' | 'BANK_TRANSFER' | 'GATEWAY';
  status: 'AUTHORISED' | 'SUCCEEDED' | 'FAILED';
  amount_paise: string;
  refunded_paise: string;
  created_at: Date;
  retry_link_sent_at: Date | null;
}

interface BookingFinanceRow {
  booking_id: string;
  billing_status: string;
  payment_status: string;
  updated_at: Date;
  reference: string;
  channel: 'PATIENT' | 'HOSPITAL';
  booking_status: string;
  service_category_code: string;
  partner_name: string | null;
  invoice_id: string | null;
  invoice_total: string | null;
}

/**
 * Read models and small orchestrations for the Finance console (F-01 to F-06). Every figure comes from the
 * billing tables; the console never recomputes money. Bookings are read live and never copied (rule 2).
 */
@Injectable()
export class FinanceConsoleService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly tariffs: TariffsService,
    private readonly billing: BillingService,
    private readonly payments: PaymentsService,
    private readonly settlements: SettlementsService,
    private readonly notifications: NotificationsService,
  ) {}

  private get timeZone(): string {
    return this.config.get('COMPLIANCE_TIMEZONE', { infer: true });
  }

  private adapterMode(name: 'NOTIFICATIONS_SMS_PROVIDER' | 'NOTIFICATIONS_EMAIL_PROVIDER'): string {
    return this.config.get(name, { infer: true }) === 'development' ? 'mock' : 'not_configured';
  }

  // --- F-02 -----------------------------------------------------------------------------------

  async listTariffs(): Promise<TariffPlanResponse[]> {
    return (await this.tariffs.list()).map(toTariffResponse);
  }

  // --- F-04 payments --------------------------------------------------------------------------

  /** One derived row per booking with billing relevance (P4-D5). Bounded: the newest 2000. */
  private async paymentRows(q?: string): Promise<(PaymentRowResponse & { _refunded: boolean })[]> {
    const params: unknown[] = [];
    let where = '';
    if (q?.trim()) {
      params.push(`%${escapeLike(q)}%`);
      where = `AND (b.reference ILIKE $1 OR po.name ILIKE $1)`;
    }
    const rows = await this.dataSource.query<BookingFinanceRow[]>(
      `SELECT f.booking_id, f.billing_status, f.payment_status, f.updated_at,
              b.reference, b.channel, b.status AS booking_status, b.service_category_code,
              po.name AS partner_name, i.id AS invoice_id, i.total_paise::text AS invoice_total
         FROM booking_financials f
         JOIN bookings b ON b.id = f.booking_id
         LEFT JOIN organizations po ON po.id = b.assigned_organization_id
         LEFT JOIN invoices i ON i.booking_id = f.booking_id
        WHERE (f.billing_status <> 'QUOTE_REQUIRED'
               OR EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = f.booking_id))
          ${where}
        ORDER BY f.updated_at DESC
        LIMIT ${MAX_ROWS}`,
      params,
    );
    if (rows.length === 0) return [];
    const payments = await this.dataSource.query<PaymentFactsRow[]>(
      `SELECT id, booking_id, method, status, amount_paise::text, refunded_paise::text, created_at, retry_link_sent_at
         FROM payments WHERE booking_id = ANY($1::uuid[]) ORDER BY created_at`,
      [rows.map((r) => r.booking_id)],
    );
    const byBooking = new Map<string, PaymentFactsRow[]>();
    for (const p of payments)
      byBooking.set(p.booking_id, [...(byBooking.get(p.booking_id) ?? []), p]);

    return rows.map((r) => {
      const mine = byBooking.get(r.booking_id) ?? [];
      const state = derivePaymentState({
        billingStatus: r.billing_status,
        paymentStatus: r.payment_status,
        payerType: r.channel,
        bookingStatus: r.booking_status,
        invoiced: r.invoice_id !== null,
        payments: mine.map((p) => ({
          status: p.status,
          createdAt: new Date(p.created_at).toISOString(),
          retryLinkSentAt: iso(p.retry_link_sent_at),
        })),
      });
      const latest = mine.at(-1);
      const pending = [...mine].reverse().find((p) => p.status !== 'SUCCEEDED');
      return {
        bookingId: r.booking_id,
        reference: r.reference,
        channel: r.channel,
        serviceCategory: r.service_category_code,
        partnerName: r.partner_name,
        amountPaise: r.invoice_total
          ? Number(r.invoice_total)
          : pending
            ? Number(pending.amount_paise)
            : null,
        method: latest?.method ?? null,
        state,
        capturable:
          mine.some((p) => p.status === 'AUTHORISED') &&
          isCapturable('AUTHORISED', r.billing_status),
        updatedAt: new Date(r.updated_at).toISOString(),
        _refunded: mine.some((p) => Number(p.refunded_paise) > 0),
      };
    });
  }

  async listPayments(query: {
    page: number;
    pageSize: number;
    filter?: string;
    q?: string;
  }): Promise<PaymentPageResponse> {
    const rows = await this.paymentRows(query.q);
    const states: Record<string, PaymentState[] | null> = {
      ALL: null,
      NEEDS_ACTION: ['AWAITING_CAPTURE', 'FAILED'],
      CAPTURED: ['CAPTURED'],
      FAILED: ['FAILED', 'RETRY_SENT'],
      REFUNDS: null,
    };
    const filter = query.filter ?? 'ALL';
    const wanted = states[filter];
    const filtered = rows.filter((r) =>
      filter === 'REFUNDS'
        ? r._refunded || r.state === 'REFUNDED'
        : !wanted || wanted.includes(r.state as PaymentState),
    );
    const start = (query.page - 1) * query.pageSize;
    return {
      items: filtered.slice(start, start + query.pageSize).map(({ _refunded, ...row }) => row),
      page: query.page,
      pageSize: query.pageSize,
      total: filtered.length,
    };
  }

  // --- F-01 summary ---------------------------------------------------------------------------

  async summary(gatewayMode: string): Promise<FinanceSummaryResponse> {
    const [collected] = await this.dataSource.query<{ paise: string; n: number }[]>(
      `SELECT COALESCE(sum(amount_paise - refunded_paise), 0)::text AS paise, count(*)::int AS n
         FROM payments WHERE status = 'SUCCEEDED'`,
    );
    const [ledger] = await this.dataSource.query<{ payable: string; revenue: string }[]>(
      `SELECT COALESCE(sum(amount_paise) FILTER (WHERE account = 'PARTNER_PAYABLE'), 0)::text AS payable,
              COALESCE(sum(amount_paise) FILTER (WHERE account = 'PLATFORM_REVENUE'), 0)::text AS revenue
         FROM ledger_entries`,
    );
    const rows = await this.paymentRows();
    const awaiting = rows.filter((r) => r.state === 'AWAITING_CAPTURE');
    const failed = rows.filter((r) => r.state === 'FAILED' || r.state === 'RETRY_SENT');

    const needsAction: NeedsActionItem[] = [
      ...awaiting.slice(0, 20).map((r) => ({
        kind: 'CAPTURE',
        title: 'Capture payment',
        bookingId: r.bookingId,
        detail: r.reference,
      })),
      ...rows
        .filter((r) => r.state === 'FAILED')
        .slice(0, 20)
        .map((r) => ({
          kind: 'FAILED_PAYMENT',
          title: 'Failed payment',
          bookingId: r.bookingId,
          detail: r.reference,
        })),
      ...rows
        .filter((r) => r.state === 'CANCELLED' && r.amountPaise !== null)
        .slice(0, 20)
        .map((r) => ({
          kind: 'CANCELLATION',
          title: 'Cancellation to process',
          bookingId: r.bookingId,
          detail: r.reference,
        })),
    ];
    const [decisions] = await this.dataSource.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM booking_financials
        WHERE needs_review OR billing_status = 'AWAITING_INVOICE'`,
    );
    if (decisions.n > 0) {
      needsAction.push({
        kind: 'FINANCE_DECISION',
        title: 'Bookings needing a finance decision',
        bookingId: null,
        detail: `${decisions.n} booking${decisions.n === 1 ? '' : 's'}`,
      });
    }
    const waiting = await this.dataSource.query<{ label: string | null; status: string }[]>(
      `SELECT DISTINCT version_label AS label, status FROM tariff_plans
        WHERE status IN ('DRAFT', 'PENDING_SIGNOFF', 'APPROVED') ORDER BY 1, 2`,
    );
    for (const w of waiting) {
      needsAction.push({
        kind: 'TARIFF_VERSION',
        title: 'Tariff version waiting',
        bookingId: null,
        detail: `${w.label ?? 'Unlabelled'} · ${w.status}`,
      });
    }

    let exceptions: number | null = null;
    try {
      const recon = await this.settlements.reconciliation(true);
      exceptions = recon.invoices.length + (recon.ledgerBalanced ? 0 : 1);
    } catch {
      exceptions = null; // Phase 5 owns reconciliation; show nothing rather than a guess.
    }

    const [placeholders] = await this.dataSource.query<{ n: number }[]>(
      `SELECT ((SELECT count(*) FROM tariff_plans WHERE is_placeholder AND status <> 'RETIRED')
             + (SELECT count(*) FROM partner_agreements WHERE is_placeholder AND status = 'ACTIVE'))::int AS n`,
    );

    return {
      kpis: {
        collectedPaise: Number(collected.paise),
        collectedCount: collected.n,
        awaitingCaptureCount: awaiting.length,
        awaitingCapturePaise: awaiting.reduce((sum, r) => sum + (r.amountPaise ?? 0), 0),
        failedCount: failed.length,
        openPartnerPayablePaise: Number(ledger.payable),
        platformRevenuePaise: Number(ledger.revenue),
        reconciliationExceptions: exceptions,
      },
      needsAction,
      gateway: { mode: gatewayMode },
      hasPlaceholders: placeholders.n > 0,
    };
  }

  // --- F-03 settings ----------------------------------------------------------------------------

  async settings(): Promise<FinanceSettingsResponse> {
    const settings = await this.dataSource.query<
      {
        key: string;
        value: number | Record<string, number> | null;
        is_placeholder: boolean;
        open_question: string | null;
      }[]
    >(
      `SELECT key, value, is_placeholder, open_question FROM platform_settings WHERE key = ANY($1) ORDER BY key`,
      [[...FINANCE_SETTINGS]],
    );
    const plans = await this.dataSource.query<
      {
        id: string;
        name: string;
        service_category_code: string;
        version_label: string | null;
        status: string;
        tax_percent: string;
        is_placeholder: boolean;
      }[]
    >(
      `SELECT id, name, service_category_code, version_label, status, tax_percent, is_placeholder
         FROM tariff_plans WHERE status <> 'RETIRED' ORDER BY service_category_code, created_at DESC`,
    );
    const agreements = await this.dataSource.query<
      {
        organization_id: string;
        name: string;
        platform_fee_percent: string | null;
        platform_fee_fixed_paise: string | null;
        settlement_cycle: string | null;
        settlement_delay_days: number | null;
        effective_from: string | null;
        is_placeholder: boolean | null;
      }[]
    >(
      `SELECT o.id AS organization_id, o.name, a.platform_fee_percent, a.platform_fee_fixed_paise::text,
              a.settlement_cycle, a.settlement_delay_days, a.effective_from::text, a.is_placeholder
         FROM organizations o
         LEFT JOIN partner_agreements a ON a.organization_id = o.id AND a.status = 'ACTIVE'
        WHERE o.type = 'FLEET_PARTNER' ORDER BY lower(o.name)`,
    );
    const pending = await this.dataSource.query<
      {
        id: string;
        payload: { key: string; value: Record<string, number> };
        reason: string;
        sign_off_reference: string;
        proposed_by: string;
        proposed_at: Date;
      }[]
    >(
      `SELECT id, payload, reason, sign_off_reference, proposed_by, proposed_at
         FROM config_change_requests
        WHERE status = 'PENDING_APPROVAL' AND target = 'SETTING' AND payload->>'key' = ANY($1)
        ORDER BY proposed_at`,
      [[...FINANCE_SETTINGS]],
    );
    const year = fiscalYear(new Date(), this.timeZone);

    const agreementRows: AgreementResponse[] = agreements.map((a) => ({
      organizationId: a.organization_id,
      organizationName: a.name,
      platformFeePercent: a.platform_fee_percent === null ? null : Number(a.platform_fee_percent),
      platformFeeFixedPaise:
        a.platform_fee_fixed_paise === null ? null : Number(a.platform_fee_fixed_paise),
      settlementCycle: a.settlement_cycle,
      settlementDelayDays: a.settlement_delay_days,
      effectiveFrom: a.effective_from,
      isPlaceholder: a.is_placeholder === true,
    }));
    const planRows = plans.map((p) => ({
      planId: p.id,
      name: p.name,
      serviceCategory: p.service_category_code,
      versionLabel: p.version_label,
      status: p.status,
      taxPercent: Number(p.tax_percent),
      isPlaceholder: p.is_placeholder,
    }));

    const placeholders: FinanceSettingsResponse['placeholders'] = [
      ...settings
        .filter((s) => s.is_placeholder)
        .map((s) => ({
          kind: 'SETTING',
          label: SETTING_LABELS[s.key] ?? s.key,
          openQuestion: s.open_question,
        })),
      ...[
        ...new Set(planRows.filter((p) => p.isPlaceholder).map((p) => p.versionLabel ?? p.name)),
      ].map((label) => ({ kind: 'TARIFF', label: `Tariff ${label}`, openQuestion: 'OQ-019' })),
      ...agreementRows
        .filter((a) => a.isPlaceholder)
        .map((a) => ({
          kind: 'AGREEMENT',
          label: `Agreement with ${a.organizationName}`,
          openQuestion: 'OQ-019',
        })),
    ];

    return {
      settings: settings.map((s) => ({
        key: s.key,
        label: SETTING_LABELS[s.key] ?? s.key,
        value: s.value ?? undefined,
        isPlaceholder: s.is_placeholder,
        openQuestion: s.open_question,
        inEffect: s.value !== null,
      })),
      fixed: [
        {
          label: 'Customer invoice numbers',
          value: `BN/${year}/000001, then one number up each time, a new series every financial year`,
          note: 'Fixed by decision D-19; the format is not a setting.',
        },
        {
          label: 'Credit notes and hospital invoices',
          value: `CN/${year}/000001 and HI/${year}/000001, in their own series`,
          note: 'Fixed by decision D-20.',
        },
        {
          label: 'Rounding',
          value: 'Every total rounds to the nearest rupee; the rounding is its own line',
          note: 'Built into the fare calculator; the same code prices estimates and final fares.',
        },
      ],
      planTax: planRows,
      agreements: agreementRows,
      placeholders,
      pendingChanges: pending.map((r) => ({
        id: r.id,
        key: r.payload.key,
        label: SETTING_LABELS[r.payload.key] ?? r.payload.key,
        value: r.payload.value,
        reason: r.reason,
        signOffReference: r.sign_off_reference,
        proposedByUserId: r.proposed_by,
        proposedAt: new Date(r.proposed_at).toISOString(),
      })),
    };
  }

  // --- F-04.2 bill ----------------------------------------------------------------------------

  async financeBill(bookingId: string): Promise<FinanceBillResponse> {
    const [booking] = await this.dataSource.query<
      {
        id: string;
        reference: string;
        channel: 'PATIENT' | 'HOSPITAL';
        status: string;
        service_category_code: string;
        partner_name: string | null;
        hospital_name: string | null;
      }[]
    >(
      `SELECT b.id, b.reference, b.channel, b.status, b.service_category_code,
              po.name AS partner_name, ho.name AS hospital_name
         FROM bookings b
         LEFT JOIN organizations po ON po.id = b.assigned_organization_id
         LEFT JOIN organizations ho ON ho.id = b.hospital_organization_id
        WHERE b.id = $1`,
      [bookingId],
    );
    if (!booking) throw new NotFoundException('Booking not found');

    const base = await this.billing.bill(bookingId);
    const [tariff] = await this.dataSource.query<
      { id: string; name: string; version_label: string | null; is_placeholder: boolean }[]
    >(
      `SELECT t.id, t.name, t.version_label, t.is_placeholder
         FROM fare_quotes q JOIN tariff_plans t ON t.id = q.tariff_plan_id
        WHERE q.booking_id = $1 ORDER BY q.version DESC LIMIT 1`,
      [bookingId],
    );
    const payments = await this.dataSource.query<
      {
        id: string;
        method: string;
        status: 'AUTHORISED' | 'SUCCEEDED' | 'FAILED';
        amount_paise: string;
        refunded_paise: string;
        provider_reference: string | null;
        failure_reason: string | null;
        collected_by: string | null;
        created_at: Date;
        captured_at: Date | null;
        retry_link_sent_at: Date | null;
      }[]
    >(
      `SELECT id, method, status, amount_paise::text, refunded_paise::text, provider_reference, failure_reason,
              collected_by, created_at, captured_at, retry_link_sent_at
         FROM payments WHERE booking_id = $1 ORDER BY created_at`,
      [bookingId],
    );
    const refunds = await this.dataSource.query<
      { id: string; payment_id: string; amount_paise: string; reason: string; created_at: Date }[]
    >(
      `SELECT r.id, r.payment_id, r.amount_paise::text, r.reason, r.created_at
         FROM refunds r JOIN payments p ON p.id = r.payment_id WHERE p.booking_id = $1 ORDER BY r.created_at`,
      [bookingId],
    );
    const creditNotes = await this.creditNoteRows('WHERE c.booking_id = $1', [bookingId]);
    const ledger = await this.ledgerRows('WHERE e.booking_id = $1', [bookingId], 'ASC');
    const rule = await this.cancellationRule();

    const mode = this.payments.gatewayMode;
    const paymentState = derivePaymentState({
      billingStatus: base.billingStatus,
      paymentStatus: base.paymentStatus,
      payerType: booking.channel,
      bookingStatus: booking.status,
      invoiced: base.invoice !== null,
      payments: payments.map((p) => ({
        status: p.status,
        createdAt: new Date(p.created_at).toISOString(),
        retryLinkSentAt: iso(p.retry_link_sent_at),
      })),
    });
    const uninvoicedCancelled =
      booking.status === 'CANCELLED' &&
      (base.billingStatus === 'NOT_BILLABLE' || base.billingStatus === 'QUOTE_REQUIRED');

    return {
      ...base,
      booking: {
        id: booking.id,
        reference: booking.reference,
        channel: booking.channel,
        status: booking.status,
        serviceCategory: booking.service_category_code,
        partnerName: booking.partner_name,
        hospitalName: booking.hospital_name,
      },
      tariff: tariff
        ? {
            id: tariff.id,
            name: tariff.name,
            versionLabel: tariff.version_label,
            isPlaceholder: tariff.is_placeholder,
          }
        : null,
      paymentState,
      capturable:
        payments.some((p) => p.status === 'AUTHORISED') &&
        isCapturable('AUTHORISED', base.billingStatus),
      cancellationChargeAllowed: uninvoicedCancelled && !('error' in rule),
      cancellationChargeNote: uninvoicedCancelled && 'error' in rule ? rule.error : null,
      gateway: { mode },
      payments: payments.map((p) => ({
        id: p.id,
        method: p.method,
        status: p.status,
        amountPaise: Number(p.amount_paise),
        refundedPaise: Number(p.refunded_paise),
        providerReference: p.provider_reference,
        failureReason: p.failure_reason,
        collectedBy: p.collected_by,
        createdAt: new Date(p.created_at).toISOString(),
        capturedAt: iso(p.captured_at),
        retryLinkSentAt: iso(p.retry_link_sent_at),
      })),
      refunds: refunds.map((r) => ({
        id: r.id,
        paymentId: r.payment_id,
        amountPaise: Number(r.amount_paise),
        reason: r.reason,
        createdAt: new Date(r.created_at).toISOString(),
      })),
      creditNotes,
      ledger,
    };
  }

  // --- Capture / retry / cancellation wrappers ------------------------------------------------

  async retryLink(bookingId: string, actorUserId: string): Promise<RetryLinkResponse> {
    const sent = await this.payments.sendRetryLink(bookingId, actorUserId);
    return { ...sent, adapterMode: this.adapterMode('NOTIFICATIONS_SMS_PROVIDER') };
  }

  async cancellationCharge(
    bookingId: string,
    reason: string,
    actorUserId: string,
  ): Promise<FinanceBillResponse> {
    const rule = await this.cancellationRule();
    if ('error' in rule) throw new ConflictException(rule.error);
    await this.billing.chargeCancellation(bookingId, rule, reason.trim(), actorUserId);
    return this.financeBill(bookingId);
  }

  private async cancellationRule() {
    const [row] = await this.dataSource.query<{ value: unknown }[]>(
      `SELECT value FROM platform_settings WHERE key = 'CANCELLATION_FEE_RULE'`,
    );
    return parseCancellationRule(row?.value ?? null);
  }

  // --- F-05 invoices and credit notes ---------------------------------------------------------

  async listInvoices(query: {
    page: number;
    pageSize: number;
    q?: string;
  }): Promise<InvoicePageResponse> {
    const params: unknown[] = [];
    let where = '';
    if (query.q?.trim()) {
      params.push(`%${escapeLike(query.q)}%`);
      where = 'WHERE (i.number ILIKE $1 OR b.reference ILIKE $1)';
    }
    const [{ total }] = await this.dataSource.query<{ total: number }[]>(
      `SELECT count(*)::int AS total FROM invoices i JOIN bookings b ON b.id = i.booking_id ${where}`,
      params,
    );
    const rows = await this.dataSource.query<
      {
        id: string;
        number: string;
        booking_id: string;
        reference: string;
        payer_type: string;
        hospital_name: string | null;
        total_paise: string;
        payment_status: string;
        issued_at: Date;
      }[]
    >(
      `SELECT i.id, i.number, i.booking_id, b.reference, i.payer_type, ho.name AS hospital_name,
              i.total_paise::text, f.payment_status, i.issued_at
         FROM invoices i
         JOIN bookings b ON b.id = i.booking_id
         JOIN booking_financials f ON f.booking_id = i.booking_id
         LEFT JOIN organizations ho ON ho.id = i.hospital_organization_id
         ${where}
        ORDER BY i.issued_at DESC, i.id
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      params,
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        number: r.number,
        bookingId: r.booking_id,
        bookingReference: r.reference,
        payerType: r.payer_type,
        hospitalName: r.hospital_name,
        totalPaise: Number(r.total_paise),
        paymentStatus: r.payment_status,
        issuedAt: new Date(r.issued_at).toISOString(),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  private async creditNoteRows(where: string, params: unknown[], tail = '') {
    const rows = await this.dataSource.query<
      {
        id: string;
        number: string;
        booking_id: string;
        reference: string;
        invoice_id: string;
        invoice_number: string;
        amount_paise: string;
        reason: string;
        issued_at: Date;
      }[]
    >(
      `SELECT c.id, c.number, c.booking_id, b.reference, c.invoice_id, i.number AS invoice_number,
              c.amount_paise::text, c.reason, c.issued_at
         FROM credit_notes c
         JOIN bookings b ON b.id = c.booking_id
         JOIN invoices i ON i.id = c.invoice_id
         ${where}
        ORDER BY c.issued_at DESC, c.id ${tail}`,
      params,
    );
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      bookingId: r.booking_id,
      bookingReference: r.reference,
      invoiceId: r.invoice_id,
      invoiceNumber: r.invoice_number,
      amountPaise: Number(r.amount_paise),
      reason: r.reason,
      issuedAt: new Date(r.issued_at).toISOString(),
    }));
  }

  async listCreditNotes(query: {
    page: number;
    pageSize: number;
    q?: string;
  }): Promise<CreditNotePageResponse> {
    const params: unknown[] = [];
    let where = '';
    if (query.q?.trim()) {
      params.push(`%${escapeLike(query.q)}%`);
      where = 'WHERE (c.number ILIKE $1 OR b.reference ILIKE $1 OR i.number ILIKE $1)';
    }
    const [{ total }] = await this.dataSource.query<{ total: number }[]>(
      `SELECT count(*)::int AS total FROM credit_notes c
         JOIN bookings b ON b.id = c.booking_id JOIN invoices i ON i.id = c.invoice_id ${where}`,
      params,
    );
    const items = await this.creditNoteRows(
      where,
      params,
      `LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
    );
    return { items, page: query.page, pageSize: query.pageSize, total };
  }

  /** Printable invoice as a small HTML page (D-19: no PDF library). Everything is escaped. */
  async invoiceDocument(invoiceId: string): Promise<string> {
    const [row] = await this.dataSource.query<
      {
        number: string;
        issued_at: Date;
        payer_type: string;
        reference: string;
        hospital_name: string | null;
        lines: { description: string; amountPaise: number }[];
        taxable_paise: string;
        tax_paise: string;
        pass_through_paise: string;
        rounding_paise: string;
        total_paise: string;
        placeholder: boolean | null;
      }[]
    >(
      `SELECT i.number, i.issued_at, i.payer_type, b.reference, ho.name AS hospital_name,
              q.lines, i.taxable_paise::text, i.tax_paise::text, i.pass_through_paise::text,
              q.rounding_paise::text, i.total_paise::text, t.is_placeholder AS placeholder
         FROM invoices i
         JOIN bookings b ON b.id = i.booking_id
         JOIN fare_quotes q ON q.id = i.quote_id
         LEFT JOIN tariff_plans t ON t.id = q.tariff_plan_id
         LEFT JOIN organizations ho ON ho.id = i.hospital_organization_id
        WHERE i.id = $1`,
      [invoiceId],
    );
    if (!row) throw new NotFoundException('Invoice not found');

    const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const money = (paise: string | number): string => esc(formatRupees(Number(paise)));
    const date = new Intl.DateTimeFormat('en-IN', {
      timeZone: this.timeZone,
      dateStyle: 'long',
    }).format(new Date(row.issued_at));
    const lineRows = row.lines
      .filter((l) => l.amountPaise !== 0)
      .map(
        (l) => `<tr><td>${esc(l.description)}</td><td class="r">${money(l.amountPaise)}</td></tr>`,
      )
      .join('');
    const billedTo =
      row.payer_type === 'HOSPITAL' ? (row.hospital_name ?? 'Hospital') : 'Patient / requester';

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Invoice ${esc(row.number)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:32px;color:#111}h1{font-size:20px;margin:0 0 4px}
table{border-collapse:collapse;width:100%;margin-top:16px}td,th{padding:6px 0;border-bottom:1px solid #ddd;text-align:left}
.r{text-align:right}.note{margin-top:20px;color:#555;font-size:12px}.warn{background:#fff4d6;padding:8px 12px;margin-bottom:16px}</style></head>
<body>
${row.placeholder ? '<div class="warn"><b>Placeholder values.</b> This invoice was priced from a tariff made up for local testing. It is not a valid tax invoice.</div>' : ''}
<h1>Tax invoice ${esc(row.number)}</h1>
<div>Issued ${esc(date)} · Booking ${esc(row.reference)}</div>
<div>Billed to: ${esc(billedTo)}</div>
<table><tbody>${lineRows}
<tr><th>Taxable amount</th><th class="r">${money(row.taxable_paise)}</th></tr>
<tr><td>Tax</td><td class="r">${money(row.tax_paise)}</td></tr>
<tr><th>Total</th><th class="r">${money(row.total_paise)}</th></tr></tbody></table>
<p class="note">Layout for review. The final invoice format, tax lines and legal details need sign-off (OQ-022).</p>
</body></html>`;
  }

  /** Sends the "invoice issued" message again to the person who booked. */
  async resendInvoice(invoiceId: string, actorUserId: string) {
    return this.dataSource.transaction(async (tx) => {
      const [row] = await tx.query<
        {
          number: string;
          total_paise: string;
          booking_id: string;
          reference: string;
          requested_by_user_id: string;
        }[]
      >(
        `SELECT i.number, i.total_paise::text, i.booking_id, b.reference, b.requested_by_user_id
           FROM invoices i JOIN bookings b ON b.id = i.booking_id WHERE i.id = $1`,
        [invoiceId],
      );
      if (!row) throw new NotFoundException('Invoice not found');
      const sentAt = Date.now();
      const created = await this.notifications.create(tx, {
        event: 'INVOICE_ISSUED',
        recipientUserIds: [row.requested_by_user_id],
        variables: {
          reference: row.reference,
          invoiceNumber: row.number,
          amount: formatRupees(Number(row.total_paise)),
        },
        bookingId: row.booking_id,
        sourceKey: `resend:${invoiceId}:${sentAt}`,
      });
      await this.audit.record(
        {
          action: 'invoice.resent',
          entityType: 'invoice',
          entityId: invoiceId,
          actorUserId,
          metadata: { invoiceNumber: row.number, queued: created.length },
        },
        tx,
      );
      return {
        queued: created.length,
        emailAdapterMode: this.adapterMode('NOTIFICATIONS_EMAIL_PROVIDER'),
      };
    });
  }

  // --- F-06 ledger ----------------------------------------------------------------------------

  private async ledgerRows(where: string, params: unknown[], order: 'ASC' | 'DESC', tail = '') {
    const rows = await this.dataSource.query<
      {
        id: string;
        occurred_at: Date;
        booking_id: string | null;
        reference: string | null;
        account: PostingLine['account'];
        entry_type: string;
        amount_paise: string;
        organization_id: string | null;
        org_name: string | null;
        adjustment_id: string | null;
      }[]
    >(
      `SELECT e.id::text, e.occurred_at, e.booking_id, b.reference, e.account, e.entry_type,
              e.amount_paise::text, e.organization_id, o.name AS org_name, e.adjustment_id
         FROM ledger_entries e
         LEFT JOIN bookings b ON b.id = e.booking_id
         LEFT JOIN organizations o ON o.id = e.organization_id
         ${where}
        ORDER BY e.id ${order} ${tail}`,
      params,
    );
    return rows.map((r) => ({
      id: r.id,
      occurredAt: new Date(r.occurred_at).toISOString(),
      bookingId: r.booking_id,
      bookingReference: r.reference,
      account: r.account,
      entryType: r.entry_type,
      ...columns({ account: r.account, amountPaise: Number(r.amount_paise) }),
      organizationId: r.organization_id,
      organizationName: r.org_name,
      adjustmentId: r.adjustment_id,
    }));
  }

  async ledger(query: {
    page: number;
    pageSize: number;
    bookingId?: string;
    organizationId?: string;
    account?: string;
  }): Promise<LedgerResponse> {
    const params: unknown[] = [];
    const clauses: string[] = [];
    if (query.bookingId) {
      params.push(query.bookingId);
      clauses.push(`e.booking_id = $${params.length}`);
    }
    if (query.organizationId) {
      params.push(query.organizationId);
      clauses.push(`e.organization_id = $${params.length}`);
    }
    if (query.account) {
      params.push(query.account);
      clauses.push(`e.account = $${params.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [{ total }] = await this.dataSource.query<{ total: number }[]>(
      `SELECT count(*)::int AS total FROM ledger_entries e ${where}`,
      params,
    );
    const items = await this.ledgerRows(
      where,
      params,
      'DESC',
      `LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
    );
    const sums = await this.dataSource.query<{ account: PostingLine['account']; paise: string }[]>(
      `SELECT e.account, sum(e.amount_paise)::text AS paise FROM ledger_entries e ${where} GROUP BY e.account ORDER BY e.account`,
      params,
    );
    const balances = sums.map((s) => ({
      account: s.account,
      side: sideOf(s.account),
      balancePaise: Number(s.paise),
    }));
    const t = totals(balances.map((b) => ({ account: b.account, amountPaise: b.balancePaise })));

    const pendingParams: unknown[] = [];
    let pendingWhere = `WHERE a.status = 'PENDING'`;
    if (query.bookingId) {
      pendingParams.push(query.bookingId);
      pendingWhere += ` AND a.booking_id = $1`;
    }
    const pending = await this.dataSource.query<
      {
        id: string;
        booking_id: string | null;
        reference: string | null;
        reason: string;
        lines: { account: string; amountPaise: number }[];
        created_by: string;
        created_at: Date;
      }[]
    >(
      `SELECT a.id, a.booking_id, b.reference, a.reason, a.lines, a.created_by, a.created_at
         FROM ledger_adjustments a LEFT JOIN bookings b ON b.id = a.booking_id
         ${pendingWhere} ORDER BY a.created_at`,
      pendingParams,
    );

    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total,
      balances,
      balanced: t.debitPaise === t.creditPaise,
      pendingAdjustments: pending.map((p) => ({
        id: p.id,
        bookingId: p.booking_id,
        bookingReference: p.reference,
        reason: p.reason,
        lines: p.lines.map((l) => ({ account: l.account, amountPaise: l.amountPaise })),
        createdByUserId: p.created_by,
        createdAt: new Date(p.created_at).toISOString(),
      })),
    };
  }
}
