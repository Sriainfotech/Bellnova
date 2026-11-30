import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { DomainEvents } from '../../common/events/domain-events';
import { AuditService } from '../audit/audit.service';
import { ComplianceService, type Eligibility } from '../fleet/compliance.service';
import { REASSIGNABLE, requesterCanCancel } from './booking-rules';
import { BookingStateService } from './booking-state.service';
import {
  Booking,
  CancellationReason,
  DispatchOffer,
  VehicleAvailability,
} from './dispatch.entities';

export interface Candidate {
  vehicleId: string;
  driverMembershipId: string;
  organizationId: string;
  distanceM: number;
}

export interface RankedCandidate extends Candidate {
  rank: number | null;
  eligibility: Eligibility;
}

type Actor = { userId: string | null };

const UNIQUE_VIOLATION = '23505';
const isUniqueViolation = (error: unknown): boolean =>
  error instanceof QueryFailedError &&
  (error.driverError as { code?: string } | undefined)?.code === UNIQUE_VIOLATION;

/**
 * Eligibility-first dispatch (FTS §5, DRD §6.2), sequential offers (M3-D3),
 * supervisor override (M3-D2), reassignment, cancellation and failure.
 *
 * Follow-up searches always run in a NEW transaction after the change that
 * triggered them has committed, so a failed search never undoes a decline,
 * timeout or cancellation.
 */
@Injectable()
export class DispatchService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(DispatchService.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly state: BookingStateService,
    private readonly compliance: ComplianceService,
    private readonly audit: AuditService,
    private readonly events: DomainEvents,
  ) {}

  // ---------------------------------------------------------------------------
  // Scheduler for offer timeouts
  // ---------------------------------------------------------------------------

  onApplicationBootstrap(): void {
    const seconds = this.config.get('DISPATCH_TIMEOUT_CHECK_INTERVAL_SECONDS', { infer: true });
    if (seconds <= 0) return;
    this.timer = setInterval(() => {
      this.expireDueOffers().catch((error: unknown) =>
        this.logger.error(
          `Offer timeout processing failed: ${error instanceof Error ? error.message : 'unknown'}`,
        ),
      );
    }, seconds * 1000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------------------------------------------------------------------------
  // Search and offer
  // ---------------------------------------------------------------------------

  /**
   * Ranked candidates for a booking. Hard filters run in SQL; live compliance
   * eligibility (vehicle + driver + partner) is checked for each candidate.
   */
  async rankCandidates(
    manager: EntityManager,
    bookingId: string,
    options: { includeExpired?: boolean; includeIneligible?: boolean } = {},
  ): Promise<RankedCandidate[]> {
    const staleSeconds = this.config.get('DISPATCH_LOCATION_STALE_SECONDS', { infer: true });
    const radiusM = this.config.get('DISPATCH_MAX_RADIUS_KM', { infer: true }) * 1000;
    const rows = await manager.query<
      {
        vehicle_id: string;
        driver_membership_id: string;
        organization_id: string;
        distance_m: number;
      }[]
    >(
      `SELECT va.vehicle_id, va.driver_membership_id, va.organization_id,
              round(ST_Distance(va.last_location, b.pickup_location))::int AS distance_m
         FROM vehicle_availability va
         JOIN vehicles v ON v.id = va.vehicle_id
         JOIN bookings b ON b.id = $1
        WHERE va.status = 'ONLINE'
          AND va.last_location IS NOT NULL
          AND va.last_location_at > now() - make_interval(secs => $2)
          AND v.service_category_code = b.service_category_code
          AND ST_DWithin(va.last_location, b.pickup_location, $3)
          AND NOT EXISTS (SELECT 1 FROM dispatch_offers o
                           WHERE o.vehicle_id = va.vehicle_id AND o.status = 'OFFERED')
          AND NOT EXISTS (SELECT 1 FROM dispatch_offers o
                           WHERE o.booking_id = b.id AND o.vehicle_id = va.vehicle_id
                             AND (o.status IN ('DECLINED', 'ACCEPTED', 'WITHDRAWN')
                                  OR (o.status = 'EXPIRED' AND NOT $4)))
        ORDER BY distance_m, va.vehicle_id
        LIMIT 25`,
      [bookingId, staleSeconds, radiusM, options.includeExpired ?? false],
    );
    const candidates: Candidate[] = rows.map((r) => ({
      vehicleId: r.vehicle_id,
      driverMembershipId: r.driver_membership_id,
      organizationId: r.organization_id,
      distanceM: Number(r.distance_m),
    }));
    const eligibility = await this.compliance.dispatchEligibility(candidates);

    let rank = 0;
    const ranked: RankedCandidate[] = [];
    for (const c of candidates) {
      const e = eligibility.get(c.vehicleId) ?? { eligible: false, blockingReasons: ['Unknown'] };
      if (e.eligible) rank += 1;
      if (e.eligible || options.includeIneligible) {
        ranked.push({ ...c, rank: e.eligible ? rank : null, eligibility: e });
      }
    }
    return ranked;
  }

  /**
   * Offers a SEARCHING booking to the best-ranked eligible vehicle.
   * Returns the offer, or null when no eligible vehicle is available (the
   * booking stays SEARCHING and is flagged as exhausted for dispatchers).
   */
  async searchAndOffer(
    bookingId: string,
    actor: Actor,
    options: { includeExpired?: boolean } = {},
  ): Promise<DispatchOffer | null> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.dataSource.transaction(async (tx) => {
          const booking = await this.state.lock(tx, bookingId);
          if (booking.status !== 'SEARCHING') return null;

          const [best] = await this.rankCandidates(tx, bookingId, options);
          if (!best) {
            if (!booking.searchExhaustedAt) {
              await tx
                .getRepository(Booking)
                .update({ id: bookingId }, { searchExhaustedAt: new Date() });
            }
            return null;
          }
          return this.createOffer(tx, booking, best, actor, null);
        });
      } catch (error) {
        // A racing offer took the same vehicle; rank again.
        if (!isUniqueViolation(error)) throw error;
      }
    }
    return null;
  }

  private async createOffer(
    tx: EntityManager,
    booking: Booking,
    candidate: Candidate & { rank: number | null },
    actor: Actor,
    overrideReason: string | null,
  ): Promise<DispatchOffer> {
    const timeoutSeconds = this.config.get('DISPATCH_OFFER_TIMEOUT_SECONDS', { infer: true });
    const repo = tx.getRepository(DispatchOffer);
    const offer = await repo.save(
      repo.create({
        bookingId: booking.id,
        vehicleId: candidate.vehicleId,
        driverMembershipId: candidate.driverMembershipId,
        organizationId: candidate.organizationId,
        rank: candidate.rank,
        distanceM: candidate.distanceM,
        status: 'OFFERED',
        isOverride: overrideReason !== null,
        overrideReason,
        offeredByUserId: actor.userId,
        expiresAt: new Date(Date.now() + timeoutSeconds * 1000),
      }),
    );
    await this.state.transition(tx, booking, 'OFFERED', {
      actorUserId: actor.userId,
      reason: overrideReason,
      metadata: {
        offerId: offer.id,
        vehicleId: candidate.vehicleId,
        rank: candidate.rank,
        distanceM: candidate.distanceM,
        override: overrideReason !== null,
      },
      changes: { searchExhaustedAt: null },
    });
    return offer;
  }

  // ---------------------------------------------------------------------------
  // Crew responses
  // ---------------------------------------------------------------------------

  async accept(offerId: string, driverMembershipId: string, actorUserId: string): Promise<Booking> {
    const outcome = await this.dataSource.transaction(async (tx) => {
      const offer = await this.lockOpenOfferForDriver(tx, offerId, driverMembershipId);
      const booking = await this.state.lock(tx, offer.bookingId);

      if (offer.expiresAt.getTime() < Date.now()) {
        await this.closeOffer(tx, offer, booking, 'EXPIRED', null, 'Offer not answered in time');
        return { kind: 'expired' as const, bookingId: booking.id };
      }
      const eligibility = (
        await this.compliance.dispatchEligibility([
          {
            organizationId: offer.organizationId,
            vehicleId: offer.vehicleId,
            driverMembershipId: offer.driverMembershipId,
          },
        ])
      ).get(offer.vehicleId);
      if (!eligibility?.eligible) {
        await this.closeOffer(
          tx,
          offer,
          booking,
          'WITHDRAWN',
          null,
          'Vehicle or crew no longer eligible at acceptance',
        );
        return {
          kind: 'ineligible' as const,
          bookingId: booking.id,
          reasons: eligibility?.blockingReasons ?? [],
        };
      }

      offer.status = 'ACCEPTED';
      offer.respondedAt = new Date();
      await tx.getRepository(DispatchOffer).save(offer);
      await tx
        .getRepository(VehicleAvailability)
        .update({ vehicleId: offer.vehicleId }, { status: 'BUSY' });
      await this.state.transition(tx, booking, 'ACCEPTED', {
        actorUserId,
        metadata: { offerId: offer.id, vehicleId: offer.vehicleId },
        changes: {
          assignedVehicleId: offer.vehicleId,
          assignedDriverMembershipId: offer.driverMembershipId,
          assignedOrganizationId: offer.organizationId,
        },
      });
      await this.audit.record(
        {
          action: 'dispatch.offer_accepted',
          entityType: 'booking',
          entityId: booking.id,
          organizationId: offer.organizationId,
          actorUserId,
          metadata: { offerId: offer.id, vehicleId: offer.vehicleId },
        },
        tx,
      );
      return { kind: 'accepted' as const, booking };
    });

    if (outcome.kind === 'accepted') return outcome.booking;
    await this.searchAndOffer(outcome.bookingId, { userId: null });
    if (outcome.kind === 'expired') throw new ConflictException('This offer has expired');
    throw new ConflictException({
      message: 'Vehicle or crew is no longer eligible for dispatch',
      details: outcome.reasons,
    });
  }

  async decline(
    offerId: string,
    driverMembershipId: string,
    actorUserId: string,
    reason: string | undefined,
  ): Promise<void> {
    const bookingId = await this.dataSource.transaction(async (tx) => {
      const offer = await this.lockOpenOfferForDriver(tx, offerId, driverMembershipId);
      const booking = await this.state.lock(tx, offer.bookingId);
      await this.closeOffer(
        tx,
        offer,
        booking,
        'DECLINED',
        actorUserId,
        reason?.trim() || 'Declined by crew',
      );
      return booking.id;
    });
    await this.searchAndOffer(bookingId, { userId: null });
  }

  /** Expires unanswered offers and moves each booking on to the next candidate. */
  async expireDueOffers(): Promise<number> {
    const due = await this.dataSource.query<{ id: string; booking_id: string }[]>(
      `SELECT id, booking_id FROM dispatch_offers
        WHERE status = 'OFFERED' AND expires_at < now()
        ORDER BY expires_at LIMIT 100`,
    );
    let expired = 0;
    for (const row of due) {
      const done = await this.dataSource.transaction(async (tx) => {
        const booking = await this.state.lock(tx, row.booking_id);
        const offer = await tx
          .getRepository(DispatchOffer)
          .findOne({ where: { id: row.id }, lock: { mode: 'pessimistic_write' } });
        if (!offer || offer.status !== 'OFFERED' || offer.expiresAt.getTime() >= Date.now())
          return false;
        await this.closeOffer(tx, offer, booking, 'EXPIRED', null, 'Offer not answered in time');
        return true;
      });
      if (done) {
        expired += 1;
        await this.searchAndOffer(row.booking_id, { userId: null });
      }
    }
    return expired;
  }

  /** Closes an open offer and returns the booking to SEARCHING. */
  private async closeOffer(
    tx: EntityManager,
    offer: DispatchOffer,
    booking: Booking,
    status: 'DECLINED' | 'EXPIRED' | 'WITHDRAWN',
    actorUserId: string | null,
    reason: string,
  ): Promise<void> {
    offer.status = status;
    offer.respondedAt = new Date();
    if (status === 'DECLINED') offer.declineReason = reason.slice(0, 300);
    await tx.getRepository(DispatchOffer).save(offer);
    if (booking.status === 'OFFERED') {
      await this.state.transition(tx, booking, 'SEARCHING', {
        actorUserId,
        reason,
        metadata: { offerId: offer.id, vehicleId: offer.vehicleId, offerOutcome: status },
      });
    }
  }

  private async lockOpenOfferForDriver(
    tx: EntityManager,
    offerId: string,
    driverMembershipId: string,
  ): Promise<DispatchOffer> {
    const offer = await tx.getRepository(DispatchOffer).findOne({
      where: { id: offerId, driverMembershipId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!offer) throw new NotFoundException('Offer not found');
    if (offer.status !== 'OFFERED') throw new ConflictException(`Offer is already ${offer.status}`);
    return offer;
  }

  // ---------------------------------------------------------------------------
  // Command centre actions
  // ---------------------------------------------------------------------------

  async retrySearch(bookingId: string, actorUserId: string): Promise<DispatchOffer | null> {
    await this.dataSource.transaction(async (tx) => {
      const booking = await this.state.lock(tx, bookingId);
      if (booking.status !== 'SEARCHING') {
        throw new ConflictException(
          `Search can only be retried while SEARCHING (current: ${booking.status})`,
        );
      }
      await tx.getRepository(Booking).update({ id: bookingId }, { searchExhaustedAt: null });
      await this.audit.record(
        {
          action: 'dispatch.search_retried',
          entityType: 'booking',
          entityId: bookingId,
          organizationId: booking.hospitalOrganizationId,
          actorUserId,
        },
        tx,
      );
    });
    // A retry reconsiders vehicles that previously let the offer time out.
    return this.searchAndOffer(bookingId, { userId: actorUserId }, { includeExpired: true });
  }

  /** Supervisor override (M3-D2): offer to a specific ELIGIBLE vehicle, with a reason. */
  async override(
    bookingId: string,
    vehicleId: string,
    reason: string,
    actorUserId: string,
  ): Promise<DispatchOffer> {
    if (!reason?.trim())
      throw new BadRequestException('A reason is required to override the ranking');
    try {
      return await this.dataSource.transaction(async (tx) => {
        const booking = await this.state.lock(tx, bookingId);
        if (booking.status !== 'SEARCHING' && booking.status !== 'OFFERED') {
          throw new ConflictException(`Cannot override while booking is ${booking.status}`);
        }
        const candidate = (
          await this.rankCandidates(tx, bookingId, {
            includeExpired: true,
            includeIneligible: true,
          })
        ).find((c) => c.vehicleId === vehicleId);
        if (!candidate) {
          throw new BadRequestException(
            'Vehicle is not available for this booking (offline, stale location, busy, wrong category, out of range, or already declined)',
          );
        }
        if (!candidate.eligibility.eligible) {
          throw new BadRequestException({
            message: 'An ineligible vehicle can never be dispatched',
            details: candidate.eligibility.blockingReasons,
          });
        }
        if (booking.status === 'OFFERED') {
          const open = await tx.getRepository(DispatchOffer).findOneOrFail({
            where: { bookingId, status: 'OFFERED' },
            lock: { mode: 'pessimistic_write' },
          });
          await this.closeOffer(
            tx,
            open,
            booking,
            'WITHDRAWN',
            actorUserId,
            'Withdrawn for supervisor override',
          );
        }
        const offer = await this.createOffer(
          tx,
          booking,
          { ...candidate, rank: null },
          { userId: actorUserId },
          reason.trim(),
        );
        await this.audit.record(
          {
            action: 'dispatch.override',
            entityType: 'booking',
            entityId: bookingId,
            organizationId: booking.hospitalOrganizationId,
            actorUserId,
            reason: reason.trim(),
            metadata: {
              offerId: offer.id,
              vehicleId,
              automaticRank: candidate.rank,
              distanceM: candidate.distanceM,
            },
          },
          tx,
        );
        return offer;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('That vehicle has just received another offer; try again');
      }
      throw error;
    }
  }

  /** Releases the assigned vehicle and searches again (breakdown, delay, ...). */
  async reassign(bookingId: string, reason: string, actorUserId: string): Promise<void> {
    if (!reason?.trim()) throw new BadRequestException('A reason is required to reassign');
    await this.dataSource.transaction(async (tx) => {
      const booking = await this.state.lock(tx, bookingId);
      if (!REASSIGNABLE.includes(booking.status)) {
        throw new ConflictException(`Cannot reassign while booking is ${booking.status}`);
      }
      const previousVehicleId = booking.assignedVehicleId;
      await this.withdrawOpenOffer(tx, bookingId, 'Withdrawn for reassignment');
      if (previousVehicleId) {
        // The vehicle may have a problem: the crew must go back online deliberately.
        await this.releaseVehicle(tx, previousVehicleId, 'OFFLINE');
      }
      await this.state.transition(tx, booking, 'SEARCHING', {
        actorUserId,
        reason: reason.trim(),
        metadata: { reassignedFromVehicleId: previousVehicleId },
        changes: {
          assignedVehicleId: null,
          assignedDriverMembershipId: null,
          assignedOrganizationId: null,
        },
      });
      await this.audit.record(
        {
          action: 'dispatch.reassigned',
          entityType: 'booking',
          entityId: bookingId,
          organizationId: booking.hospitalOrganizationId,
          actorUserId,
          reason: reason.trim(),
          metadata: { previousVehicleId },
        },
        tx,
      );
    });
    await this.searchAndOffer(bookingId, { userId: null });
  }

  /** Marks a booking unfulfilled / operationally failed (FTS §4 FAILED). */
  async fail(bookingId: string, reason: string, actorUserId: string): Promise<Booking> {
    if (!reason?.trim())
      throw new BadRequestException('A reason is required to mark a booking failed');
    const failed = await this.dataSource.transaction(async (tx) => {
      const booking = await this.state.lock(tx, bookingId);
      await this.withdrawOpenOffer(tx, bookingId, 'Booking marked failed');
      if (booking.assignedVehicleId)
        await this.releaseVehicle(tx, booking.assignedVehicleId, 'OFFLINE');
      await this.state.transition(tx, booking, 'FAILED', { actorUserId, reason: reason.trim() });
      await this.audit.record(
        {
          action: 'booking.failed',
          entityType: 'booking',
          entityId: bookingId,
          organizationId: booking.hospitalOrganizationId,
          actorUserId,
          reason: reason.trim(),
        },
        tx,
      );
      return booking;
    });
    await this.events.publish({ type: 'booking.closed_without_trip', bookingId });
    return failed;
  }

  /**
   * Cancellation with a reason code, by the requester (`asRequester`) or a
   * dispatcher. Requesters may cancel only until arrival (OQ-019 #4).
   */
  async cancel(
    booking: Booking,
    reasonCode: string,
    reason: string | undefined,
    actorUserId: string,
    asRequester: boolean,
  ): Promise<Booking> {
    const cancelled = await this.dataSource.transaction(async (tx) => {
      const locked = await this.state.lock(tx, booking.id);
      if (asRequester && !requesterCanCancel(locked.status)) {
        throw new ConflictException(`A booking cannot be cancelled once it is ${locked.status}`);
      }
      const code = await tx
        .getRepository(CancellationReason)
        .findOne({ where: { code: reasonCode, isActive: true } });
      if (!code) throw new BadRequestException(`Unknown cancellation reason: ${reasonCode}`);
      if (code.code === 'OTHER' && !reason?.trim()) {
        throw new BadRequestException('Describe the reason when choosing OTHER');
      }

      await this.withdrawOpenOffer(tx, locked.id, 'Booking cancelled');
      if (locked.assignedVehicleId)
        await this.releaseVehicle(tx, locked.assignedVehicleId, 'ONLINE');
      await this.state.transition(tx, locked, 'CANCELLED', {
        actorUserId,
        reason: reason?.trim() || code.label,
        metadata: { cancellationReason: code.code, by: asRequester ? 'requester' : 'dispatcher' },
        changes: { cancellationReasonCode: code.code },
      });
      await this.audit.record(
        {
          action: 'booking.cancelled',
          entityType: 'booking',
          entityId: locked.id,
          organizationId: locked.hospitalOrganizationId,
          actorUserId,
          reason: reason?.trim() || null,
          metadata: { cancellationReason: code.code, by: asRequester ? 'requester' : 'dispatcher' },
        },
        tx,
      );
      return locked;
    });
    await this.events.publish({ type: 'booking.closed_without_trip', bookingId: booking.id });
    return cancelled;
  }

  async withdrawOpenOffer(tx: EntityManager, bookingId: string, reason: string): Promise<void> {
    const open = await tx
      .getRepository(DispatchOffer)
      .findOne({ where: { bookingId, status: 'OFFERED' }, lock: { mode: 'pessimistic_write' } });
    if (!open) return;
    open.status = 'WITHDRAWN';
    open.respondedAt = new Date();
    open.declineReason = reason.slice(0, 300);
    await tx.getRepository(DispatchOffer).save(open);
  }

  async releaseVehicle(
    tx: EntityManager,
    vehicleId: string,
    to: 'ONLINE' | 'OFFLINE',
  ): Promise<void> {
    await tx
      .getRepository(VehicleAvailability)
      .update({ vehicleId, status: 'BUSY' }, { status: to });
  }
}
