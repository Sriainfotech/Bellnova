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
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AccessContext, AuthPrincipal } from '../access-control/access.types';
import { ComplianceConsoleService, type Viewer } from './compliance-console.service';
import { ComplianceService } from './compliance.service';
import {
  AdminSummaryResponse,
  ComplianceListQuery,
  CrewDetailResponse,
  CrewListPage,
  EligibilityResponse,
  PartnerDetailResponse,
  PartnerListPage,
  PolicyVersionsResponse,
  PublishedPolicyResponse,
  PublishPolicyDto,
  ReviewStartedResponse,
  VehicleDetailResponse,
  VehicleListPage,
  VehicleListQuery,
} from './dto/compliance-console.dto';

const viewerOf = (principal: AuthPrincipal, access: AccessContext): Viewer => ({
  userId: principal.userId,
  canReview: access.permissions.has('platform.compliance.review'),
});

/**
 * Admin / Finance Console, Phase 2: read models for the compliance screens, the eligibility API,
 * policy versions and the review-started marker. Decisions themselves stay on the organisation routes
 * in FleetController (E2.06, E2.07).
 */
@ApiTags('Compliance console')
@ApiBearerAuth()
@Controller()
export class ComplianceConsoleController {
  constructor(
    private readonly console: ComplianceConsoleService,
    private readonly compliance: ComplianceService,
  ) {}

  @Get('admin/summary')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({ summary: 'Dashboard queue counts (each count only with its permission)' })
  @ApiOkResponse({ type: AdminSummaryResponse })
  summary(@CurrentAccess() access: AccessContext): Promise<AdminSummaryResponse> {
    return this.console.summary(access.permissions);
  }

  // --- Partners ---------------------------------------------------------------------

  @Get('compliance/partners')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({ summary: 'Fleet-partner organisations with compliance status' })
  @ApiOkResponse({ type: PartnerListPage })
  listPartners(@Query() query: ComplianceListQuery): Promise<PartnerListPage> {
    return this.console.listPartners(query);
  }

  @Get('compliance/partners/:organizationId')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({
    summary: 'Partner detail: profile, documents, vehicles with eligibility, history',
  })
  @ApiOkResponse({ type: PartnerDetailResponse })
  partnerDetail(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('organizationId', new ParseUUIDPipe()) organizationId: string,
  ): Promise<PartnerDetailResponse> {
    return this.console.partnerDetail(organizationId, viewerOf(principal, access));
  }

  @Post('compliance/partners/:organizationId/review-start')
  @RequirePlatformPermission('platform.compliance.review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark "review started" on a pending partner (a marker, not a status)' })
  @ApiOkResponse({ type: ReviewStartedResponse })
  reviewStart(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId', new ParseUUIDPipe()) organizationId: string,
  ): Promise<ReviewStartedResponse> {
    return this.compliance.startReview(organizationId, principal.userId);
  }

  // --- Vehicles ---------------------------------------------------------------------

  @Get('compliance/vehicles')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({ summary: 'Vehicles across partners with eligibility and document progress' })
  @ApiOkResponse({ type: VehicleListPage })
  listVehicles(@Query() query: VehicleListQuery): Promise<VehicleListPage> {
    return this.console.listVehicles(query);
  }

  @Get('compliance/vehicles/:vehicleId')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({ summary: 'Vehicle detail: documents, equipment, crew, eligibility' })
  @ApiOkResponse({ type: VehicleDetailResponse })
  vehicleDetail(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('vehicleId', new ParseUUIDPipe()) vehicleId: string,
  ): Promise<VehicleDetailResponse> {
    return this.console.vehicleDetail(vehicleId, viewerOf(principal, access));
  }

  @Get('compliance/vehicles/:vehicleId/eligibility')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({
    summary: 'Eligibility API: status and reason codes. Never says whether a vehicle is available.',
  })
  @ApiOkResponse({ type: EligibilityResponse })
  eligibility(
    @Param('vehicleId', new ParseUUIDPipe()) vehicleId: string,
  ): Promise<EligibilityResponse> {
    return this.console.eligibilityOfAnyVehicle(vehicleId);
  }

  // --- Crew -------------------------------------------------------------------------

  @Get('compliance/crew')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({ summary: 'Drivers and EMTs across partners with credential status' })
  @ApiOkResponse({ type: CrewListPage })
  listCrew(@Query() query: ComplianceListQuery): Promise<CrewListPage> {
    return this.console.listCrew(query);
  }

  @Get('compliance/crew/:membershipId')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({ summary: 'Crew member detail with credentials (sensitive numbers masked)' })
  @ApiOkResponse({ type: CrewDetailResponse })
  crewDetail(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
  ): Promise<CrewDetailResponse> {
    return this.console.crewDetail(membershipId, viewerOf(principal, access));
  }

  // --- Policy versions ----------------------------------------------------------------

  @Get('compliance/policy/versions')
  @RequirePlatformPermission('platform.compliance.configure')
  @ApiOperation({ summary: 'Published policy versions and whether there are unpublished changes' })
  @ApiOkResponse({ type: PolicyVersionsResponse })
  policyVersions(): Promise<PolicyVersionsResponse> {
    return this.console.policyVersions();
  }

  @Post('compliance/policy/versions')
  @RequirePlatformPermission('platform.compliance.configure')
  @ApiOperation({
    summary: 'Publish the current requirements as the next version (reason required)',
  })
  @ApiCreatedResponse({ type: PublishedPolicyResponse })
  publishPolicy(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: PublishPolicyDto,
  ): Promise<PublishedPolicyResponse> {
    return this.console.publishPolicy(body.reason, principal.userId);
  }
}
