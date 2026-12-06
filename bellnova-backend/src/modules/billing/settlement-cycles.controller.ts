import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentPrincipal, RequirePlatformPermission } from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import { OptionalReasonDto } from './dto/finance-console.dto';
import {
  CalculateCycleResponse,
  CycleListQuery,
  OpenCycleDto,
  SettlementCycleDetail,
  SettlementCyclePage,
} from './dto/settlement.dto';
import { SettlementCyclesService } from './settlement-cycles.service';

const idempotencyHeader = ApiHeader({
  name: 'Idempotency-Key',
  required: true,
  description:
    'Unique per attempt (8 to 128 characters). A retry with the same key returns the first result and never repeats the action.',
});

/**
 * Settlement cycles (F-07, D-21): open, calculate, approve, pay. A cycle groups the per-partner batches of
 * one period. Approve and pay are money-moving and need an Idempotency-Key.
 */
@ApiTags('Finance')
@ApiBearerAuth()
@Controller('finance/settlement-cycles')
export class SettlementCyclesController {
  constructor(private readonly cycles: SettlementCyclesService) {}

  @Get()
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'Settlement cycles with status and totals, newest first (E5.01)' })
  @ApiOkResponse({ type: SettlementCyclePage })
  list(@Query() query: CycleListQuery): Promise<SettlementCyclePage> {
    return this.cycles.list(query.page, query.pageSize, query.status);
  }

  @Get(':id')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary: 'One cycle with its partner batches, holds and adjustments (E5.20, added in Phase 5)',
  })
  @ApiOkResponse({ type: SettlementCycleDetail })
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<SettlementCycleDetail> {
    return this.cycles.get(id);
  }

  @Post()
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({
    summary:
      'Open a settlement cycle for a period. Finance chooses the period and the payout date; nothing is defaulted (E5.02)',
  })
  @ApiCreatedResponse({ type: SettlementCycleDetail })
  open(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: OpenCycleDto,
  ): Promise<SettlementCycleDetail> {
    return this.cycles.open(body, principal.userId);
  }

  @Post(':id/calculate')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Create one DRAFT batch per partner with something due. Repeating it creates nothing twice. A suspended partner starts on hold (E5.03)',
  })
  @ApiOkResponse({ type: CalculateCycleResponse })
  calculate(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<CalculateCycleResponse> {
    return this.cycles.calculate(id, principal.userId);
  }

  @Post(':id/approve')
  @RequirePlatformPermission('platform.finance.approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Approve every batch that is not on hold. Idempotency-Key required. The person who calculated the cycle cannot approve it when maker-checker is on (E5.07)',
  })
  @ApiOkResponse({ type: SettlementCycleDetail })
  @idempotencyHeader
  async approve(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: OptionalReasonDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SettlementCycleDetail> {
    if (!key) throw new BadRequestException('The Idempotency-Key header is required');
    const { value, replayed } = await this.cycles.approve(
      id,
      principal.userId,
      key,
      body.reason ?? null,
    );
    if (replayed) res.setHeader('Idempotent-Replay', 'true');
    return value;
  }

  @Post(':id/paid')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Send the payout file through the bank adapter (a mock until a bank is configured) and record its reference. Idempotency-Key required. 502 when the bank refuses (E5.09)',
  })
  @ApiOkResponse({ type: SettlementCycleDetail })
  @idempotencyHeader
  async paid(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: OptionalReasonDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SettlementCycleDetail> {
    if (!key) throw new BadRequestException('The Idempotency-Key header is required');
    const { value, replayed } = await this.cycles.pay(
      id,
      principal.userId,
      key,
      body.reason ?? null,
    );
    if (replayed) res.setHeader('Idempotent-Replay', 'true');
    return value;
  }
}
