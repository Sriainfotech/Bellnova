import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentPrincipal,
  RequireOrganizationPermission,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import {
  AddDepartmentDto,
  DepartmentResponse,
  HospitalListQuery,
  HospitalPageResponse,
  HospitalResponse,
  OrganizationStatusDto,
} from './dto/hospitals.dto';
import { OrganizationResponse } from './dto/organizations.dto';
import { HospitalsService } from './hospitals.service';

/** Hospitals in the Admin Console (A-03, A-03.2). Business rules live in `organization-rules.ts`. */
@ApiTags('Hospitals')
@ApiBearerAuth()
@Controller()
export class HospitalsController {
  constructor(private readonly hospitals: HospitalsService) {}

  @Get('admin/hospitals')
  @RequirePlatformPermission('platform.organizations.read')
  @ApiOperation({ summary: 'Hospitals with departments, portal admins and status (E3.05)' })
  @ApiOkResponse({ type: HospitalPageResponse })
  list(@Query() query: HospitalListQuery): Promise<HospitalPageResponse> {
    return this.hospitals.list(query);
  }

  @Get('admin/hospitals/:organizationId')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @RequirePlatformPermission('platform.organizations.read')
  @ApiOperation({ summary: 'One hospital with departments, portal admins and status (A-03.2)' })
  @ApiOkResponse({ type: HospitalResponse })
  get(
    @Param('organizationId', new ParseUUIDPipe()) organizationId: string,
  ): Promise<HospitalResponse> {
    return this.hospitals.get(organizationId);
  }

  @Post('organizations/:organizationId/status')
  @HttpCode(200)
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @RequirePlatformPermission('platform.organizations.manage')
  @ApiOperation({
    summary:
      'Activate or suspend an organisation; reason required. A hospital needs an active hospital admin to be activated (E3.08)',
  })
  @ApiOkResponse({ type: OrganizationResponse })
  async changeStatus(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId', new ParseUUIDPipe()) organizationId: string,
    @Body() body: OrganizationStatusDto,
  ): Promise<OrganizationResponse> {
    const org = await this.hospitals.changeStatus(
      organizationId,
      body.status,
      body.reason,
      principal.userId,
    );
    return {
      id: org.id,
      name: org.name,
      type: org.type,
      status: org.status,
      createdAt: org.createdAt.toISOString(),
    };
  }

  @Get('organizations/:organizationId/departments')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @RequireOrganizationPermission('organizations.read', {
    platformPermission: 'platform.organizations.read',
  })
  @ApiOperation({ summary: 'Departments of a hospital (E3.09)' })
  @ApiOkResponse({ type: [DepartmentResponse] })
  listDepartments(
    @Param('organizationId', new ParseUUIDPipe()) organizationId: string,
  ): Promise<DepartmentResponse[]> {
    return this.hospitals.listDepartments(organizationId);
  }

  @Post('organizations/:organizationId/departments')
  @ApiParam({ name: 'organizationId', format: 'uuid' })
  @RequirePlatformPermission('platform.organizations.manage')
  @ApiOperation({ summary: 'Add a department to a hospital (E3.10)' })
  @ApiCreatedResponse({ type: DepartmentResponse })
  addDepartment(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId', new ParseUUIDPipe()) organizationId: string,
    @Body() body: AddDepartmentDto,
  ): Promise<DepartmentResponse> {
    return this.hospitals.addDepartment(organizationId, body.name, principal.userId);
  }
}
