import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentPrincipal, RequirePlatformPermission } from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import { ReportInfoResponse, ReportQuery, ReportResponse } from './dto/reports.dto';
import { FinanceReportsService } from './finance-reports.service';

/** Finance reports (F-09): four standard reports as JSON or CSV. Every generation is audited. */
@ApiTags('Finance')
@ApiBearerAuth()
@Controller('finance/reports')
export class FinanceReportsController {
  constructor(private readonly reports: FinanceReportsService) {}

  @Get()
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'The finance reports that can be generated (E5.17)' })
  @ApiOkResponse({ type: [ReportInfoResponse] })
  list(): ReportInfoResponse[] {
    return this.reports.list();
  }

  @Get(':key')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary:
      'Generate a report for a period as JSON (default) or as a CSV file (format=csv). Each generation is audited (E5.18)',
  })
  @ApiOkResponse({ type: ReportResponse })
  @ApiProduces('application/json', 'text/csv')
  async generate(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('key') key: string,
    @Query() query: ReportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReportResponse | string> {
    const format = query.format === 'csv' ? 'csv' : 'json';
    const { report, csv } = await this.reports.generate(
      key,
      query.from,
      query.to,
      format,
      principal.userId,
    );
    if (csv !== null) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="finance-' + key + '-' + query.from + '-' + query.to + '.csv"',
      );
      return csv;
    }
    return report;
  }
}
