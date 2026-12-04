import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentAccess,
  RequireOrganizationPermission,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AccessContext } from '../access-control/access.types';
import type { AuditLog } from './audit-log.entity';
import { AuditService } from './audit.service';
import {
  AuditIntegrityResponse,
  AuditLogPageResponse,
  AuditLogResponse,
  AuditSearchPageResponse,
  ListAuditLogsQuery,
  SearchAuditLogsQuery,
} from './dto/audit.dto';

const toAuditResponse = (row: AuditLog): AuditLogResponse => ({
  sequence: row.sequence,
  id: row.id,
  occurredAt: row.occurredAt.toISOString(),
  actorUserId: row.actorUserId,
  action: row.action,
  entityType: row.entityType,
  entityId: row.entityId,
  organizationId: row.organizationId,
  reason: row.reason,
  correlationId: row.correlationId,
  platformOverride: row.platformOverride,
  metadata: row.metadata,
});

@ApiTags('Audit')
@ApiBearerAuth()
@Controller('organizations/:organizationId/audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequireOrganizationPermission('audit.read', { platformPermission: 'platform.audit.read' })
  @ApiOperation({ summary: 'List audit records of an organisation (newest first)' })
  @ApiOkResponse({ type: AuditLogPageResponse })
  async list(
    @CurrentAccess() access: AccessContext,
    @Query() query: ListAuditLogsQuery,
  ): Promise<AuditLogPageResponse> {
    const rows = await this.audit.listForOrganization(
      access.organizationId as string,
      query.limit,
      query.beforeSequence,
    );
    return {
      items: rows.map(toAuditResponse),
      nextBeforeSequence: rows.length === query.limit ? rows[rows.length - 1].sequence : null,
    };
  }
}

@ApiTags('Audit')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditIntegrityController {
  constructor(private readonly audit: AuditService) {}

  @Get('integrity')
  @RequirePlatformPermission('platform.audit.read')
  @ApiOperation({ summary: 'Verify the audit hash chain (detects modified or removed records)' })
  @ApiOkResponse({ type: AuditIntegrityResponse })
  verify(): Promise<AuditIntegrityResponse> {
    return this.audit.verifyChain();
  }
}

/** Platform-wide audit search for the Admin Console (A-10, E3.16). */
@ApiTags('Audit')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditSearchController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePlatformPermission('platform.audit.read')
  @ApiOperation({
    summary:
      'Search the audit log across all organisations: actor, action, entity, organisation, dates, text (newest first)',
  })
  @ApiOkResponse({ type: AuditSearchPageResponse })
  async search(@Query() query: SearchAuditLogsQuery): Promise<AuditSearchPageResponse> {
    const rows = await this.audit.search(query);
    return {
      items: rows.map((r) => ({
        ...toAuditResponse(r.log),
        actorName: r.actorName,
        actorRoles: r.actorRoles,
        organizationName: r.organizationName,
      })),
      nextBeforeSequence: rows.length === query.limit ? rows[rows.length - 1].log.sequence : null,
    };
  }
}
