import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  Authenticated,
  CurrentPrincipal,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import { CatalogueService } from './catalogue.service';
import { CatalogueResponse, ReviewQueueResponse } from './dto/compliance-console.dto';
import {
  ExpiringDocumentResponse,
  JobRunResponse,
  RenewalResponse,
  SweepResponse,
} from './dto/expiry.dto';
import {
  CreateEquipmentItemDto,
  ExpiringQuery,
  RequiredEquipmentDto,
  UpdateDocumentTypeDto,
  UpdateEquipmentItemDto,
} from './dto/fleet.dto';
import { ExpiryService } from './expiry.service';
import { equipmentItemView, serviceCategoryView } from './fleet.mappers';

/** Platform-wide compliance catalogue and oversight. */
@ApiTags('Compliance')
@ApiBearerAuth()
@Controller('compliance')
export class ComplianceAdminController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly expiry: ExpiryService,
  ) {}

  @Get('catalogue')
  @Authenticated()
  @ApiOperation({
    summary: 'Service categories, document types (with requirements) and equipment items',
  })
  @ApiOkResponse({ type: CatalogueResponse })
  async getCatalogue(): Promise<CatalogueResponse> {
    const { serviceCategories, documentTypes, equipmentItems } = await this.catalogue.get();
    return {
      serviceCategories: serviceCategories.map(serviceCategoryView),
      documentTypes: documentTypes.map((t) => ({
        code: t.code,
        name: t.name,
        subjectType: t.subjectType,
        isRequired: t.isRequired,
        requiresExpiry: t.requiresExpiry,
        isSensitive: t.isSensitive,
        description: t.description,
      })),
      equipmentItems: equipmentItems.map(equipmentItemView),
    };
  }

  @Patch('document-types/:code')
  @RequirePlatformPermission('platform.compliance.configure')
  @ApiOperation({
    summary: 'Change whether a document type is required / must have an expiry date',
  })
  async updateDocumentType(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('code') code: string,
    @Body() body: UpdateDocumentTypeDto,
  ) {
    const t = await this.catalogue.updateDocumentType(code, body, principal.userId);
    return { code: t.code, isRequired: t.isRequired, requiresExpiry: t.requiresExpiry };
  }

  @Post('equipment-items')
  @RequirePlatformPermission('platform.compliance.configure')
  @ApiOperation({ summary: 'Add an equipment checklist item' })
  async createEquipmentItem(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: CreateEquipmentItemDto,
  ) {
    return equipmentItemView(
      await this.catalogue.createEquipmentItem(body.name, body.description, principal.userId),
    );
  }

  @Patch('equipment-items/:id')
  @RequirePlatformPermission('platform.compliance.configure')
  @ApiOperation({ summary: 'Rename, describe or deactivate an equipment item' })
  async updateEquipmentItem(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateEquipmentItemDto,
  ) {
    return equipmentItemView(await this.catalogue.updateEquipmentItem(id, body, principal.userId));
  }

  @Put('service-categories/:code/required-equipment')
  @RequirePlatformPermission('platform.compliance.configure')
  @ApiOperation({ summary: 'Set the equipment required for a service category' })
  async setRequiredEquipment(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('code') code: string,
    @Body() body: RequiredEquipmentDto,
  ) {
    return serviceCategoryView(
      await this.catalogue.setRequiredEquipment(code, body.equipmentItemIds, principal.userId),
    );
  }

  @Get('review-queue')
  @RequirePlatformPermission('platform.compliance.review')
  @ApiOperation({ summary: 'Resources and documents awaiting review, across all fleet partners' })
  @ApiOkResponse({ type: ReviewQueueResponse })
  reviewQueue(): Promise<ReviewQueueResponse> {
    return this.expiry.reviewQueue();
  }

  @Get('expiring')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({
    summary:
      'Verified documents expiring within N days, and with includeExpired the ones already expired (E3.01)',
  })
  @ApiOkResponse({ type: [ExpiringDocumentResponse] })
  expiring(@Query() query: ExpiringQuery): Promise<ExpiringDocumentResponse[]> {
    return this.expiry.expiringDocuments(query.withinDays, {
      includeExpired: query.includeExpired,
    });
  }

  @Get('expiry-sweep/runs')
  @RequirePlatformPermission('platform.fleet.read')
  @ApiOperation({ summary: 'The latest runs of the expiry sweep, scheduled and manual (E3.03)' })
  @ApiOkResponse({ type: [JobRunResponse] })
  sweepRuns(): Promise<JobRunResponse[]> {
    return this.expiry.sweepRuns(10);
  }

  @Post('expiry-sweep')
  @RequirePlatformPermission('platform.compliance.review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run the expiry sweep now (it also runs on a schedule) (E3.02)' })
  @ApiOkResponse({ type: SweepResponse })
  sweep(@CurrentPrincipal() principal: AuthPrincipal): Promise<SweepResponse> {
    return this.expiry.sweep(principal.userId);
  }

  @Get('renewals')
  @RequirePlatformPermission('platform.compliance.review')
  @ApiOperation({
    summary:
      'Renewals submitted while the current document is still valid, awaiting review (E3.04)',
  })
  @ApiOkResponse({ type: [RenewalResponse] })
  renewals(): Promise<RenewalResponse[]> {
    return this.expiry.renewals();
  }
}
