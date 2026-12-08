import { Body, Controller, Get, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentPrincipal, RequirePlatformPermission } from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import { VIEW_KEYS, type AnalyticsViewKey } from './analytics-rules';
import { AnalyticsService } from './analytics.service';
import {
  AnalyticsAccessResponse,
  AnalyticsChannelsResponse,
  AnalyticsFinanceResponse,
  AnalyticsOperationsResponse,
  AnalyticsOverviewResponse,
  AnalyticsPartnersResponse,
  AnalyticsQualityResponse,
  AnalyticsQuery,
  AnalyticsSupplyResponse,
  SaveViewRequest,
  SavedViewResponse,
} from './dto/analytics.dto';
import { SavedViewsService } from './saved-views.service';

/**
 * Analytics (N-01 to N-08). Every route needs `platform.analytics.read` (D-03); which of the views a person may open is
 * decided in the service (P6-D1). Figures are read-only and carry no personal data.
 */
@ApiTags('Analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly savedViews: SavedViewsService,
  ) {}

  @Get('access')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({ summary: 'Which analytics views the caller may open (E6.12)' })
  @ApiOkResponse({ type: AnalyticsAccessResponse })
  async access(@CurrentPrincipal() p: AuthPrincipal): Promise<AnalyticsAccessResponse> {
    return this.analytics.accessFor(await this.analytics.caller(p.userId));
  }

  @Get('overview')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({
    summary:
      'Overview: bookings, completion, time to accept, partners, eligible vehicles (E6.01, N-01)',
  })
  @ApiOkResponse({ type: AnalyticsOverviewResponse })
  @ApiBadRequestResponse({ description: 'Unknown range or zone' })
  @ApiForbiddenResponse({ description: 'The caller may not open this view' })
  async overview(@CurrentPrincipal() p: AuthPrincipal, @Query() q: AnalyticsQuery) {
    return this.analytics.overview(await this.analytics.caller(p.userId), q);
  }

  @Get('operations')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({
    summary:
      'Operations: time to accept, offer outcomes, reassignments, escalations, cancellations (E6.02, N-02)',
  })
  @ApiOkResponse({ type: AnalyticsOperationsResponse })
  @ApiBadRequestResponse({ description: 'Unknown range or zone' })
  @ApiForbiddenResponse({ description: 'The caller may not open this view' })
  async operations(@CurrentPrincipal() p: AuthPrincipal, @Query() q: AnalyticsQuery) {
    return this.analytics.operations(await this.analytics.caller(p.userId), q);
  }

  @Get('supply')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({
    summary:
      'Supply and fleet: live eligibility, utilisation, compliance health per partner (E6.03, N-03)',
  })
  @ApiOkResponse({ type: AnalyticsSupplyResponse })
  @ApiBadRequestResponse({ description: 'Unknown range or zone' })
  @ApiForbiddenResponse({ description: 'The caller may not open this view' })
  async supply(@CurrentPrincipal() p: AuthPrincipal, @Query() q: AnalyticsQuery) {
    return this.analytics.supply(await this.analytics.caller(p.userId), q);
  }

  @Get('partners')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({
    summary:
      'Partner performance; the payable balance only for callers who may read finance (E6.04, N-04)',
  })
  @ApiOkResponse({ type: AnalyticsPartnersResponse })
  @ApiBadRequestResponse({ description: 'Unknown range or zone' })
  @ApiForbiddenResponse({ description: 'The caller may not open this view' })
  async partners(@CurrentPrincipal() p: AuthPrincipal, @Query() q: AnalyticsQuery) {
    return this.analytics.partners(await this.analytics.caller(p.userId), q);
  }

  @Get('channels')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({
    summary: 'Patient App vs Hospital Portal volume, and hospital transfers (E6.05, N-05)',
  })
  @ApiOkResponse({ type: AnalyticsChannelsResponse })
  @ApiBadRequestResponse({ description: 'Unknown range or zone' })
  @ApiForbiddenResponse({ description: 'The caller may not open this view' })
  async channels(@CurrentPrincipal() p: AuthPrincipal, @Query() q: AnalyticsQuery) {
    return this.analytics.channels(await this.analytics.caller(p.userId), q);
  }

  @Get('finance')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({
    summary:
      'Collections, platform fee and partner payable; payment methods and failure rates. Needs finance read too (E6.06, N-06)',
  })
  @ApiOkResponse({ type: AnalyticsFinanceResponse })
  @ApiBadRequestResponse({ description: 'Unknown range or zone' })
  @ApiForbiddenResponse({ description: 'The caller may not open this view' })
  async finance(@CurrentPrincipal() p: AuthPrincipal, @Query() q: AnalyticsQuery) {
    return this.analytics.finance(await this.analytics.caller(p.userId), q);
  }

  @Get('quality')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({ summary: 'Complaints and incidents by type and turnaround (E6.07, N-07)' })
  @ApiOkResponse({ type: AnalyticsQualityResponse })
  @ApiBadRequestResponse({ description: 'Unknown range or zone' })
  @ApiForbiddenResponse({ description: 'The caller may not open this view' })
  async quality(@CurrentPrincipal() p: AuthPrincipal, @Query() q: AnalyticsQuery) {
    return this.analytics.quality(await this.analytics.caller(p.userId), q);
  }

  @Get('saved-views')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({
    summary: "The caller's saved views and the shared ones they may open (E6.08, N-08)",
  })
  @ApiOkResponse({ type: [SavedViewResponse] })
  async listSavedViews(@CurrentPrincipal() p: AuthPrincipal): Promise<SavedViewResponse[]> {
    return this.savedViews.list(await this.analytics.caller(p.userId));
  }

  @Post('saved-views')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({ summary: 'Save a view: a screen with its range and zone (E6.09, N-08)' })
  @ApiCreatedResponse({ type: SavedViewResponse })
  @ApiBadRequestResponse({
    description: 'Not an analytics screen, bad range or zone, or too many views',
  })
  @ApiForbiddenResponse({ description: 'The caller may not open that screen' })
  async saveView(
    @CurrentPrincipal() p: AuthPrincipal,
    @Body() body: SaveViewRequest,
  ): Promise<SavedViewResponse> {
    return this.savedViews.save(await this.analytics.caller(p.userId), body);
  }

  @Get('export/:view')
  @RequirePlatformPermission('platform.analytics.read')
  @ApiOperation({
    summary:
      'CSV export of one view. Audited; finance columns only for callers who may read finance (E6.10)',
  })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'RFC 4180 CSV file', schema: { type: 'string' } })
  @ApiNotFoundResponse({ description: 'Unknown view' })
  @ApiForbiddenResponse({ description: 'The caller may not open this view' })
  async export(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('view') view: string,
    @Query() q: AnalyticsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    if (!(VIEW_KEYS as readonly string[]).includes(view))
      throw new NotFoundException('Unknown analytics view');
    const { filename, csv } = await this.analytics.exportCsv(
      await this.analytics.caller(p.userId),
      view as AnalyticsViewKey,
      q,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return csv;
  }
}
