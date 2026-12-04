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
  Authenticated,
  CurrentPrincipal,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import {
  ChangeRequestListQuery,
  ChangeRequestPageResponse,
  ChangeRequestResponse,
  DecideChangeDto,
  ProposeChangeDto,
  ServiceZoneResponse,
  SettingResponse,
} from './dto/platform-config.dto';
import { PlatformConfigService } from './platform-config.service';

/** Admin Console configuration (A-09): zones, settings and the change requests that alter them. */
@ApiTags('Platform configuration')
@ApiBearerAuth()
@Controller('config')
export class PlatformConfigController {
  constructor(private readonly config: PlatformConfigService) {}

  @Get('service-zones')
  @RequirePlatformPermission('platform.config.read')
  @ApiOperation({
    summary: 'Service zones as named configuration; no geometry and no dispatch effect (E3.11)',
  })
  @ApiOkResponse({ type: [ServiceZoneResponse] })
  zones(): Promise<ServiceZoneResponse[]> {
    return this.config.listZones();
  }

  @Get('settings')
  @RequirePlatformPermission('platform.config.read')
  @ApiOperation({
    summary: 'Platform settings with value, placeholder flag and open question (E3.12)',
  })
  @ApiOkResponse({ type: [SettingResponse] })
  settings(): Promise<SettingResponse[]> {
    return this.config.listSettings();
  }

  @Get('change-requests')
  @RequirePlatformPermission('platform.config.read')
  @ApiOperation({ summary: 'Configuration change requests, pending first (E3.13)' })
  @ApiOkResponse({ type: ChangeRequestPageResponse })
  requests(@Query() query: ChangeRequestListQuery): Promise<ChangeRequestPageResponse> {
    return this.config.listRequests(query);
  }

  @Post('change-requests')
  // The permission depends on what is being changed (config or finance), so the service checks it (P4-D4).
  @Authenticated()
  @ApiOperation({
    summary:
      'Propose a configuration change; reason and sign-off reference required. Needs platform.config.propose, or platform.finance.manage for a finance setting (E3.14)',
  })
  @ApiCreatedResponse({ type: ChangeRequestResponse })
  propose(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: ProposeChangeDto,
  ): Promise<ChangeRequestResponse> {
    return this.config.propose(body, principal.userId);
  }

  @Post('change-requests/:id/decision')
  @HttpCode(200)
  @ApiParam({ name: 'id', format: 'uuid' })
  @Authenticated()
  @ApiOperation({
    summary:
      'Approve (applies the change atomically) or reject, with a reason. With maker-checker on, not the proposer. Needs platform.config.approve, or platform.finance.approve for a finance setting (E3.15)',
  })
  @ApiOkResponse({ type: ChangeRequestResponse })
  decide(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: DecideChangeDto,
  ): Promise<ChangeRequestResponse> {
    return this.config.decide(id, body.decision, body.reason, principal.userId);
  }
}
