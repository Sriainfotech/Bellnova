import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireOrganizationPermission,
} from '../access-control/access.decorators';
import type { AccessContext, AuthPrincipal } from '../access-control/access.types';
import { DriverService } from './driver.service';
import { CrewStatusDto, DeclineOfferDto, HeartbeatDto, StartShiftDto } from './dto/dispatch.dto';

/**
 * Ambulance Partner App (driver/EMT). No platform override: only the driver
 * themself operates their shift and trips.
 */
@ApiTags('Driver')
@ApiBearerAuth()
@Controller('organizations/:organizationId/driver')
export class DriverController {
  constructor(private readonly driver: DriverService) {}

  @Post('shift')
  @RequireOrganizationPermission('driver.operate')
  @ApiOperation({ summary: 'Go online with an eligible vehicle of this partner' })
  async startShift(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: StartShiftDto,
  ) {
    const row = await this.driver.startShift(
      access.organizationId as string,
      principal.userId,
      body.vehicleId,
    );
    return {
      vehicleId: row.vehicleId,
      status: row.status,
      shiftStartedAt: row.shiftStartedAt.toISOString(),
    };
  }

  @Delete('shift')
  @RequireOrganizationPermission('driver.operate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Go offline (not allowed during a trip)' })
  async endShift(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
  ) {
    await this.driver.endShift(access.organizationId as string, principal.userId);
  }

  @Post('location')
  @RequireOrganizationPermission('driver.operate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'GPS heartbeat (location, battery, network)' })
  heartbeat(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: HeartbeatDto,
  ) {
    return this.driver.heartbeat(access.organizationId as string, principal.userId, body);
  }

  @Get('offers/current')
  @RequireOrganizationPermission('driver.operate')
  @ApiOperation({ summary: 'The job currently offered to me (no patient details until accepted)' })
  currentOffer(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
  ) {
    return this.driver.currentOffer(access.organizationId as string, principal.userId);
  }

  @Post('offers/:offerId/accept')
  @RequireOrganizationPermission('driver.operate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept the offered job' })
  accept(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('offerId', new ParseUUIDPipe()) offerId: string,
  ) {
    return this.driver.accept(access.organizationId as string, principal.userId, offerId);
  }

  @Post('offers/:offerId/decline')
  @RequireOrganizationPermission('driver.operate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Decline the offered job (it goes to the next ambulance)' })
  async decline(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('offerId', new ParseUUIDPipe()) offerId: string,
    @Body() body: DeclineOfferDto,
  ) {
    await this.driver.decline(
      access.organizationId as string,
      principal.userId,
      offerId,
      body.reason,
    );
  }

  @Get('assignment')
  @RequireOrganizationPermission('driver.operate')
  @ApiOperation({ summary: 'My current trip with the patient details needed to serve it' })
  assignment(@CurrentAccess() access: AccessContext, @CurrentPrincipal() principal: AuthPrincipal) {
    return this.driver.assignment(access.organizationId as string, principal.userId);
  }

  @Post('bookings/:bookingId/status')
  @RequireOrganizationPermission('driver.operate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move my trip to the next status' })
  async updateStatus(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CrewStatusDto,
  ) {
    const booking = await this.driver.updateStatus(
      access.organizationId as string,
      principal.userId,
      bookingId,
      body.status,
    );
    return { bookingId: booking.id, status: booking.status };
  }
}
