import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { DomainEvents } from '../../common/events/domain-events';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import {
  BookingFinancials,
  FareAdjustment,
  FareQuote,
  Invoice,
  LedgerEntry,
  Payment,
  type QuoteKind,
  TariffPlan,
} from './billing.entities';
import {
  type AdjustmentKind,
  calculateFare,
  type FareResult,
  splitRevenue,
  type TariffComponents,
} from './fare-calculator';
import { cancellationTaxable, type CancellationRule } from './finance-rules';
import { TariffsService } from './tariffs.service';

interface BookingFacts {
  id: string;
  status: string;
  channel: 'PATIENT' | 'HOSPITAL';
  service_category_code: string;
  hospital_organization_id: string | null;
  assigned_organization_id: string | null;
  assigned_driver_membership_id: string | null;
  requested_by_user_id: string;
  pickup_lat: number;
  pickup_lng: number;
  destination_lat: number;
  destination_lng: number;
  straight_m: number;
  created_at: Date;
}

export const toComponents = (plan: TariffPlan): TariffComponents => ({
  baseFarePaise: plan.baseFarePaise,
  includedKm: plan.includedKm,
  perKmPaise: plan.perKmPaise,
  waitingFreeMinutes: plan.waitingFreeMinutes,
  waitingPerMinutePaise: plan.waitingPerMinutePaise,
  categoryMultiplier: plan.categoryMultiplier,
  crewEquipmentChargePaise: plan.crewEquipmentChargePaise,
  nightSurchargePercent: plan.nightSurchargePercent,
  nightStart: plan.nightStart,
  nightEnd: plan.nightEnd,
  taxPercent: plan.taxPercent,
});

/** Indian financial year label for a date, e.g. 2026-27 (April–March, IST). */
export function fiscalYear(at: Date, timeZone = 'Asia/Kolkata'): string {
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' })
    .format(at)
    .split('-')
    .map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

const CREW_ADJUSTMENT_KINDS: AdjustmentKind[] = ['TOLL', 'PARKING', 'ADDITIONAL_CHARGE'];
const FINANCE_ADJUSTMENT_KINDS: AdjustmentKind[] = ['TOLL', 'PARKING', 'DISCOUNT', 'CORRECTION'];

/**
 * Fares, quotes, adjustments, invoices and ledger postings.
 * Rules: docs/milestones/MILESTONE_4_PLAN.md. Reacts to dispatch through
 * domain events (booking created / completed / closed without trip).
 */
@Injectable()
export class BillingService implements OnModuleInit {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly tariffs: TariffsService,
    private readonly audit: AuditService,
    private readonly events: DomainEvents,
  ) {}

  private get timeZone(): string {
    return this.config.get('COMPLIANCE_TIMEZONE', { infer: true });
  }

  onModuleInit(): void {
    this.events.subscribe('booking.created', (e) => this.onBookingCreated(e.bookingId));
    this.events.subscribe('booking.completed', (e) => this.onTripCompleted(e.bookingId));
    this.events.subscribe('booking.closed_without_trip', (e) =>
      this.onClosedWithoutTrip(e.bookingId),
    );
  }

  // ---------------------------------------------------------------------------
  // Estimates
  // ---------------------------------------------------------------------------

  /** Stateless estimate before booking (M4-D3: straight line × road factor). */
  async estimate(input: {
    serviceCategory: string;
    channel: 'PATIENT' | 'HOSPITAL';
    hospitalOrganizationId: string | null;
    pickup: { lat: number; lng: number };
    destination: { lat: number; lng: number };
  }) {
    const plan = await this.tariffs.select(
      this.dataSource.manager,
      input.serviceCategory,
      input.channel,
      input.hospitalOrganizationId,
    );
    if (!plan) return { status: 'QUOTE_REQUIRED' as const };
    const [{ m }] = await this.dataSource.query<{ m: number }[]>(
      `SELECT ST_Distance(ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
                          ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography) AS m`,
      [input.pickup.lng, input.pickup.lat, input.destination.lng, input.destination.lat],
    );
    const distanceKm = (Number(m) / 1000) * plan.roadFactor;
    const fare = calculateFare(toComponents(plan), {
      distanceKm,
      waitingMinutes: 0,
      tripStart: new Date(),
      timeZone: this.timeZone,
      adjustments: [],
    });
    return {
      status: 'ESTIMATED' as const,
      isEstimate: true,
      note: 'Estimate based on approximate distance; tolls and parking are charged at actuals. The final bill uses the distance actually travelled.',
      distanceKm: Number(distanceKm.toFixed(2)),
      tariffPlanId: plan.id,
      ...this.money(fare),
    };
  }

  private async onBookingCreated(bookingId: string): Promise<void> {
    const booking = await this.facts(this.dataSource.manager, bookingId);
    await this.dataSource.transaction(async (tx) => {
      if (await tx.getRepository(BookingFinancials).exists({ where: { bookingId } })) return;
      const plan = await this.tariffs.select(
        tx,
        booking.service_category_code,
        booking.channel,
        booking.hospital_organization_id,
      );
      if (!plan) {
        await tx
          .getRepository(BookingFinancials)
          .insert({ bookingId, billingStatus: 'QUOTE_REQUIRED' });
        return;
      }
      const distanceKm = (Number(booking.straight_m) / 1000) * plan.roadFactor;
      const fare = calculateFare(toComponents(plan), {
        distanceKm,
        waitingMinutes: 0,
        tripStart: booking.created_at,
        timeZone: this.timeZone,
        adjustments: [],
      });
      await this.insertQuote(
        tx,
        bookingId,
        'ESTIMATE',
        plan.id,
        fare,
        {
          distanceKm,
          distanceSource: 'STRAIGHT_LINE_X_ROAD_FACTOR',
          roadFactor: plan.roadFactor,
        },
        null,
        null,
      );
      await tx
        .getRepository(BookingFinancials)
        .insert({ bookingId, billingStatus: 'ESTIMATED', tariffPlanId: plan.id });
    });
  }

  // ---------------------------------------------------------------------------
  // Final bill
  // ---------------------------------------------------------------------------

  private async onTripCompleted(bookingId: string): Promise<void> {
    const reviewOnly = await this.dataSource.transaction(async (tx) => {
      const financials = await this.lockFinancials(tx, bookingId);
      if (financials.billingStatus === 'INVOICED') return true;
      if (!financials.tariffPlanId) {
        await this.flag(tx, financials, 'No tariff configured: manual quotation required');
        return true;
      }
      await this.recomputeFinal(tx, bookingId, financials, null, null);
      return financials.needsReview;
    });
    if (!reviewOnly) await this.tryAutoInvoice(bookingId);
  }

  /**
   * Creates the next FINAL quote version from the plan accepted at booking,
   * GPS distance, waiting time and approved adjustments.
   */
  private async recomputeFinal(
    tx: EntityManager,
    bookingId: string,
    financials: BookingFinancials,
    actorUserId: string | null,
    reason: string | null,
  ): Promise<FareQuote> {
    const plan = await tx
      .getRepository(TariffPlan)
      .findOneOrFail({ where: { id: financials.tariffPlanId as string } });
    const booking = await this.facts(tx, bookingId);
    const times = await this.statusTimes(tx, bookingId);
    if (!times.ON_TRIP || !times.AT_DESTINATION) {
      throw new ConflictException('The trip has not been completed');
    }

    const [gps] = await tx.query<{ n: string; m: number }[]>(
      `WITH pts AS (
         SELECT location, lag(location) OVER (ORDER BY recorded_at, id) AS prev
           FROM trip_locations
          WHERE booking_id = $1 AND recorded_at BETWEEN $2 AND $3)
       SELECT count(*)::text AS n, COALESCE(sum(ST_Distance(location, prev)), 0) AS m FROM pts`,
      [bookingId, times.ON_TRIP, times.AT_DESTINATION],
    );
    let distanceKm: number;
    let distanceSource: string;
    if (Number(gps.n) >= 2) {
      distanceKm = Number(gps.m) / 1000;
      distanceSource = 'GPS';
    } else {
      distanceKm = (Number(booking.straight_m) / 1000) * plan.roadFactor;
      distanceSource = 'ESTIMATED';
      financials.needsReview = true;
      financials.reviewReason = 'GPS distance unavailable; estimated distance used';
    }
    const waitingMinutes = times.ARRIVED
      ? Math.max(0, (times.ON_TRIP.getTime() - times.ARRIVED.getTime()) / 60000)
      : 0;
    const adjustments = await this.approvedAdjustments(tx, bookingId);

    let fare: FareResult;
    try {
      fare = calculateFare(toComponents(plan), {
        distanceKm,
        waitingMinutes,
        tripStart: times.ON_TRIP,
        timeZone: this.timeZone,
        adjustments,
      });
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Invalid fare');
    }
    const quote = await this.insertQuote(
      tx,
      bookingId,
      'FINAL',
      plan.id,
      fare,
      {
        distanceKm,
        distanceSource,
        waitingMinutes,
        tripStart: times.ON_TRIP.toISOString(),
        adjustmentCount: adjustments.length,
      },
      actorUserId,
      reason,
    );
    financials.billingStatus = 'AWAITING_INVOICE';
    await tx.getRepository(BookingFinancials).save(financials);
    return quote;
  }

  /** Manual quotation by finance (FTS §6), e.g. when no tariff applies. */
  async manualQuote(
    bookingId: string,
    taxablePaise: number,
    taxPercent: number,
    reason: string,
    actorUserId: string,
  ) {
    await this.dataSource.transaction(async (tx) => {
      const booking = await this.facts(tx, bookingId);
      if (booking.status !== 'COMPLETED')
        throw new ConflictException('Only completed trips can be billed');
      const financials = await this.lockFinancials(tx, bookingId);
      this.assertNotInvoiced(financials);
      const adjustments = (await this.approvedAdjustments(tx, bookingId)).filter(
        (a) => a.kind === 'TOLL' || a.kind === 'PARKING',
      );
      const fare = calculateFare(
        { ...ZERO_TARIFF, baseFarePaise: taxablePaise, taxPercent },
        {
          distanceKm: 0,
          waitingMinutes: 0,
          tripStart: new Date(),
          timeZone: this.timeZone,
          adjustments,
        },
      );
      fare.lines[0] = { ...fare.lines[0], description: 'Manual quotation' };
      await this.insertQuote(
        tx,
        bookingId,
        'MANUAL',
        null,
        fare,
        { taxPercent },
        actorUserId,
        reason,
      );
      financials.billingStatus = 'AWAITING_INVOICE';
      financials.needsReview = false;
      financials.reviewReason = null;
      await tx.getRepository(BookingFinancials).save(financials);
      await this.audit.record(
        {
          action: 'billing.manual_quote',
          entityType: 'booking',
          entityId: bookingId,
          organizationId: booking.hospital_organization_id,
          actorUserId,
          reason,
          metadata: { totalPaise: fare.totalPaise },
        },
        tx,
      );
    });
    return this.bill(bookingId);
  }

  private async onClosedWithoutTrip(bookingId: string): Promise<void> {
    await this.dataSource.transaction(async (tx) => {
      const times = await this.statusTimes(tx, bookingId);
      const repo = tx.getRepository(BookingFinancials);
      let financials = await repo.findOne({
        where: { bookingId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!financials) {
        financials = repo.create({ bookingId, billingStatus: 'QUOTE_REQUIRED' });
      }
      if (financials.billingStatus === 'INVOICED') return;
      if (times.ON_TRIP) {
        // The patient was on board: finance decides what, if anything, is billed.
        financials.needsReview = true;
        financials.reviewReason = 'Trip ended (failed) after pickup';
      } else {
        // No cancellation fees until the client defines them (OQ-019 #4).
        financials.billingStatus = 'NOT_BILLABLE';
      }
      await repo.save(financials);
    });
  }

  /**
   * Cancellation charge (P4-D9, E4.19): a signed-off rule, applied to a cancelled booking that has no
   * invoice yet. Makes a one-line MANUAL quote and invoices it in the same transaction. The caller has
   * already read the rule; with no rule there is no charge and this is never reached.
   */
  async chargeCancellation(
    bookingId: string,
    rule: CancellationRule,
    reason: string,
    actorUserId: string,
  ): Promise<void> {
    await this.dataSource.transaction(async (tx) => {
      const booking = await this.facts(tx, bookingId);
      if (booking.status !== 'CANCELLED') {
        throw new ConflictException('Only a cancelled booking can carry a cancellation charge');
      }
      const financials = await this.lockFinancials(tx, bookingId);
      if (financials.billingStatus === 'INVOICED') {
        throw new ConflictException('This booking already has an invoice');
      }
      if (financials.billingStatus === 'AWAITING_INVOICE') {
        throw new ConflictException('This booking already has a quote waiting to be invoiced');
      }
      const [estimate] = await tx.query<{ total_paise: string }[]>(
        `SELECT total_paise::text FROM fare_quotes
          WHERE booking_id = $1 AND kind = 'ESTIMATE' ORDER BY version DESC LIMIT 1`,
        [bookingId],
      );
      if (rule.percentOfEstimateBp > 0 && !estimate) {
        throw new ConflictException(
          'The cancellation rule uses the estimate, and this booking has none',
        );
      }
      const taxable = cancellationTaxable(rule, estimate ? Number(estimate.total_paise) : 0);
      if (taxable <= 0) {
        throw new ConflictException('The cancellation rule gives no charge for this booking');
      }
      const fare = calculateFare(
        { ...ZERO_TARIFF, baseFarePaise: taxable, taxPercent: rule.taxPercent },
        {
          distanceKm: 0,
          waitingMinutes: 0,
          tripStart: new Date(),
          timeZone: this.timeZone,
          adjustments: [],
        },
      );
      fare.lines[0] = { ...fare.lines[0], description: 'Cancellation charge' };
      await this.insertQuote(
        tx,
        bookingId,
        'MANUAL',
        null,
        fare,
        { taxPercent: rule.taxPercent, cancellationRule: { ...rule } },
        actorUserId,
        reason,
      );
      financials.billingStatus = 'AWAITING_INVOICE';
      financials.needsReview = false;
      financials.reviewReason = null;
      await tx.getRepository(BookingFinancials).save(financials);
      await this.issueInvoiceIn(tx, bookingId, actorUserId);
      await this.audit.record(
        {
          action: 'billing.cancellation_charge',
          entityType: 'booking',
          entityId: bookingId,
          organizationId: booking.hospital_organization_id,
          actorUserId,
          reason,
          metadata: { totalPaise: fare.totalPaise, taxPaise: fare.taxPaise },
        },
        tx,
      );
    });
  }

  /**
   * What a plan would charge for a distance and waiting time (E4.10). Works for a draft, so finance can
   * check numbers before sign-off. Same calculator as real quotes: no second set of rules.
   */
  async previewTariff(
    planId: string,
    input: { distanceKm: number; waitingMinutes: number; night: boolean },
  ): Promise<FareResult> {
    const plan = await this.tariffs.get(planId);
    const components = toComponents(plan);
    // Pick a trip start that falls inside, or outside, the plan's night window (UTC clock, so the hour is literal).
    const candidates = input.night
      ? [plan.nightStart ?? '23:00']
      : ['12:00', '06:00', '18:00', '03:00', '09:00', '15:00'];
    let fare: FareResult | null = null;
    for (const hhmm of candidates) {
      const attempt = calculateFare(components, {
        distanceKm: input.distanceKm,
        waitingMinutes: input.waitingMinutes,
        tripStart: new Date(`2027-01-01T${hhmm}:00Z`),
        timeZone: 'UTC',
        adjustments: [],
      });
      fare = attempt;
      if (attempt.isNight === input.night) break;
    }
    return fare as FareResult;
  }

  // ---------------------------------------------------------------------------
  // Adjustments
  // ---------------------------------------------------------------------------

  /** Assigned crew adds tolls/parking (effective) or an additional charge (needs requester approval). */
  async crewAdjustment(
    bookingId: string,
    driverMembershipId: string,
    actorUserId: string,
    kind: AdjustmentKind,
    amountPaise: number,
    reason: string,
  ): Promise<FareAdjustment> {
    if (!CREW_ADJUSTMENT_KINDS.includes(kind))
      throw new BadRequestException(`Crew cannot add ${kind}`);
    return this.dataSource.transaction(async (tx) => {
      const booking = await this.facts(tx, bookingId);
      if (
        booking.assigned_driver_membership_id !== driverMembershipId ||
        !['ON_TRIP', 'AT_DESTINATION'].includes(booking.status)
      ) {
        throw new NotFoundException('Trip not found or not in progress');
      }
      const financials = await this.lockFinancials(tx, bookingId);
      this.assertNotInvoiced(financials);
      return this.addAdjustment(
        tx,
        booking,
        kind,
        amountPaise,
        reason,
        kind === 'ADDITIONAL_CHARGE' ? 'PROPOSED' : 'APPROVED',
        actorUserId,
      );
    });
  }

  /** Requester approves or rejects a proposed additional charge (DRD §3.4). */
  async requesterDecision(
    bookingId: string,
    adjustmentId: string,
    approve: boolean,
    actorUserId: string,
  ) {
    const recompute = await this.dataSource.transaction(async (tx) => {
      const financials = await this.lockFinancials(tx, bookingId);
      this.assertNotInvoiced(financials);
      const adjustment = await tx
        .getRepository(FareAdjustment)
        .findOne({ where: { id: adjustmentId, bookingId }, lock: { mode: 'pessimistic_write' } });
      if (!adjustment || adjustment.kind !== 'ADDITIONAL_CHARGE') {
        throw new NotFoundException('Adjustment not found');
      }
      if (adjustment.status !== 'PROPOSED')
        throw new ConflictException(`Adjustment is already ${adjustment.status}`);
      adjustment.status = approve ? 'APPROVED' : 'REJECTED';
      adjustment.decidedByUserId = actorUserId;
      adjustment.decidedAt = new Date();
      await tx.getRepository(FareAdjustment).save(adjustment);
      const booking = await this.facts(tx, bookingId);
      await this.audit.record(
        {
          action: approve ? 'fare_adjustment.approved' : 'fare_adjustment.rejected',
          entityType: 'booking',
          entityId: bookingId,
          organizationId: booking.hospital_organization_id,
          actorUserId,
          metadata: { adjustmentId, amountPaise: adjustment.amountPaise },
        },
        tx,
      );
      if (booking.status === 'COMPLETED' && financials.tariffPlanId) {
        await this.recomputeFinal(
          tx,
          bookingId,
          financials,
          actorUserId,
          `Additional charge ${approve ? 'approved' : 'rejected'}`,
        );
        return !financials.needsReview;
      }
      return false;
    });
    if (recompute) await this.tryAutoInvoice(bookingId);
    return this.bill(bookingId);
  }

  /** Finance adds an authorised discount, correction, toll or parking. */
  async financeAdjustment(
    bookingId: string,
    kind: AdjustmentKind,
    amountPaise: number,
    reason: string,
    actorUserId: string,
  ) {
    if (!FINANCE_ADJUSTMENT_KINDS.includes(kind))
      throw new BadRequestException(`Finance cannot add ${kind}`);
    await this.dataSource.transaction(async (tx) => {
      const booking = await this.facts(tx, bookingId);
      const financials = await this.lockFinancials(tx, bookingId);
      this.assertNotInvoiced(financials);
      await this.addAdjustment(tx, booking, kind, amountPaise, reason, 'APPROVED', actorUserId);
      if (booking.status === 'COMPLETED' && financials.tariffPlanId) {
        await this.recomputeFinal(tx, bookingId, financials, actorUserId, reason);
      }
    });
    return this.bill(bookingId);
  }

  private async addAdjustment(
    tx: EntityManager,
    booking: BookingFacts,
    kind: AdjustmentKind,
    amountPaise: number,
    reason: string,
    status: 'PROPOSED' | 'APPROVED',
    actorUserId: string,
  ): Promise<FareAdjustment> {
    if (!Number.isInteger(amountPaise) || amountPaise === 0) {
      throw new BadRequestException('amountPaise must be a non-zero whole number');
    }
    if (kind === 'DISCOUNT' ? amountPaise > 0 : kind !== 'CORRECTION' && amountPaise < 0) {
      throw new BadRequestException(
        kind === 'DISCOUNT' ? 'A discount must be negative' : `${kind} must be positive`,
      );
    }
    const repo = tx.getRepository(FareAdjustment);
    const adjustment = await repo.save(
      repo.create({
        bookingId: booking.id,
        kind,
        amountPaise,
        reason: reason.trim(),
        status,
        proposedByUserId: actorUserId,
        decidedByUserId: status === 'APPROVED' ? actorUserId : null,
        decidedAt: status === 'APPROVED' ? new Date() : null,
      }),
    );
    await this.audit.record(
      {
        action: 'fare_adjustment.added',
        entityType: 'booking',
        entityId: booking.id,
        organizationId: booking.hospital_organization_id,
        actorUserId,
        reason: reason.trim(),
        metadata: { adjustmentId: adjustment.id, kind, amountPaise, status },
      },
      tx,
    );
    return adjustment;
  }

  // ---------------------------------------------------------------------------
  // Invoices and ledger
  // ---------------------------------------------------------------------------

  /**
   * Issues the invoice for the latest FINAL/MANUAL quote and posts the ledger.
   * `actorUserId` null = automatic issue at completion.
   */
  async issueInvoice(bookingId: string, actorUserId: string | null): Promise<Invoice> {
    return this.dataSource.transaction((tx) => this.issueInvoiceIn(tx, bookingId, actorUserId));
  }

  /** Same as issueInvoice, inside the caller's transaction (capture and cancellation charge use it). */
  async issueInvoiceIn(
    tx: EntityManager,
    bookingId: string,
    actorUserId: string | null,
  ): Promise<Invoice> {
    const financials = await this.lockFinancials(tx, bookingId);
    if (financials.billingStatus !== 'AWAITING_INVOICE') {
      throw new ConflictException(
        `Cannot invoice while billing status is ${financials.billingStatus}`,
      );
    }
    const pending = await tx
      .getRepository(FareAdjustment)
      .count({ where: { bookingId, status: 'PROPOSED' } });
    if (pending > 0)
      throw new ConflictException('An additional charge is awaiting requester approval');
    const quote = await tx.getRepository(FareQuote).findOneOrFail({
      where: { bookingId, kind: In(['FINAL', 'MANUAL']) },
      order: { version: 'DESC' },
    });
    const booking = await this.facts(tx, bookingId);
    // A cancellation charge before any ambulance was assigned has no partner: all of it is platform revenue (P4-D9).
    const platformOnly =
      !booking.assigned_organization_id &&
      quote.kind === 'MANUAL' &&
      booking.status === 'CANCELLED';
    if (!booking.assigned_organization_id && !platformOnly) {
      throw new ConflictException('No partner assigned');
    }
    const agreement = booking.assigned_organization_id
      ? await this.tariffs.activeAgreement(tx, booking.assigned_organization_id)
      : null;
    if (booking.assigned_organization_id && !agreement) {
      throw new ConflictException('The partner has no active agreement');
    }

    const number = await this.nextInvoiceNumber(tx, new Date());
    const repo = tx.getRepository(Invoice);
    const invoice = await repo.save(
      repo.create({
        number,
        bookingId,
        quoteId: quote.id,
        payerType: booking.channel,
        hospitalOrganizationId: booking.hospital_organization_id,
        partnerOrganizationId: booking.assigned_organization_id,
        taxablePaise: quote.taxablePaise,
        taxPaise: quote.taxPaise,
        passThroughPaise: quote.passThroughPaise,
        totalPaise: quote.totalPaise,
        issuedByUserId: actorUserId,
      }),
    );

    const split = agreement
      ? splitRevenue(quote, agreement)
      : {
          platformFeePaise: quote.taxablePaise,
          partnerPayablePaise: 0,
          taxPayablePaise: quote.taxPaise,
          platformRevenuePaise: quote.taxablePaise + quote.roundingPaise,
        };
    if (
      split.platformRevenuePaise + split.partnerPayablePaise + split.taxPayablePaise !==
      quote.totalPaise
    ) {
      throw new Error('Ledger posting does not balance'); // invariant; never expected
    }
    const post = (
      account: LedgerEntry['account'],
      amountPaise: number,
      organizationId: string | null,
    ) => ({
      bookingId,
      invoiceId: invoice.id,
      organizationId,
      account,
      amountPaise,
      entryType: 'INVOICE',
    });
    await tx
      .getRepository(LedgerEntry)
      .insert([
        post('CUSTOMER_RECEIVABLE', quote.totalPaise, booking.hospital_organization_id),
        post('TAX_PAYABLE', split.taxPayablePaise, null),
        post('PLATFORM_REVENUE', split.platformRevenuePaise, null),
        ...(booking.assigned_organization_id
          ? [post('PARTNER_PAYABLE', split.partnerPayablePaise, booking.assigned_organization_id)]
          : []),
      ]);

    financials.billingStatus = 'INVOICED';
    financials.paymentStatus = booking.channel === 'HOSPITAL' ? 'ON_CREDIT' : 'UNPAID';
    financials.needsReview = false;
    financials.reviewReason = null;
    await tx.getRepository(BookingFinancials).save(financials);
    await this.audit.record(
      {
        action: 'invoice.issued',
        entityType: 'invoice',
        entityId: invoice.id,
        organizationId: booking.hospital_organization_id,
        actorUserId,
        metadata: {
          invoiceNumber: number,
          bookingId,
          totalPaise: quote.totalPaise,
          platformFeePaise: split.platformFeePaise,
          partnerPayablePaise: split.partnerPayablePaise,
        },
      },
      tx,
    );
    return invoice;
  }

  /** Auto-issue at completion; anything finance must decide goes to the review queue. */
  private async tryAutoInvoice(bookingId: string): Promise<void> {
    try {
      await this.issueInvoice(bookingId, null);
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      const message = error.message;
      if (message.includes('awaiting requester approval')) return; // waits for the requester
      await this.dataSource.transaction(async (tx) => {
        const financials = await this.lockFinancials(tx, bookingId);
        if (financials.billingStatus === 'AWAITING_INVOICE')
          await this.flag(tx, financials, message);
      });
      this.logger.warn(`Invoice for booking ${bookingId} needs finance review: ${message}`);
    }
  }

  private async nextInvoiceNumber(tx: EntityManager, at: Date): Promise<string> {
    const year = fiscalYear(at, this.timeZone);
    const [{ last_number }] = await tx.query<{ last_number: number }[]>(
      `INSERT INTO invoice_sequences (fiscal_year, last_number) VALUES ($1, 1)
       ON CONFLICT (fiscal_year) DO UPDATE SET last_number = invoice_sequences.last_number + 1
       RETURNING last_number`,
      [year],
    );
    return `BN/${year}/${String(last_number).padStart(6, '0')}`;
  }

  // ---------------------------------------------------------------------------
  // Views
  // ---------------------------------------------------------------------------

  async bill(bookingId: string) {
    const financials = await this.dataSource
      .getRepository(BookingFinancials)
      .findOne({ where: { bookingId } });
    const [quotes, adjustments, invoice, payments] = await Promise.all([
      this.dataSource
        .getRepository(FareQuote)
        .find({ where: { bookingId }, order: { version: 'ASC' } }),
      this.dataSource
        .getRepository(FareAdjustment)
        .find({ where: { bookingId }, order: { createdAt: 'ASC' } }),
      this.dataSource.getRepository(Invoice).findOne({ where: { bookingId } }),
      this.dataSource.getRepository(Payment).find({ where: { bookingId, status: 'SUCCEEDED' } }),
    ]);
    const estimate = quotes.find((q) => q.kind === 'ESTIMATE') ?? null;
    const current = quotes.at(-1) ?? null;
    const paid = payments.reduce((s, p) => s + p.amountPaise - p.refundedPaise, 0);
    const view = (q: FareQuote) => ({
      kind: q.kind,
      version: q.version,
      isEstimate: q.kind === 'ESTIMATE',
      lines: q.lines,
      taxablePaise: q.taxablePaise,
      taxPaise: q.taxPaise,
      passThroughPaise: q.passThroughPaise,
      roundingPaise: q.roundingPaise,
      totalPaise: q.totalPaise,
      currency: q.currency,
      distanceSource: (q.inputs.distanceSource as string | undefined) ?? null,
      createdAt: q.createdAt.toISOString(),
    });
    return {
      billingStatus: financials?.billingStatus ?? 'QUOTE_REQUIRED',
      paymentStatus: financials?.paymentStatus ?? 'UNPAID',
      needsReview: financials?.needsReview ?? false,
      reviewReason: financials?.reviewReason ?? null,
      estimate: estimate ? view(estimate) : null,
      current: current && current.kind !== 'ESTIMATE' ? view(current) : null,
      adjustments: adjustments.map((a) => ({
        id: a.id,
        kind: a.kind,
        amountPaise: a.amountPaise,
        reason: a.reason,
        status: a.status,
        createdAt: a.createdAt.toISOString(),
      })),
      invoice: invoice
        ? {
            id: invoice.id,
            number: invoice.number,
            totalPaise: invoice.totalPaise,
            taxPaise: invoice.taxPaise,
            issuedAt: invoice.issuedAt.toISOString(),
          }
        : null,
      paidPaise: paid,
      balancePaise: invoice ? invoice.totalPaise - paid : null,
    };
  }

  // ---------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------

  private money(fare: FareResult) {
    return {
      lines: fare.lines,
      taxablePaise: fare.taxablePaise,
      taxPaise: fare.taxPaise,
      passThroughPaise: fare.passThroughPaise,
      roundingPaise: fare.roundingPaise,
      totalPaise: fare.totalPaise,
      currency: 'INR',
    };
  }

  private async insertQuote(
    tx: EntityManager,
    bookingId: string,
    kind: QuoteKind,
    tariffPlanId: string | null,
    fare: FareResult,
    inputs: Record<string, unknown>,
    actorUserId: string | null,
    reason: string | null,
  ): Promise<FareQuote> {
    const [{ next }] = await tx.query<{ next: number }[]>(
      'SELECT COALESCE(max(version), 0) + 1 AS next FROM fare_quotes WHERE booking_id = $1',
      [bookingId],
    );
    const repo = tx.getRepository(FareQuote);
    return repo.save(
      repo.create({
        bookingId,
        version: Number(next),
        kind,
        tariffPlanId,
        inputs,
        lines: fare.lines,
        taxablePaise: fare.taxablePaise,
        taxPaise: fare.taxPaise,
        passThroughPaise: fare.passThroughPaise,
        roundingPaise: fare.roundingPaise,
        totalPaise: fare.totalPaise,
        reason,
        createdByUserId: actorUserId,
      }),
    );
  }

  async lockFinancials(tx: EntityManager, bookingId: string): Promise<BookingFinancials> {
    const financials = await tx
      .getRepository(BookingFinancials)
      .findOne({ where: { bookingId }, lock: { mode: 'pessimistic_write' } });
    if (!financials) throw new NotFoundException('No billing record for this booking');
    return financials;
  }

  private assertNotInvoiced(financials: BookingFinancials): void {
    if (financials.billingStatus === 'INVOICED') {
      throw new ConflictException('The invoice has been issued; it can no longer be changed');
    }
    if (financials.billingStatus === 'NOT_BILLABLE') {
      throw new ConflictException('This booking is not billable');
    }
  }

  private async flag(
    tx: EntityManager,
    financials: BookingFinancials,
    reason: string,
  ): Promise<void> {
    financials.needsReview = true;
    financials.reviewReason = reason.slice(0, 300);
    await tx.getRepository(BookingFinancials).save(financials);
  }

  private async approvedAdjustments(tx: EntityManager, bookingId: string) {
    const rows = await tx
      .getRepository(FareAdjustment)
      .find({ where: { bookingId, status: 'APPROVED' }, order: { createdAt: 'ASC' } });
    return rows.map((a) => ({ kind: a.kind, amountPaise: a.amountPaise }));
  }

  private async statusTimes(
    tx: EntityManager,
    bookingId: string,
  ): Promise<Partial<Record<string, Date>>> {
    const rows = await tx.query<{ to_status: string; at: Date }[]>(
      `SELECT to_status, max(occurred_at) AS at FROM booking_status_history
        WHERE booking_id = $1 GROUP BY to_status`,
      [bookingId],
    );
    return Object.fromEntries(rows.map((r) => [r.to_status, new Date(r.at)]));
  }

  async facts(manager: EntityManager, bookingId: string): Promise<BookingFacts> {
    const [row] = await manager.query<BookingFacts[]>(
      `SELECT b.id, b.status, b.channel, b.service_category_code, b.hospital_organization_id,
              b.assigned_organization_id, b.assigned_driver_membership_id, b.requested_by_user_id,
              ST_Y(b.pickup_location::geometry) AS pickup_lat, ST_X(b.pickup_location::geometry) AS pickup_lng,
              ST_Y(b.destination_location::geometry) AS destination_lat,
              ST_X(b.destination_location::geometry) AS destination_lng,
              ST_Distance(b.pickup_location, b.destination_location) AS straight_m,
              b.created_at
         FROM bookings b WHERE b.id = $1`,
      [bookingId],
    );
    if (!row) throw new NotFoundException('Booking not found');
    return row;
  }
}

const ZERO_TARIFF: TariffComponents = {
  baseFarePaise: 0,
  includedKm: 0,
  perKmPaise: 0,
  waitingFreeMinutes: 0,
  waitingPerMinutePaise: 0,
  categoryMultiplier: 1,
  crewEquipmentChargePaise: 0,
  nightSurchargePercent: 0,
  nightStart: null,
  nightEnd: null,
  taxPercent: 0,
};
