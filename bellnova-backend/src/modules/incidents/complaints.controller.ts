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
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  Authenticated,
  CurrentAccess,
  CurrentPrincipal,
  RequireOrganizationPermission,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AccessContext, AuthPrincipal } from '../access-control/access.types';
import { BookingsService } from '../dispatch/bookings.service';
import { ComplaintsService } from './complaints.service';
import {
  ComplaintListItemResponse,
  ComplaintListQuery,
  CreateComplaintDto,
  FeedbackDto,
  ResolveComplaintDto,
} from './dto/incidents.dto';

const feedbackView = (f: { rating: number; comment: string | null; createdAt: Date }) => ({
  rating: f.rating,
  comment: f.comment,
  createdAt: f.createdAt.toISOString(),
});
const complaintCreated = (c: {
  id: string;
  reference: string;
  status: string;
  category: string;
}) => ({
  id: c.id,
  reference: c.reference,
  status: c.status,
  category: c.category,
});

/** Patient App: complaints and feedback for my own bookings. */
@ApiTags('Complaints and feedback (patient)')
@ApiBearerAuth()
@Controller('bookings/:bookingId')
export class PatientComplaintsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly complaints: ComplaintsService,
  ) {}

  @Post('complaints')
  @Authenticated()
  @ApiOperation({ summary: 'File a complaint about my booking' })
  async create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CreateComplaintDto,
  ) {
    const booking = await this.bookings.getForPatient(principal.userId, bookingId);
    return complaintCreated(
      await this.complaints.create(
        booking,
        { userId: principal.userId, hospitalOrganizationId: null },
        body,
      ),
    );
  }

  @Get('complaints')
  @Authenticated()
  async list(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    await this.bookings.getForPatient(principal.userId, bookingId);
    return this.complaints.forBooking(bookingId);
  }

  @Post('feedback')
  @Authenticated()
  @ApiOperation({ summary: 'Rate a completed trip (1-5), once' })
  async feedback(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: FeedbackDto,
  ) {
    const booking = await this.bookings.getForPatient(principal.userId, bookingId);
    return feedbackView(
      await this.complaints.submitFeedback(booking, principal.userId, body.rating, body.comment),
    );
  }

  @Get('feedback')
  @Authenticated()
  async myFeedback(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    await this.bookings.getForPatient(principal.userId, bookingId);
    return { feedback: await this.complaints.feedbackFor(bookingId) };
  }
}

/** Hospital Portal: complaints and feedback for the hospital's own bookings. */
@ApiTags('Complaints and feedback (hospital)')
@ApiBearerAuth()
@Controller('organizations/:organizationId/bookings/:bookingId')
export class HospitalComplaintsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly complaints: ComplaintsService,
  ) {}

  @Post('complaints')
  @RequireOrganizationPermission('bookings.create')
  async create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CreateComplaintDto,
  ) {
    const organizationId = access.organizationId as string;
    const booking = await this.bookings.getForHospital(organizationId, bookingId);
    return complaintCreated(
      await this.complaints.create(
        booking,
        { userId: principal.userId, hospitalOrganizationId: organizationId },
        body,
      ),
    );
  }

  @Get('complaints')
  @RequireOrganizationPermission('bookings.read')
  async list(
    @CurrentAccess() access: AccessContext,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    await this.bookings.getForHospital(access.organizationId as string, bookingId);
    return this.complaints.forBooking(bookingId);
  }

  @Post('feedback')
  @RequireOrganizationPermission('bookings.create')
  async feedback(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: FeedbackDto,
  ) {
    const booking = await this.bookings.getForHospital(access.organizationId as string, bookingId);
    return feedbackView(
      await this.complaints.submitFeedback(booking, principal.userId, body.rating, body.comment),
    );
  }
}

/** Staff handling of complaints (Shift Supervisor, Compliance/Quality, Super Admin). */
@ApiTags('Complaints (staff)')
@ApiBearerAuth()
@Controller('complaints')
export class StaffComplaintsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Get()
  @RequirePlatformPermission('platform.complaints.read')
  @ApiOperation({ summary: 'Complaints, oldest first (the text is only in the audited detail)' })
  @ApiOkResponse({ type: [ComplaintListItemResponse] })
  list(@Query() query: ComplaintListQuery) {
    return this.complaints.list({ status: query.status }, query.limit);
  }

  @Get(':id')
  @RequirePlatformPermission('platform.complaints.read')
  @ApiOperation({ summary: 'Complaint detail (every view is audited)' })
  detail(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.complaints.detail(id, principal.userId);
  }

  @Post(':id/claim')
  @RequirePlatformPermission('platform.complaints.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign to me and move to IN_REVIEW' })
  claim(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.complaints.claim(id, principal.userId);
  }

  @Post(':id/resolve')
  @RequirePlatformPermission('platform.complaints.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve with a note the complainant can read' })
  resolve(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ResolveComplaintDto,
  ) {
    return this.complaints.resolve(id, principal.userId, body.resolution);
  }

  @Post(':id/close')
  @RequirePlatformPermission('platform.complaints.manage')
  @HttpCode(HttpStatus.OK)
  close(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.complaints.close(id, principal.userId);
  }
}
