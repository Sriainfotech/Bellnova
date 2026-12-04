import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireOrganizationPermission,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AccessContext, AuthPrincipal } from '../access-control/access.types';
import { maskPhone } from '../users/phone';
import {
  AddMemberDto,
  CreateOrganizationDto,
  MembershipResponse,
  OrganizationResponse,
  UpdateMembershipDto,
} from './dto/organizations.dto';
import { MembershipsService } from './memberships.service';
import type { Membership, Organization } from './organization.entity';
import { OrganizationsService } from './organizations.service';

const toOrganizationResponse = (o: Organization): OrganizationResponse => ({
  id: o.id,
  name: o.name,
  type: o.type,
  status: o.status,
  createdAt: o.createdAt.toISOString(),
});

const toMembershipResponse = (m: Membership): MembershipResponse => ({
  id: m.id,
  organizationId: m.organizationId,
  userId: m.userId,
  phone: maskPhone(m.user.phoneE164),
  displayName: m.user.displayName,
  status: m.status,
  roles: m.roles.map((r) => r.code).sort(),
  createdAt: m.createdAt.toISOString(),
});

@ApiTags('Organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(
    private readonly organizations: OrganizationsService,
    private readonly memberships: MembershipsService,
  ) {}

  @Post()
  @RequirePlatformPermission('platform.organizations.manage')
  @ApiOperation({ summary: 'Create a hospital or fleet-partner organisation (Super Admin)' })
  @ApiCreatedResponse({ type: OrganizationResponse })
  async create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: CreateOrganizationDto,
  ): Promise<OrganizationResponse> {
    return toOrganizationResponse(
      await this.organizations.create(
        body.name,
        body.type,
        principal.userId,
        body.reason.trim(),
        body.status,
      ),
    );
  }

  @Get(':organizationId')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @RequireOrganizationPermission('organizations.read', {
    platformPermission: 'platform.organizations.read',
  })
  @ApiOperation({ summary: 'Get an organisation I belong to' })
  @ApiOkResponse({ type: OrganizationResponse })
  async get(@CurrentAccess() access: AccessContext): Promise<OrganizationResponse> {
    return toOrganizationResponse(
      await this.organizations.getById(access.organizationId as string),
    );
  }

  @Get(':organizationId/memberships')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @RequireOrganizationPermission('memberships.read', {
    platformPermission: 'platform.memberships.read',
  })
  @ApiOperation({ summary: 'List members and their roles' })
  @ApiOkResponse({ type: [MembershipResponse] })
  async listMembers(@CurrentAccess() access: AccessContext): Promise<MembershipResponse[]> {
    const members = await this.memberships.listForOrganization(access.organizationId as string);
    return members.map(toMembershipResponse);
  }

  @Post(':organizationId/memberships')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @RequireOrganizationPermission('memberships.manage', {
    platformPermission: 'platform.memberships.manage',
  })
  @ApiOperation({
    summary: 'Add a person (by mobile number) with roles valid for this organisation',
  })
  @ApiCreatedResponse({ type: MembershipResponse })
  async addMember(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Body() body: AddMemberDto,
  ): Promise<MembershipResponse> {
    const membership = await this.memberships.addMember(
      access.organizationId as string,
      body.phone,
      body.roles,
      principal.userId,
      { viaPlatformOverride: access.viaPlatformOverride, reason: body.reason?.trim() || undefined },
    );
    return toMembershipResponse(membership);
  }

  @Patch(':organizationId/memberships/:membershipId')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @RequireOrganizationPermission('memberships.manage', {
    platformPermission: 'platform.memberships.manage',
  })
  @ApiOperation({ summary: 'Change roles or suspend/revoke a member (reason required)' })
  @ApiOkResponse({ type: MembershipResponse })
  async updateMember(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() body: UpdateMembershipDto,
  ): Promise<MembershipResponse> {
    const membership = await this.memberships.updateMember(
      access.organizationId as string,
      membershipId,
      body,
      principal.userId,
      { viaPlatformOverride: access.viaPlatformOverride },
    );
    return toMembershipResponse(membership);
  }
}
