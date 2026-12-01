import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CurrentPrincipal, RequirePlatformPermission } from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import { AuditService } from '../audit/audit.service';
import { maskPhone } from '../users/phone';
import { BookingsService } from './bookings.service';
import { Booking, BookingPatientDetails, DispatchOffer } from './dispatch.entities';
import { DispatchService } from './dispatch.service';
import { CancelBookingDto, OverrideDto, QueueQueryDto, ReasonDto } from './dto/dispatch.dto';
import {
  BookingStatusEvent,
  BookingTimelineResponse,
  DispatchBookingDetailResponse,
  DispatchOverviewResponse,
  IncidentAlertEvent,
  QueueItemResponse,
  VehiclePositionEvent,
} from './dto/dispatch-responses.dto';
import { QueueService } from './queue.service';

/** Command Centre (FTS §3.5, DRD §6.1). */
@ApiTags('Dispatch (command centre)')
@ApiBearerAuth()
// Real-time event payloads (Socket.IO /realtime, room "dispatch") are documented as schemas too.
@ApiExtraModels(BookingStatusEvent, VehiclePositionEvent, IncidentAlertEvent)
@Controller('dispatch')
export class DispatchController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly bookings: BookingsService,
    private readonly dispatch: DispatchService,
    private readonly queues: QueueService,
    private readonly audit: AuditService,
  ) {}

  @Get('queue')
  @RequirePlatformPermission('platform.dispatch.read')
  @ApiOperation({
    summary:
      'Active bookings, oldest first, with the segments the backend assigns (emergency, hospital, unfulfilled, delayed)',
  })
  @ApiOkResponse({ type: [QueueItemResponse] })
  queue(@Query() query: QueueQueryDto) {
    return this.queues.queue(query);
  }

  @Get('overview')
  @RequirePlatformPermission('platform.dispatch.read')
  @ApiOperation({ summary: 'Dashboard: KPIs, segment counts and vehicle counts' })
  @ApiOkResponse({ type: DispatchOverviewResponse })
  overview() {
    return this.queues.overview();
  }

  @Get('vehicles')
  @RequirePlatformPermission('platform.dispatch.read')
  @ApiOperation({ summary: 'Live map: vehicles on shift with last location and stale flag' })
  async vehicles() {
    const rows = await this.dataSource.query<
      {
        vehicle_id: string;
        registration_number: string;
        service_category_code: string;
        organization_id: string;
        organization_name: string;
        status: string;
        lat: number | null;
        lng: number | null;
        last_location_at: Date | null;
        battery_percent: number | null;
        network_type: string | null;
        stale: boolean;
      }[]
    >(
      `SELECT va.vehicle_id, v.registration_number, v.service_category_code, va.organization_id,
              o.name AS organization_name, va.status,
              ST_Y(va.last_location::geometry) AS lat, ST_X(va.last_location::geometry) AS lng,
              va.last_location_at, va.battery_percent, va.network_type,
              (va.last_location_at IS NULL OR va.last_location_at < now() - make_interval(secs => $1)) AS stale
         FROM vehicle_availability va
         JOIN vehicles v ON v.id = va.vehicle_id
         JOIN organizations o ON o.id = va.organization_id
        WHERE va.status IN ('ONLINE', 'BUSY')
        ORDER BY o.name, v.registration_number`,
      [this.bookings.staleSeconds],
    );
    return rows.map((r) => ({
      vehicleId: r.vehicle_id,
      registrationNumber: r.registration_number,
      serviceCategory: r.service_category_code,
      organizationId: r.organization_id,
      organizationName: r.organization_name,
      availability: r.status,
      location: r.lat === null ? null : { lat: Number(r.lat), lng: Number(r.lng) },
      lastLocationAt: r.last_location_at ? new Date(r.last_location_at).toISOString() : null,
      stale: r.stale,
      batteryPercent: r.battery_percent,
      networkType: r.network_type,
    }));
  }

  @Get('bookings/:bookingId')
  @RequirePlatformPermission('platform.dispatch.read')
  @ApiOperation({
    summary:
      'Booking detail with patient contact. Every call is recorded in the audit log; use /timeline for live refreshes',
  })
  @ApiOkResponse({ type: DispatchBookingDetailResponse })
  async detail(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    const booking = await this.bookings.getOr404(bookingId);
    const [details, history, offers] = await Promise.all([
      this.dataSource.getRepository(BookingPatientDetails).findOneOrFail({ where: { bookingId } }),
      this.bookings.history(bookingId),
      this.offersOf(bookingId),
    ]);
    // Patient contact data viewed by operations staff is always audited.
    await this.audit.record({
      action: 'booking.patient_details_viewed',
      entityType: 'booking',
      entityId: bookingId,
      organizationId: booking.hospitalOrganizationId,
      actorUserId: principal.userId,
    });
    return {
      ...this.bookings.summary(booking),
      assignedVehicleId: booking.assignedVehicleId,
      assignedOrganizationId: booking.assignedOrganizationId,
      // Full history WITH free-text reasons: this endpoint is audited, the timeline endpoint is not.
      timeline: history.map((h) => ({
        from: h.fromStatus,
        to: h.toStatus,
        actorUserId: h.actorUserId,
        reason: h.reason,
        metadata: h.metadata,
        at: h.occurredAt.toISOString(),
      })),
      offers: offers.map((o) => ({
        id: o.id,
        vehicleId: o.vehicleId,
        organizationId: o.organizationId,
        rank: o.rank,
        distanceM: o.distanceM,
        status: o.status,
        isOverride: o.isOverride,
        overrideReason: o.overrideReason,
        offeredAt: o.offeredAt.toISOString(),
        expiresAt: o.expiresAt.toISOString(),
        respondedAt: o.respondedAt?.toISOString() ?? null,
        declineReason: o.declineReason,
      })),
      patient: {
        name: details.patientName,
        contactPhone: details.contactPhone,
        mobilityNeeds: details.mobilityNeeds,
        notes: details.notes,
      },
      requesterContact: maskPhone(details.contactPhone),
    };
  }

  @Get('bookings/:bookingId/timeline')
  @RequirePlatformPermission('platform.dispatch.read')
  @ApiOperation({
    summary:
      'Booking status timeline, offers and assignment WITHOUT patient contact data (not audited; safe to refresh live)',
  })
  @ApiOkResponse({ type: BookingTimelineResponse })
  async timeline(@Param('bookingId', new ParseUUIDPipe()) bookingId: string) {
    return this.timelineView(await this.bookings.getOr404(bookingId));
  }

  private offersOf(bookingId: string) {
    return this.dataSource
      .getRepository(DispatchOffer)
      .find({ where: { bookingId }, order: { offeredAt: 'ASC' } });
  }

  /**
   * Timeline, offers and assignment with NO free text (no reasons, notes, metadata, hospital reference or
   * landmark): this view is not audited and is refreshed live, so it must not be able to carry patient
   * details. The audited detail endpoint returns the free text.
   */
  private async timelineView(booking: Booking) {
    const [history, offers, [{ now }]] = await Promise.all([
      this.bookings.history(booking.id),
      this.offersOf(booking.id),
      this.dataSource.query<{ now: Date }[]>('SELECT now() AS now'),
    ]);
    return {
      ...this.bookings.safeSummary(booking),
      generatedAt: new Date(now).toISOString(),
      assignedVehicleId: booking.assignedVehicleId,
      assignedOrganizationId: booking.assignedOrganizationId,
      timeline: history.map((h) => ({
        from: h.fromStatus,
        to: h.toStatus,
        actorUserId: h.actorUserId,
        at: h.occurredAt.toISOString(),
      })),
      offers: offers.map((o) => ({
        id: o.id,
        vehicleId: o.vehicleId,
        organizationId: o.organizationId,
        rank: o.rank,
        distanceM: o.distanceM,
        status: o.status,
        isOverride: o.isOverride,
        offeredAt: o.offeredAt.toISOString(),
        expiresAt: o.expiresAt.toISOString(),
        respondedAt: o.respondedAt?.toISOString() ?? null,
      })),
    };
  }

  @Get('bookings/:bookingId/candidates')
  @RequirePlatformPermission('platform.dispatch.read')
  @ApiOperation({
    summary: 'Nearby ambulances of the requested category, ranked, with eligibility reasons',
  })
  async candidates(@Param('bookingId', new ParseUUIDPipe()) bookingId: string) {
    await this.bookings.getOr404(bookingId);
    const ranked = await this.dispatch.rankCandidates(this.dataSource.manager, bookingId, {
      includeExpired: true,
      includeIneligible: true,
    });
    return ranked;
  }

  @Post('bookings/:bookingId/retry-search')
  @RequirePlatformPermission('platform.dispatch.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Search again (includes ambulances that let earlier offers time out)' })
  async retry(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    const offer = await this.dispatch.retrySearch(bookingId, principal.userId);
    return { offered: offer !== null, offerId: offer?.id ?? null };
  }

  @Post('bookings/:bookingId/override')
  @RequirePlatformPermission('platform.dispatch.override')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Supervisor: offer to a specific eligible ambulance (reason required)' })
  async override(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: OverrideDto,
  ) {
    const offer = await this.dispatch.override(
      bookingId,
      body.vehicleId,
      body.reason,
      principal.userId,
    );
    return {
      offerId: offer.id,
      vehicleId: offer.vehicleId,
      expiresAt: offer.expiresAt.toISOString(),
    };
  }

  @Post('bookings/:bookingId/reassign')
  @RequirePlatformPermission('platform.dispatch.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Release the assigned ambulance and search again (reason required)' })
  async reassign(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: ReasonDto,
  ) {
    await this.bookings.getOr404(bookingId);
    await this.dispatch.reassign(bookingId, body.reason, principal.userId);
    return this.bookings.summary(await this.bookings.getById(bookingId));
  }

  @Post('bookings/:bookingId/cancel')
  @RequirePlatformPermission('platform.dispatch.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a booking on behalf of the requester' })
  async cancel(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CancelBookingDto,
  ) {
    const booking = await this.bookings.getOr404(bookingId);
    await this.dispatch.cancel(booking, body.reasonCode, body.reason, principal.userId, false);
    return this.bookings.summary(await this.bookings.getById(bookingId));
  }

  @Post('bookings/:bookingId/fail')
  @RequirePlatformPermission('platform.dispatch.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark unfulfilled / operationally failed (reason required)' })
  async fail(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: ReasonDto,
  ) {
    return this.bookings.summary(
      await this.dispatch.fail(bookingId, body.reason, principal.userId),
    );
  }

  @Post('offer-timeouts/run')
  @RequirePlatformPermission('platform.dispatch.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Process expired offers now (also runs on a timer)' })
  async runTimeouts() {
    return { expired: await this.dispatch.expireDueOffers() };
  }
}
