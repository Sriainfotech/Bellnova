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
import { CurrentPrincipal, RequirePlatformPermission } from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import { PageQuery } from '../iam/iam.dto';
import {
  ExceptionListQuery,
  ImportGatewayFileDto,
  ImportResultResponse,
  ReconExceptionPage,
  ReconImportPage,
  ResolveExceptionDto,
  ResolveResultResponse,
} from './dto/reconciliation.dto';
import { ReconciliationService } from './reconciliation.service';

/**
 * Gateway reconciliation (F-08, D-22): import the gateway's settlement file, see the exceptions, resolve each
 * with an action and a reason. `GET /finance/reconciliation` (invoices vs payments vs ledger) stays in
 * `FinanceController`.
 */
@ApiTags('Finance')
@ApiBearerAuth()
@Controller('finance/reconciliation')
export class ReconciliationController {
  constructor(private readonly reconciliation: ReconciliationService) {}

  @Post('imports')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({
    summary:
      'Import a gateway settlement file (CSV text, header provider_reference,amount_paise,settled_on) and match its rows to captured payments. The same file twice is 409 (E5.14)',
  })
  @ApiCreatedResponse({ type: ImportResultResponse })
  importFile(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: ImportGatewayFileDto,
  ): Promise<ImportResultResponse> {
    return this.reconciliation.importFile(body.fileName, body.content, principal.userId);
  }

  @Get('imports')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'Imported gateway files, newest first (E5.19, added in Phase 5)' })
  @ApiOkResponse({ type: ReconImportPage })
  imports(@Query() query: PageQuery): Promise<ReconImportPage> {
    return this.reconciliation.imports(query.page, query.pageSize);
  }

  @Get('exceptions')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'Open and resolved reconciliation exceptions, open first (E5.15)' })
  @ApiOkResponse({ type: ReconExceptionPage })
  exceptions(@Query() query: ExceptionListQuery): Promise<ReconExceptionPage> {
    return this.reconciliation.exceptions(query.status, query.page, query.pageSize);
  }

  @Post('exceptions/:id/resolve')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Resolve an exception with an action and a reason. Any money effect is a new ledger adjustment, never an edit (E5.16)',
  })
  @ApiOkResponse({ type: ResolveResultResponse })
  resolve(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ResolveExceptionDto,
  ): Promise<ResolveResultResponse> {
    return this.reconciliation.resolve(id, body, principal.userId);
  }
}
