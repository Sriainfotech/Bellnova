import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  Authenticated,
  CurrentAccess,
  CurrentPrincipal,
  RequireOrganizationPermission,
} from '../access-control/access.decorators';
import type { AccessContext, AuthPrincipal } from '../access-control/access.types';
import { BookingsService } from './bookings.service';
import { DispatchService } from './dispatch.service';
import { CancelBookingDto, CreateBookingDto, HospitalCreateBookingDto } from './dto/dispatch.dto';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/;

function requireIdempotencyKey(value: string | undefined): string {
  if (!value || !IDEMPOTENCY_KEY.test(value)) {
    throw new BadRequestException(
      'Idempotency-Key header is required (8-128 characters: letters, digits, . _ : -)',
    );
  }
  return value;
}

const idempotencyHeader = ApiHeader({
  name: 'Idempotency-Key',
  required: true,
  description: 'Unique per booking attempt; retries with the same key return the same booking',
});

/** Patient App: a person books and tracks their own bookings. */
@ApiTags('Bookings (patient)')
@ApiBearerAuth()
@Controller('bookings')
export class PatientBookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly dispatch: DispatchService,
  ) {}

  @Get('reference-data')
  @Authenticated()
  @ApiOperation({ summary: 'Cancellation reasons and public emergency numbers' })
  referenceData() {
    return this.bookings.referenceData();
  }

  @Post()
  @Authenticated()
  @idempotencyHeader
  @ApiOperation({ summary: 'Request an ambulance now (fare: quote required)' })
  async create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: CreateBookingDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { booking, replayed } = await this.bookings.create(
      body,
      { userId: principal.userId, channel: 'PATIENT' },
      requireIdempotencyKey(key),
    );
    res.status(replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return this.bookings.requesterView(booking);
  }

  @Get()
  @Authenticated()
  @ApiOperation({ summary: 'My bookings' })
  async list(@CurrentPrincipal() principal: AuthPrincipal) {
    return (await this.bookings.listForPatient(principal.userId)).map((b) =>
      this.bookings.summary(b),
    );
  }

  @Get(':bookingId')
  @Authenticated()
  @ApiOperation({ summary: 'Booking status, timeline and live vehicle location' })
  async get(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    return this.bookings.requesterView(
      await this.bookings.getForPatient(principal.userId, bookingId),
    );
  }

  @Post(':bookingId/cancel')
  @Authenticated()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel my booking (until the ambulance has arrived)' })
  async cancel(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CancelBookingDto,
  ) {
    const booking = await this.bookings.getForPatient(principal.userId, bookingId);
    await this.dispatch.cancel(booking, body.reasonCode, body.reason, principal.userId, true);
    return this.bookings.requesterView(await this.bookings.getById(bookingId));
  }
}

/** Hospital Portal: desk agents book and track transfers for their hospital (DRD §5, FTS §7). */
@ApiTags('Bookings (hospital)')
@ApiBearerAuth()
@Controller('organizations/:organizationId/bookings')
export class HospitalBookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly dispatch: DispatchService,
  ) {}

  @Post()
  @RequireOrganizationPermission('bookings.create')
  @idempotencyHeader
  @ApiOperation({ summary: 'Request an ambulance for the hospital' })
  async create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: HospitalCreateBookingDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const organizationId = access.organizationId as string;
    await this.assertHospital(organizationId);
    const { booking, replayed } = await this.bookings.create(
      body,
      { userId: principal.userId, channel: 'HOSPITAL', hospitalOrganizationId: organizationId },
      requireIdempotencyKey(key),
    );
    res.status(replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return this.bookings.requesterView(booking);
  }

  @Get()
  @RequireOrganizationPermission('bookings.read')
  @ApiOperation({ summary: "The hospital's booking queue" })
  async list(@CurrentAccess() access: AccessContext) {
    return (await this.bookings.listForHospital(access.organizationId as string)).map((b) =>
      this.bookings.summary(b),
    );
  }

  @Get(':bookingId')
  @RequireOrganizationPermission('bookings.read')
  @ApiOperation({ summary: 'Booking status, timeline and live vehicle location' })
  async get(
    @CurrentAccess() access: AccessContext,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    return this.bookings.requesterView(
      await this.bookings.getForHospital(access.organizationId as string, bookingId),
    );
  }

  @Post(':bookingId/cancel')
  @RequireOrganizationPermission('bookings.create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a hospital booking (until the ambulance has arrived)' })
  async cancel(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CancelBookingDto,
  ) {
    const booking = await this.bookings.getForHospital(access.organizationId as string, bookingId);
    await this.dispatch.cancel(booking, body.reasonCode, body.reason, principal.userId, true);
    return this.bookings.requesterView(await this.bookings.getById(bookingId));
  }

  private async assertHospital(organizationId: string): Promise<void> {
    const type = await this.bookings.organizationType(organizationId);
    if (type !== 'HOSPITAL')
      throw new BadRequestException('Only hospitals can create hospital bookings');
  }
}
