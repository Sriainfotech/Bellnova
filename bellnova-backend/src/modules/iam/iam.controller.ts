import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  Authenticated,
  CurrentPrincipal,
  Public,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import { AcceptedResponse, RecoveryRequestDto } from '../auth/dto/auth.dto';
import {
  AccessRequestDecisionDto,
  AccessRequestPage,
  AccessRequestQuery,
  CreateAccessRequestDto,
  CreatedId,
  ReasonDto,
  ReplacePermissionsDto,
  RoleInfo,
  RolesMatrix,
  StaffPage,
  StaffQuery,
} from './iam.dto';
import { IamService } from './iam.service';

/** Staff access management for the Admin console (A-08, AU-03, AU-12). */
@ApiTags('Identity and access')
@Controller()
export class IamController {
  constructor(private readonly iam: IamService) {}

  @Get('iam/staff')
  @RequirePlatformPermission('platform.memberships.read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Platform staff with roles, two-step status and last activity (A-08)' })
  @ApiOkResponse({ type: StaffPage })
  listStaff(@Query() query: StaffQuery): Promise<StaffPage> {
    return this.iam.listStaff(query);
  }

  @Post('iam/staff/:userId/mfa-reset')
  @RequirePlatformPermission('platform.roles.manage')
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Reset a person's two-step verification (reason required); ends their sessions",
  })
  @ApiNoContentResponse()
  async resetTwoStep(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() body: ReasonDto,
  ): Promise<void> {
    await this.iam.resetTwoStep(userId, principal.userId, body.reason);
  }

  @Get('iam/roles')
  @RequirePlatformPermission('platform.memberships.read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Roles and their permission codes (the permission matrix)' })
  @ApiOkResponse({ type: RolesMatrix })
  roles(): Promise<RolesMatrix> {
    return this.iam.rolesMatrix();
  }

  @Put('iam/roles/:roleCode/permissions')
  @RequirePlatformPermission('platform.roles.manage')
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Replace one role's permissions (reason required; SUPER_ADMIN is fixed)",
  })
  @ApiOkResponse({ type: RoleInfo })
  replacePermissions(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('roleCode') roleCode: string,
    @Body() body: ReplacePermissionsDto,
  ): Promise<RoleInfo> {
    return this.iam.replaceRolePermissions(
      roleCode,
      body.permissionCodes,
      body.reason,
      principal.userId,
    );
  }

  @Post('iam/access-requests')
  @Authenticated()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Ask for access to a screen (from the 403 page, AU-12)' })
  @ApiCreatedResponse({ type: CreatedId })
  async createAccessRequest(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: CreateAccessRequestDto,
  ): Promise<CreatedId> {
    return {
      id: await this.iam.createAccessRequest(principal.userId, body.screenId, body.reason ?? null),
    };
  }

  @Get('iam/access-requests')
  @RequirePlatformPermission('platform.roles.manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Access and account-recovery requests' })
  @ApiOkResponse({ type: AccessRequestPage })
  listAccessRequests(@Query() query: AccessRequestQuery): Promise<AccessRequestPage> {
    return this.iam.listAccessRequests(query);
  }

  @Post('iam/access-requests/:id/decision')
  @RequirePlatformPermission('platform.roles.manage')
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Approve or reject a request (reason required). Approving recovery resets two-step',
  })
  @ApiNoContentResponse()
  async decide(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: AccessRequestDecisionDto,
  ): Promise<void> {
    await this.iam.decideAccessRequest(id, body, principal.userId);
  }

  @Post('auth/recovery-requests')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiTags('Authentication')
  @ApiOperation({ summary: '"Can\'t sign in": ask a Super Admin to reset two-step (AU-03)' })
  @ApiAcceptedResponse({ type: AcceptedResponse })
  async recovery(@Body() body: RecoveryRequestDto): Promise<AcceptedResponse> {
    await this.iam.createRecoveryRequest(body.phone, body.reason.trim());
    return {
      message: 'If this number belongs to a staff account, a Super Admin will review the request',
    };
  }
}
