import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager, In, QueryFailedError } from 'typeorm';
import { DomainEvents } from '../../common/events/domain-events';
import type { AppConfigService } from '../../config/config.helpers';
import { stableStringify } from '../audit/audit-hash';
import { AuditService } from '../audit/audit.service';
import {
  type BookingStatus,
  generateBookingReference,
  isTrackingActive,
  patientLabel,
} from './booking-rules';
import { BookingStateService } from './booking-state.service';
import {
  Booking,
  BookingPatientDetails,
  BookingStatusHistory,
  CancellationReason,
  fromPoint,
  toPoint,
} from './dispatch.entities';
import { DispatchService } from './dispatch.service';

export interface Place {
  lat: number;
  lng: number;
  address: string;
  landmark?: string;
}

export interface NewBooking {
  serviceCategory: string;
  pickup: Place;
  destination: Place;
  contactPhone: string;
  patientName?: string;
  mobilityNeeds?: string;
  notes?: string;
  hospitalReference?: string;
}

export interface Requester {
  userId: string;
  channel: 'PATIENT' | 'HOSPITAL';
  hospitalOrganizationId?: string;
}

/** Who is looking at a booking; decides what is visible. */
export interface Viewer {
  kind: 'requester' | 'hospital' | 'dispatcher';
}

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly state: BookingStateService,
    private readonly dispatch: DispatchService,
    private readonly audit: AuditService,
    private readonly events: DomainEvents,
  ) {}

  get emergencyNumbers(): string[] {
    return this.config.get('PUBLIC_EMERGENCY_NUMBERS', { infer: true }).split(',');
  }

  async referenceData() {
    const reasons = await this.dataSource
      .getRepository(CancellationReason)
      .find({ where: { isActive: true }, order: { sortOrder: 'ASC' } });
    return {
      cancellationReasons: reasons.map((r) => ({ code: r.code, label: r.label })),
      publicEmergencyNumbers: this.emergencyNumbers,
    };
  }

  /**
   * Creates a booking (idempotent per requester + Idempotency-Key, DRD §9.1),
   * validates it and starts the search. The same key with a different payload
   * is rejected.
   */
  async create(
    input: NewBooking,
    requester: Requester,
    idempotencyKey: string,
  ): Promise<{ booking: Booking; replayed: boolean }> {
    const requestHash = createHash('sha256')
      .update(
        stableStringify({
          ...input,
          channel: requester.channel,
          org: requester.hospitalOrganizationId ?? null,
        }),
      )
      .digest('hex');

    const existing = await this.dataSource
      .getRepository(Booking)
      .findOne({ where: { requestedByUserId: requester.userId, idempotencyKey } });
    if (existing) return this.replay(existing, requestHash);

    const categoryRows = await this.dataSource.query<{ is_active: boolean }[]>(
      'SELECT is_active FROM service_categories WHERE code = $1',
      [input.serviceCategory],
    );
    if (!categoryRows[0]?.is_active) {
      throw new BadRequestException(
        `Unknown or inactive service category: ${input.serviceCategory}`,
      );
    }

    let booking: Booking;
    try {
      booking = await this.dataSource.transaction(async (tx) => {
        const created = await this.insertWithUniqueReference(tx, {
          channel: requester.channel,
          requestedByUserId: requester.userId,
          hospitalOrganizationId: requester.hospitalOrganizationId ?? null,
          hospitalReference: input.hospitalReference?.trim() || null,
          serviceCategoryCode: input.serviceCategory,
          pickupLocation: toPoint(input.pickup.lat, input.pickup.lng),
          pickupAddress: input.pickup.address.trim(),
          pickupLandmark: input.pickup.landmark?.trim() || null,
          destinationLocation: toPoint(input.destination.lat, input.destination.lng),
          destinationAddress: input.destination.address.trim(),
          status: 'CREATED',
          idempotencyKey,
          requestHash,
        });
        await tx.getRepository(BookingPatientDetails).insert({
          bookingId: created.id,
          patientName: input.patientName?.trim() || null,
          contactPhone: input.contactPhone,
          mobilityNeeds: input.mobilityNeeds?.trim() || null,
          notes: input.notes?.trim() || null,
        });
        await this.state.recordInitial(tx, created.id, requester.userId);
        // Validation (required data, active category) passed above.
        await this.state.transition(tx, created, 'VALIDATED', { actorUserId: null });
        await this.state.transition(tx, created, 'SEARCHING', { actorUserId: null });
        await this.audit.record(
          {
            action: 'booking.created',
            entityType: 'booking',
            entityId: created.id,
            organizationId: requester.hospitalOrganizationId ?? null,
            actorUserId: requester.userId,
            metadata: { channel: requester.channel, serviceCategory: input.serviceCategory },
          },
          tx,
        );
        return created;
      });
    } catch (error) {
      // Two identical requests raced: return the winner.
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { constraint?: string })?.constraint === 'uq_bookings_idempotency'
      ) {
        const winner = await this.dataSource
          .getRepository(Booking)
          .findOneOrFail({ where: { requestedByUserId: requester.userId, idempotencyKey } });
        return this.replay(winner, requestHash);
      }
      throw error;
    }

    await this.events.publish({ type: 'booking.created', bookingId: booking.id });
    try {
      await this.dispatch.searchAndOffer(booking.id, { userId: null });
    } catch (error) {
      // The booking exists and stays SEARCHING; dispatchers see it in the queue.
      this.logger.error(
        `Initial search failed for booking ${booking.id}: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
    return { booking: await this.getById(booking.id), replayed: false };
  }

  private replay(existing: Booking, requestHash: string): { booking: Booking; replayed: true } {
    if (existing.requestHash !== requestHash) {
      throw new ConflictException('This Idempotency-Key was already used for a different booking');
    }
    return { booking: existing, replayed: true };
  }

  private async insertWithUniqueReference(
    tx: EntityManager,
    values: Partial<Booking>,
  ): Promise<Booking> {
    const repo = tx.getRepository(Booking);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const reference = generateBookingReference();
      if (await repo.exists({ where: { reference } })) continue;
      return repo.save(repo.create({ ...values, reference }));
    }
    throw new Error('Could not allocate a unique booking reference');
  }

  getById(id: string): Promise<Booking> {
    return this.dataSource.getRepository(Booking).findOneOrFail({ where: { id } });
  }

  /** For operations staff: any booking, or 404. */
  async getOr404(id: string): Promise<Booking> {
    const booking = await this.dataSource.getRepository(Booking).findOne({ where: { id } });
    if (!booking) throw new NotFoundException('Booking not found');
    return booking;
  }

  get staleSeconds(): number {
    return this.config.get('DISPATCH_LOCATION_STALE_SECONDS', { infer: true });
  }

  // --- Scoped access ---------------------------------------------------------------

  /** A patient sees only bookings they created themselves (patient channel). */
  async getForPatient(userId: string, bookingId: string): Promise<Booking> {
    const booking = await this.dataSource
      .getRepository(Booking)
      .findOne({ where: { id: bookingId, requestedByUserId: userId, channel: 'PATIENT' } });
    if (!booking) throw new NotFoundException('Booking not found');
    return booking;
  }

  listForPatient(userId: string): Promise<Booking[]> {
    return this.dataSource.getRepository(Booking).find({
      where: { requestedByUserId: userId, channel: 'PATIENT' },
      order: { createdAt: 'DESC' },
      take: 100,
    });
  }

  /** Hospital staff see all bookings of their hospital. */
  async getForHospital(organizationId: string, bookingId: string): Promise<Booking> {
    const booking = await this.dataSource
      .getRepository(Booking)
      .findOne({ where: { id: bookingId, hospitalOrganizationId: organizationId } });
    if (!booking) throw new NotFoundException('Booking not found');
    return booking;
  }

  listForHospital(organizationId: string): Promise<Booking[]> {
    return this.dataSource.getRepository(Booking).find({
      where: { hospitalOrganizationId: organizationId },
      order: { createdAt: 'DESC' },
      take: 200,
    });
  }

  // --- Views -------------------------------------------------------------------------

  /**
   * Fare summary for the booking view. Read-only view over the billing
   * module's tables (like the access-control read model), so dispatch does not
   * depend on billing. Full detail: GET .../bookings/{id}/bill.
   */
  private async fareSummary(bookingId: string) {
    const [row] = await this.dataSource.query<
      {
        billing_status: string;
        payment_status: string;
        estimate_total: string | null;
        current_kind: string | null;
        current_total: string | null;
      }[]
    >(
      `SELECT f.billing_status, f.payment_status,
              (SELECT total_paise FROM fare_quotes q WHERE q.booking_id = f.booking_id AND q.kind = 'ESTIMATE'
                ORDER BY version LIMIT 1)::text AS estimate_total,
              (SELECT kind FROM fare_quotes q WHERE q.booking_id = f.booking_id ORDER BY version DESC LIMIT 1) AS current_kind,
              (SELECT total_paise FROM fare_quotes q WHERE q.booking_id = f.booking_id ORDER BY version DESC LIMIT 1)::text AS current_total
         FROM booking_financials f WHERE f.booking_id = $1`,
      [bookingId],
    );
    if (!row) return { status: 'QUOTE_REQUIRED' as const };
    return {
      status: row.billing_status,
      paymentStatus: row.payment_status,
      estimatedTotalPaise: row.estimate_total === null ? null : Number(row.estimate_total),
      finalTotalPaise:
        row.current_kind && row.current_kind !== 'ESTIMATE' && row.current_total !== null
          ? Number(row.current_total)
          : null,
      currency: 'INR',
    };
  }

  /** Requester-facing view (patient or hospital). */
  async requesterView(booking: Booking) {
    const [details, history, vehicle, fare] = await Promise.all([
      this.dataSource
        .getRepository(BookingPatientDetails)
        .findOneOrFail({ where: { bookingId: booking.id } }),
      this.history(booking.id),
      this.vehicleSnapshot(booking),
      this.fareSummary(booking.id),
    ]);
    const searching = booking.status === 'SEARCHING' || booking.status === 'OFFERED';
    return {
      ...this.summary(booking),
      patient: {
        name: details.patientName,
        contactPhone: details.contactPhone,
        mobilityNeeds: details.mobilityNeeds,
        notes: details.notes,
      },
      fare,
      availabilityNote: searching
        ? 'Availability is provisional until an ambulance partner accepts the booking'
        : null,
      vehicle,
      publicEmergencyNumbers:
        booking.status === 'FAILED' || booking.searchExhaustedAt
          ? this.emergencyNumbers
          : undefined,
      timeline: history.map((h) => ({
        status: h.toStatus,
        displayStatus: patientLabel(h.toStatus),
        at: h.occurredAt.toISOString(),
      })),
    };
  }

  /**
   * The summary WITHOUT free text (no hospital reference, status reason or landmark). Used by unaudited
   * views, because those free-text fields can contain patient details.
   */
  safeSummary(booking: Booking) {
    return {
      id: booking.id,
      reference: booking.reference,
      channel: booking.channel,
      hospitalOrganizationId: booking.hospitalOrganizationId,
      status: booking.status,
      displayStatus: patientLabel(booking.status),
      cancellationReasonCode: booking.cancellationReasonCode,
      serviceCategory: booking.serviceCategoryCode,
      pickup: { ...fromPoint(booking.pickupLocation), address: booking.pickupAddress },
      destination: {
        ...fromPoint(booking.destinationLocation),
        address: booking.destinationAddress,
      },
      noEligibleAmbulanceSince: booking.searchExhaustedAt?.toISOString() ?? null,
      createdAt: booking.createdAt.toISOString(),
      updatedAt: booking.updatedAt.toISOString(),
    };
  }

  summary(booking: Booking) {
    return {
      id: booking.id,
      reference: booking.reference,
      channel: booking.channel,
      hospitalOrganizationId: booking.hospitalOrganizationId,
      hospitalReference: booking.hospitalReference,
      status: booking.status,
      displayStatus: patientLabel(booking.status),
      statusReason: booking.statusReason,
      cancellationReasonCode: booking.cancellationReasonCode,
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
      noEligibleAmbulanceSince: booking.searchExhaustedAt?.toISOString() ?? null,
      createdAt: booking.createdAt.toISOString(),
      updatedAt: booking.updatedAt.toISOString(),
    };
  }

  history(bookingId: string): Promise<BookingStatusHistory[]> {
    return this.dataSource
      .getRepository(BookingStatusHistory)
      .find({ where: { bookingId }, order: { id: 'ASC' } });
  }

  /**
   * Assigned vehicle identity, plus its live location only while tracking is
   * active (ACCEPTED…AT_DESTINATION); location sharing stops at completion.
   */
  private async vehicleSnapshot(booking: Booking) {
    if (!booking.assignedVehicleId) return null;
    const [row] = await this.dataSource.query<
      {
        registration_number: string;
        service_category_code: string;
        lat: number | null;
        lng: number | null;
        last_location_at: Date | null;
      }[]
    >(
      `SELECT v.registration_number, v.service_category_code,
              ST_Y(va.last_location::geometry) AS lat, ST_X(va.last_location::geometry) AS lng,
              va.last_location_at
         FROM vehicles v LEFT JOIN vehicle_availability va ON va.vehicle_id = v.id
        WHERE v.id = $1`,
      [booking.assignedVehicleId],
    );
    if (!row) return null;
    const tracking = isTrackingActive(booking.status) && row.lat !== null && row.last_location_at;
    const staleSeconds = this.config.get('DISPATCH_LOCATION_STALE_SECONDS', { infer: true });
    return {
      registrationNumber: row.registration_number,
      serviceCategory: row.service_category_code,
      location: tracking
        ? {
            lat: Number(row.lat),
            lng: Number(row.lng),
            lastUpdatedAt: new Date(row.last_location_at as Date).toISOString(),
            stale:
              Date.now() - new Date(row.last_location_at as Date).getTime() > staleSeconds * 1000,
          }
        : null,
    };
  }

  async organizationType(organizationId: string): Promise<string | null> {
    const [row] = await this.dataSource.query<{ type: string }[]>(
      'SELECT type FROM organizations WHERE id = $1',
      [organizationId],
    );
    return row?.type ?? null;
  }

  /** Statuses with dispatcher attention (used by the queue). */
  listActive(statuses: BookingStatus[], limit = 500): Promise<Booking[]> {
    return this.dataSource.getRepository(Booking).find({
      where: { status: In(statuses) },
      order: { createdAt: 'ASC' },
      take: limit,
    });
  }
}
