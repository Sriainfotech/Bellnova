import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { DomainEvents } from '../../common/events/domain-events';
import { AuditService } from '../audit/audit.service';
import { ComplianceService } from '../fleet/compliance.service';
import { type BookingStatus, isTrackingActive, nextCrewStatus } from './booking-rules';
import { BookingStateService } from './booking-state.service';
import {
  Booking,
  BookingPatientDetails,
  DispatchOffer,
  fromPoint,
  toPoint,
  TripLocation,
  VehicleAvailability,
} from './dispatch.entities';
import { DispatchService } from './dispatch.service';

export interface Heartbeat {
  lat: number;
  lng: number;
  accuracyM?: number;
  batteryPercent?: number;
  networkType?: string;
  recordedAt: string;
}

/** Location fixes older than this are stored in trip history but never become "latest". */
const MAX_FIX_AGE_MS = 10 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 60 * 1000;

const ACTIVE_TRIP_STATUSES: BookingStatus[] = [
  'ACCEPTED',
  'EN_ROUTE',
  'ARRIVED',
  'ON_TRIP',
  'AT_DESTINATION',
];

/**
 * Partner/Driver App operations (FTS §3.2, DRD §4.2). Every call is scoped to
 * the caller's own ACTIVE Driver/EMT membership in the fleet partner from the
 * URL; a driver can never act on another driver's shift, offer or trip.
 */
@Injectable()
export class DriverService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly compliance: ComplianceService,
    private readonly dispatch: DispatchService,
    private readonly state: BookingStateService,
    private readonly audit: AuditService,
    private readonly events: DomainEvents,
  ) {}

  async membershipOf(organizationId: string, userId: string): Promise<string> {
    const rows = await this.dataSource.query<{ id: string }[]>(
      `SELECT m.id FROM organization_memberships m
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id AND r.code = 'DRIVER_EMT'
        WHERE m.organization_id = $1 AND m.user_id = $2 AND m.status = 'ACTIVE'`,
      [organizationId, userId],
    );
    if (rows.length === 0)
      throw new ForbiddenException('You are not an active Driver/EMT of this partner');
    return rows[0].id;
  }

  // --- Shift -----------------------------------------------------------------------

  async startShift(organizationId: string, userId: string, vehicleId: string) {
    const membershipId = await this.membershipOf(organizationId, userId);
    const eligibility = (
      await this.compliance.dispatchEligibility([
        { organizationId, vehicleId, driverMembershipId: membershipId },
      ])
    ).get(vehicleId);
    if (!eligibility?.eligible) {
      throw new ConflictException({
        message: 'This vehicle and driver are not eligible to go online',
        details: eligibility?.blockingReasons ?? ['Vehicle not found'],
      });
    }

    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(VehicleAvailability);
      const onOtherVehicle = await repo.findOne({
        where: { driverMembershipId: membershipId, status: In(['ONLINE', 'BUSY']) },
      });
      if (onOtherVehicle && onOtherVehicle.vehicleId !== vehicleId) {
        throw new ConflictException('You are already on shift with another vehicle');
      }
      const current = await repo.findOne({
        where: { vehicleId },
        lock: { mode: 'pessimistic_write' },
      });
      if (current && current.status !== 'OFFLINE' && current.driverMembershipId !== membershipId) {
        throw new ConflictException('This vehicle is already on shift with another driver');
      }
      if (current?.status === 'BUSY') return current; // already on an active trip

      const row = repo.create({
        vehicleId,
        organizationId,
        driverMembershipId: membershipId,
        status: 'ONLINE',
        lastLocation: null,
        lastLocationAt: null,
        lastAccuracyM: null,
        batteryPercent: null,
        networkType: null,
        shiftStartedAt: new Date(),
      });
      await repo.save(row);
      await this.audit.record(
        {
          action: 'driver.shift_started',
          entityType: 'vehicle',
          entityId: vehicleId,
          organizationId,
          actorUserId: userId,
          metadata: { driverMembershipId: membershipId },
        },
        tx,
      );
      return row;
    });
  }

  async endShift(organizationId: string, userId: string): Promise<void> {
    const membershipId = await this.membershipOf(organizationId, userId);
    const bookingToResearch = await this.dataSource.transaction(async (tx) => {
      const row = await tx.getRepository(VehicleAvailability).findOne({
        where: { driverMembershipId: membershipId, status: In(['ONLINE', 'BUSY']) },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new ConflictException('You are not on shift');
      if (row.status === 'BUSY') {
        throw new ConflictException('Complete or hand over your current trip before going offline');
      }
      // An unanswered offer goes back to the search.
      const open = await tx.getRepository(DispatchOffer).findOne({
        where: { vehicleId: row.vehicleId, status: 'OFFERED' },
        lock: { mode: 'pessimistic_write' },
      });
      let bookingId: string | null = null;
      if (open) {
        const booking = await this.state.lock(tx, open.bookingId);
        open.status = 'WITHDRAWN';
        open.respondedAt = new Date();
        open.declineReason = 'Crew went offline';
        await tx.getRepository(DispatchOffer).save(open);
        if (booking.status === 'OFFERED') {
          await this.state.transition(tx, booking, 'SEARCHING', {
            actorUserId: userId,
            reason: 'Crew went offline',
            metadata: { offerId: open.id },
          });
          bookingId = booking.id;
        }
      }
      row.status = 'OFFLINE';
      await tx.getRepository(VehicleAvailability).save(row);
      await this.audit.record(
        {
          action: 'driver.shift_ended',
          entityType: 'vehicle',
          entityId: row.vehicleId,
          organizationId,
          actorUserId: userId,
        },
        tx,
      );
      return bookingId;
    });
    if (bookingToResearch) await this.dispatch.searchAndOffer(bookingToResearch, { userId: null });
  }

  // --- Location heartbeat --------------------------------------------------------------

  async heartbeat(organizationId: string, userId: string, beat: Heartbeat) {
    const membershipId = await this.membershipOf(organizationId, userId);
    const recordedAt = new Date(beat.recordedAt);
    const now = Date.now();
    if (Number.isNaN(recordedAt.getTime()) || recordedAt.getTime() > now + MAX_CLOCK_SKEW_MS) {
      throw new BadRequestException('recordedAt is invalid or in the future');
    }

    const result = await this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(VehicleAvailability);
      const row = await repo.findOne({
        where: { driverMembershipId: membershipId, status: In(['ONLINE', 'BUSY']) },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new ConflictException('Go on shift before sending location');

      const fresh = now - recordedAt.getTime() <= MAX_FIX_AGE_MS;
      const newer = !row.lastLocationAt || recordedAt > row.lastLocationAt;
      if (fresh && newer) {
        row.lastLocation = toPoint(beat.lat, beat.lng);
        row.lastLocationAt = recordedAt;
        row.lastAccuracyM = beat.accuracyM ?? null;
      }
      if (beat.batteryPercent !== undefined) row.batteryPercent = beat.batteryPercent;
      if (beat.networkType !== undefined) row.networkType = beat.networkType;
      await repo.save(row);

      // Trip GPS history only while assigned to an active booking (DRD §8, FTS §10).
      let tripBookingId: string | null = null;
      if (row.status === 'BUSY') {
        const booking = await tx.getRepository(Booking).findOne({
          where: { assignedVehicleId: row.vehicleId, status: In(ACTIVE_TRIP_STATUSES) },
        });
        if (booking) {
          await tx.getRepository(TripLocation).insert({
            bookingId: booking.id,
            vehicleId: row.vehicleId,
            location: toPoint(beat.lat, beat.lng),
            accuracyM: beat.accuracyM ?? null,
            recordedAt,
          });
          tripBookingId = booking.id;
        }
      }
      return {
        status: row.status,
        acceptedAsLatest: fresh && newer,
        recordedForTrip: tripBookingId,
        vehicleId: row.vehicleId,
      };
    });
    // Live position for the command-centre map and, during a trip, the requester.
    if (result.acceptedAsLatest) {
      await this.events.publish({
        type: 'vehicle.location',
        vehicleId: result.vehicleId,
        organizationId,
        availability: result.status,
        bookingId: result.recordedForTrip,
        lat: beat.lat,
        lng: beat.lng,
        at: recordedAt.toISOString(),
      });
    }
    const { vehicleId: _vehicleId, ...response } = result;
    return response;
  }

  // --- Offers ------------------------------------------------------------------------

  /** The open offer for this driver, with the minimum information needed to decide. */
  async currentOffer(organizationId: string, userId: string) {
    const membershipId = await this.membershipOf(organizationId, userId);
    const offer = await this.dataSource
      .getRepository(DispatchOffer)
      .findOne({ where: { driverMembershipId: membershipId, status: 'OFFERED' } });
    if (!offer) return { offer: null };
    const booking = await this.dataSource
      .getRepository(Booking)
      .findOneOrFail({ where: { id: offer.bookingId } });
    // No patient name, phone or notes before the job is accepted.
    return {
      offer: {
        id: offer.id,
        bookingReference: booking.reference,
        serviceCategory: booking.serviceCategoryCode,
        pickup: {
          ...fromPoint(booking.pickupLocation),
          address: booking.pickupAddress,
          landmark: booking.pickupLandmark,
        },
        destinationAddress: booking.destinationAddress,
        distanceToPickupM: offer.distanceM,
        expiresAt: offer.expiresAt.toISOString(),
      },
    };
  }

  async accept(organizationId: string, userId: string, offerId: string) {
    const membershipId = await this.membershipOf(organizationId, userId);
    await this.dispatch.accept(offerId, membershipId, userId);
    return this.assignment(organizationId, userId);
  }

  async decline(organizationId: string, userId: string, offerId: string, reason?: string) {
    const membershipId = await this.membershipOf(organizationId, userId);
    await this.dispatch.decline(offerId, membershipId, userId, reason);
  }

  // --- Trip execution ----------------------------------------------------------------

  /** The driver's current trip with the patient details needed to serve it. */
  async assignment(organizationId: string, userId: string) {
    const membershipId = await this.membershipOf(organizationId, userId);
    const booking = await this.dataSource.getRepository(Booking).findOne({
      where: { assignedDriverMembershipId: membershipId, status: In(ACTIVE_TRIP_STATUSES) },
    });
    if (!booking) return { assignment: null };
    const details = await this.dataSource
      .getRepository(BookingPatientDetails)
      .findOneOrFail({ where: { bookingId: booking.id } });
    return {
      assignment: {
        bookingId: booking.id,
        reference: booking.reference,
        status: booking.status,
        nextStatus: nextCrewStatus(booking.status),
        serviceCategory: booking.serviceCategoryCode,
        pickup: {
          ...fromPoint(booking.pickupLocation),
          address: booking.pickupAddress,
          landmark: booking.pickupLandmark,
        },
        destination: {
          ...fromPoint(booking.destinationLocation),
          address: booking.destinationAddress,
        },
        patient: {
          name: details.patientName,
          contactPhone: details.contactPhone,
          mobilityNeeds: details.mobilityNeeds,
          notes: details.notes,
        },
      },
    };
  }

  /** Moves the driver's own trip exactly one step forward. */
  async updateStatus(organizationId: string, userId: string, bookingId: string, to: BookingStatus) {
    const membershipId = await this.membershipOf(organizationId, userId);
    await this.dataSource.transaction(async (tx) => {
      const booking = await this.state.lock(tx, bookingId);
      if (
        booking.assignedDriverMembershipId !== membershipId ||
        !isTrackingActive(booking.status)
      ) {
        throw new NotFoundException('Trip not found');
      }
      const expected = nextCrewStatus(booking.status);
      if (to !== expected) {
        throw new ConflictException(
          `Next status must be ${expected ?? 'none'} (current: ${booking.status})`,
        );
      }
      await this.state.transition(tx, booking, to, { actorUserId: userId });
      if (to === 'COMPLETED' && booking.assignedVehicleId) {
        await this.dispatch.releaseVehicle(tx, booking.assignedVehicleId, 'ONLINE');
      }
    });
    if (to === 'COMPLETED') {
      await this.events.publish({ type: 'booking.completed', bookingId });
    }
    return this.dataSource.getRepository(Booking).findOneOrFail({ where: { id: bookingId } });
  }
}
