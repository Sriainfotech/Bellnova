import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  Authenticated,
  CurrentAccess,
  CurrentPrincipal,
  RequireOrganizationPermission,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AccessContext, AuthPrincipal } from '../access-control/access.types';
import { DriverService } from '../dispatch/driver.service';
import {
  IncidentListItemResponse,
  CommandReportIncidentDto,
  IncidentListQuery,
  IncidentStatusDto,
  NoteDto,
  ReportIncidentDto,
  SeverityDto,
} from './dto/incidents.dto';
import { IncidentsService } from './incidents.service';

const UPLOAD_HARD_LIMIT = 50 * 1024 * 1024;
const file = () => FileInterceptor('file', { limits: { fileSize: UPLOAD_HARD_LIMIT, files: 1 } });
const fileBody = ApiBody({
  schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
});

const summary = (i: {
  id: string;
  reference: string;
  severity: string;
  status: string;
  categoryCode: string;
  escalationLevel: number;
  createdAt: Date;
}) => ({
  id: i.id,
  reference: i.reference,
  category: i.categoryCode,
  severity: i.severity,
  status: i.status,
  escalationLevel: i.escalationLevel,
  createdAt: i.createdAt.toISOString(),
});

/** Incident categories, for the reporting screens of every app. */
@ApiTags('Incidents')
@ApiBearerAuth()
@Controller('incident-categories')
export class IncidentCategoriesController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @Authenticated()
  @ApiOperation({ summary: 'Incident categories with their default severity' })
  async list() {
    return (await this.incidents.categories()).map((c) => ({
      code: c.code,
      name: c.name,
      description: c.description,
      defaultSeverity: c.defaultSeverity,
    }));
  }
}

/** Partner App: one-step incident reporting by the crew. */
@ApiTags('Incidents (crew)')
@ApiBearerAuth()
@Controller('organizations/:organizationId/driver/incidents')
export class CrewIncidentsController {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly driver: DriverService,
  ) {}

  @Post()
  @RequireOrganizationPermission('driver.operate')
  @ApiOperation({ summary: 'Report an incident (vehicle from my shift; booking must be my own)' })
  async report(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: ReportIncidentDto,
  ) {
    const organizationId = access.organizationId as string;
    const membershipId = await this.driver.membershipOf(organizationId, principal.userId);
    return summary(
      await this.incidents.reportByCrew(organizationId, membershipId, principal.userId, body),
    );
  }

  @Post(':incidentId/attachments')
  @RequireOrganizationPermission('driver.operate')
  @UseInterceptors(file())
  @ApiConsumes('multipart/form-data')
  @fileBody
  @ApiOperation({ summary: 'Attach a photo or PDF to my incident' })
  async attach(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('incidentId', new ParseUUIDPipe()) incidentId: string,
    @UploadedFile() upload: Express.Multer.File | undefined,
  ) {
    const saved = await this.incidents.addAttachment(incidentId, upload?.buffer, principal.userId, {
      onlyReporter: true,
    });
    return { id: saved.id, contentType: saved.contentType, sizeBytes: saved.sizeBytes };
  }
}

/** Fleet Portal: incidents involving the partner's own vehicles. */
@ApiTags('Incidents (fleet)')
@ApiBearerAuth()
@Controller('organizations/:organizationId/incidents')
export class FleetIncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @RequireOrganizationPermission('fleet.read', { platformPermission: 'platform.incidents.read' })
  @ApiOperation({ summary: "Incidents of this partner's vehicles and crew" })
  list(@CurrentAccess() access: AccessContext, @Query() query: IncidentListQuery) {
    return this.incidents.forOrganization(access.organizationId as string, query.limit);
  }
}

/** Command Centre incident handling. */
@ApiTags('Incidents (command centre)')
@ApiBearerAuth()
@Controller('incidents')
export class CommandIncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @RequirePlatformPermission('platform.incidents.read')
  @ApiOperation({ summary: 'Incidents, open and most severe first' })
  @ApiOkResponse({ type: [IncidentListItemResponse] })
  list(@Query() query: IncidentListQuery) {
    return this.incidents.list({ status: query.status, severity: query.severity }, query.limit);
  }

  @Post()
  @RequirePlatformPermission('platform.incidents.manage')
  @ApiOperation({ summary: 'Report an incident on behalf of a crew or for a booking or vehicle' })
  async report(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: CommandReportIncidentDto,
  ) {
    return summary(await this.incidents.reportByCommand(principal.userId, body));
  }

  @Post('escalation/run')
  @RequirePlatformPermission('platform.incidents.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Escalate overdue unacknowledged incidents now (also runs on a timer)' })
  runEscalation() {
    return this.incidents.escalateOverdue();
  }

  @Get(':id')
  @RequirePlatformPermission('platform.incidents.read')
  @ApiOperation({ summary: 'Incident with timeline, attachments and linked trip evidence' })
  detail(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.incidents.detail(id);
  }

  @Post(':id/acknowledge')
  @RequirePlatformPermission('platform.incidents.manage')
  @HttpCode(HttpStatus.OK)
  async acknowledge(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return summary(await this.incidents.acknowledge(id, principal.userId));
  }

  @Post(':id/notes')
  @RequirePlatformPermission('platform.incidents.manage')
  @HttpCode(HttpStatus.OK)
  async note(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: NoteDto,
  ) {
    return summary(await this.incidents.addNote(id, principal.userId, body.note));
  }

  @Post(':id/severity')
  @RequirePlatformPermission('platform.incidents.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Change severity (reason required; raising to HIGH/CRITICAL alerts supervisors)',
  })
  async severity(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: SeverityDto,
  ) {
    return summary(
      await this.incidents.changeSeverity(id, body.severity, body.reason, principal.userId),
    );
  }

  @Post(':id/status')
  @RequirePlatformPermission('platform.incidents.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move to INVESTIGATING, or RESOLVED with a resolution note' })
  async status(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: IncidentStatusDto,
  ) {
    return summary(await this.incidents.changeStatus(id, body.status, body.note, principal.userId));
  }

  @Post(':id/close')
  @RequirePlatformPermission('platform.incidents.close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close a resolved incident (supervisors)' })
  async close(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return summary(await this.incidents.close(id, principal.userId));
  }

  @Post(':id/attachments')
  @RequirePlatformPermission('platform.incidents.manage')
  @UseInterceptors(file())
  @ApiConsumes('multipart/form-data')
  @fileBody
  async attach(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() upload: Express.Multer.File | undefined,
  ) {
    const saved = await this.incidents.addAttachment(id, upload?.buffer, principal.userId, {
      onlyReporter: false,
    });
    return { id: saved.id, contentType: saved.contentType, sizeBytes: saved.sizeBytes };
  }

  @Get(':id/attachments/:fileId')
  @RequirePlatformPermission('platform.incidents.read')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Download an attachment (audited)' })
  async download(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ): Promise<StreamableFile> {
    const { file: meta, stream } = await this.incidents.openAttachment(
      id,
      fileId,
      principal.userId,
    );
    const extension = meta.storageKey.split('.').pop();
    return new StreamableFile(stream, {
      type: meta.contentType,
      length: meta.sizeBytes,
      disposition: `attachment; filename="incident-${meta.id}.${extension}"`,
    });
  }
}

/** Escalation board (DRD §6.1). */
@ApiTags('Escalations')
@ApiBearerAuth()
@Controller('escalations')
export class EscalationBoardController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @RequirePlatformPermission('platform.incidents.read')
  @ApiOperation({
    summary:
      'Prioritised board: incidents, unfulfilled bookings, late arrivals, complaints, low ratings',
  })
  board() {
    return this.incidents.board();
  }
}
