import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiExcludeEndpoint,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import { DataSource } from 'typeorm';
import {
  Authenticated,
  CurrentAccess,
  CurrentPrincipal,
  Public,
  RequireOrganizationPermission,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AccessContext, AuthPrincipal } from '../access-control/access.types';
import { BookingsService } from '../dispatch/bookings.service';
import { DriverService } from '../dispatch/driver.service';
import { BillingService } from './billing.service';
import {
  AdjustmentDecisionDto,
  AgreementDto,
  CrewAdjustmentDto,
  CrewCashDto,
  EstimateDto,
  FinanceAdjustmentDto,
  ManualQuoteDto,
  PayoutDto,
  ReconciliationQuery,
  RecordPaymentDto,
  RefundDto,
  SettlementDto,
  TariffDto,
} from './dto/billing.dto';
import {
  FareLineResponse,
  FinanceBillResponse,
  OptionalReasonDto,
  RefundResponse,
  SignOffDto,
  TariffPlanResponse,
  TariffPreviewDto,
  TariffPreviewResponse,
} from './dto/finance-console.dto';
import { FinanceConsoleService, toTariffResponse } from './finance-console.service';
import {
  BatchAdjustmentDto,
  HoldBatchDto,
  SettlementBatchLine,
  SettlementStatementResponse,
} from './dto/settlement.dto';
import { ReconciliationSummaryResponse } from './dto/reconciliation.dto';
import { PaymentsService, TEST_SIGNATURE_HEADER } from './payments.service';
import { SettlementCyclesService } from './settlement-cycles.service';
import { SettlementsService } from './settlements.service';
import { TariffsService } from './tariffs.service';

const org = (access: AccessContext) => access.organizationId as string;

const settlementKeyHeader = ApiHeader({
  name: 'Idempotency-Key',
  required: true,
  description:
    'Unique per attempt (8 to 128 characters). A retry with the same key returns the first result and never repeats the action.',
});

/** Patient App: estimates and own bills. */
@ApiTags('Billing (patient)')
@ApiBearerAuth()
@Controller()
export class PatientBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly bookings: BookingsService,
  ) {}

  @Post('fares/estimate')
  @Authenticated()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Fare estimate before booking (or "quote required")' })
  estimate(@Body() body: EstimateDto) {
    return this.billing.estimate({ ...body, channel: 'PATIENT', hospitalOrganizationId: null });
  }

  @Get('bookings/:bookingId/bill')
  @Authenticated()
  @ApiOperation({
    summary: 'Estimate, final bill, adjustments, invoice and payments of my booking',
  })
  async bill(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    await this.bookings.getForPatient(principal.userId, bookingId);
    return this.billing.bill(bookingId);
  }

  @Post('bookings/:bookingId/adjustments/:adjustmentId/decision')
  @Authenticated()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject an additional charge proposed by the crew' })
  async decide(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Param('adjustmentId', new ParseUUIDPipe()) adjustmentId: string,
    @Body() body: AdjustmentDecisionDto,
  ) {
    await this.bookings.getForPatient(principal.userId, bookingId);
    return this.billing.requesterDecision(bookingId, adjustmentId, body.approve, principal.userId);
  }
}

/** Hospital Portal: contract-rate estimates, bills, approvals. */
@ApiTags('Billing (hospital)')
@ApiBearerAuth()
@Controller('organizations/:organizationId')
export class HospitalBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly bookings: BookingsService,
  ) {}

  @Post('fares/estimate')
  @RequireOrganizationPermission('bookings.create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Estimate using the hospital contract rate if one exists' })
  estimate(@CurrentAccess() access: AccessContext, @Body() body: EstimateDto) {
    return this.billing.estimate({
      ...body,
      channel: 'HOSPITAL',
      hospitalOrganizationId: org(access),
    });
  }

  @Get('bookings/:bookingId/bill')
  @RequireOrganizationPermission('bookings.read')
  @ApiOperation({ summary: 'Bill and invoice of a hospital booking' })
  async bill(
    @CurrentAccess() access: AccessContext,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    await this.bookings.getForHospital(org(access), bookingId);
    return this.billing.bill(bookingId);
  }

  @Post('bookings/:bookingId/adjustments/:adjustmentId/decision')
  @RequireOrganizationPermission('bookings.create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject an additional charge proposed by the crew' })
  async decide(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Param('adjustmentId', new ParseUUIDPipe()) adjustmentId: string,
    @Body() body: AdjustmentDecisionDto,
  ) {
    await this.bookings.getForHospital(org(access), bookingId);
    return this.billing.requesterDecision(bookingId, adjustmentId, body.approve, principal.userId);
  }
}

/** Partner App (crew) and Fleet Portal money endpoints. */
@ApiTags('Billing (partner)')
@ApiBearerAuth()
@Controller('organizations/:organizationId')
export class PartnerBillingController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly billing: BillingService,
    private readonly payments: PaymentsService,
    private readonly settlements: SettlementsService,
    private readonly driver: DriverService,
  ) {}

  @Post('driver/bookings/:bookingId/adjustments')
  @RequireOrganizationPermission('driver.operate')
  @ApiOperation({ summary: 'Crew: add toll/parking (at actuals) or propose an additional charge' })
  async adjust(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CrewAdjustmentDto,
  ) {
    const membershipId = await this.driver.membershipOf(org(access), principal.userId);
    const adjustment = await this.billing.crewAdjustment(
      bookingId,
      membershipId,
      principal.userId,
      body.kind,
      body.amountPaise,
      body.reason,
    );
    return {
      id: adjustment.id,
      kind: adjustment.kind,
      amountPaise: adjustment.amountPaise,
      status: adjustment.status,
    };
  }

  @Post('driver/bookings/:bookingId/cash')
  @RequireOrganizationPermission('driver.operate')
  @ApiOperation({ summary: 'Crew: record cash collected from the patient for my completed trip' })
  async cash(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentAccess() access: AccessContext,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CrewCashDto,
  ) {
    const membershipId = await this.driver.membershipOf(org(access), principal.userId);
    const [own] = await this.dataSource.query<unknown[]>(
      `SELECT 1 FROM bookings WHERE id = $1 AND assigned_driver_membership_id = $2 AND status = 'COMPLETED'`,
      [bookingId, membershipId],
    );
    if (!own) throw new NotFoundException('Completed trip not found');
    const payment = await this.payments.recordCash(
      bookingId,
      body.amountPaise,
      'CREW',
      principal.userId,
    );
    return { paymentId: payment.id, amountPaise: payment.amountPaise };
  }

  @Get('settlements/statement')
  @RequireOrganizationPermission('fleet.read', { platformPermission: 'platform.finance.read' })
  @ApiOperation({
    summary:
      'Fleet owner: partner ledger balance, unsettled trips, payout batches, cycles, holds and adjustments (read-only, E5.12)',
  })
  @ApiOkResponse({ type: SettlementStatementResponse })
  statement(@CurrentAccess() access: AccessContext) {
    return this.settlements.statement(org(access));
  }
}

/** Admin & Finance console. */
@ApiTags('Finance')
@ApiBearerAuth()
@Controller('finance')
export class FinanceController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tariffs: TariffsService,
    private readonly billing: BillingService,
    private readonly payments: PaymentsService,
    private readonly settlements: SettlementsService,
    private readonly console: FinanceConsoleService,
    private readonly cycles: SettlementCyclesService,
  ) {}

  // --- Tariffs and agreements -------------------------------------------------------

  @Get('tariffs')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary:
      'Tariff plans with version label, sign-off reference, effective date and the new states (E4.03)',
  })
  @ApiOkResponse({ type: [TariffPlanResponse] })
  listTariffs(): Promise<TariffPlanResponse[]> {
    return this.console.listTariffs();
  }

  @Post('tariffs')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Create a DRAFT tariff plan (all values entered by finance)' })
  @ApiCreatedResponse({ type: TariffPlanResponse })
  async createTariff(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: TariffDto,
  ): Promise<TariffPlanResponse> {
    return toTariffResponse(await this.tariffs.createDraft(body, principal.userId));
  }

  @Put('tariffs/:id')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Edit a DRAFT plan' })
  @ApiOkResponse({ type: TariffPlanResponse })
  async updateTariff(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: TariffDto,
  ): Promise<TariffPlanResponse> {
    return toTariffResponse(await this.tariffs.updateDraft(id, body, principal.userId));
  }

  @Post('tariffs/:id/submit')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send a draft for the client sign-off: DRAFT to PENDING_SIGNOFF (E4.06)',
  })
  @ApiOkResponse({ type: TariffPlanResponse })
  async submitTariff(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: OptionalReasonDto,
  ): Promise<TariffPlanResponse> {
    return toTariffResponse(await this.tariffs.submit(id, principal.userId, body.reason ?? null));
  }

  @Post('tariffs/:id/signoff')
  @RequirePlatformPermission('platform.finance.approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Record the client's written sign-off (reference and effective date): PENDING_SIGNOFF to APPROVED (E4.07)",
  })
  @ApiOkResponse({ type: TariffPlanResponse })
  async signOffTariff(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: SignOffDto,
  ): Promise<TariffPlanResponse> {
    return toTariffResponse(await this.tariffs.signOff(id, body, principal.userId));
  }

  @Post('tariffs/:id/activate')
  @RequirePlatformPermission('platform.finance.approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Publish an APPROVED plan on or after its effective date; with maker-checker on, not its creator (E4.08)',
  })
  @ApiOkResponse({ type: TariffPlanResponse })
  async activateTariff(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<TariffPlanResponse> {
    return toTariffResponse(await this.tariffs.activate(id, principal.userId));
  }

  @Post('tariffs/:id/retire')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retire a plan' })
  @ApiOkResponse({ type: TariffPlanResponse })
  async retireTariff(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: OptionalReasonDto,
  ): Promise<TariffPlanResponse> {
    return toTariffResponse(await this.tariffs.retire(id, principal.userId, body.reason ?? null));
  }

  @Post('tariffs/:id/preview')
  @RequirePlatformPermission('platform.finance.read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'What a plan, draft or active, would charge for a distance and waiting time (E4.10)',
  })
  @ApiOkResponse({ type: TariffPreviewResponse })
  async previewTariff(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: TariffPreviewDto,
  ): Promise<TariffPreviewResponse> {
    const fare = await this.billing.previewTariff(id, {
      distanceKm: body.distanceKm,
      waitingMinutes: body.waitingMinutes,
      night: body.night ?? false,
    });
    return {
      lines: fare.lines.map((l): FareLineResponse => ({
        code: l.code,
        description: l.description,
        amountPaise: l.amountPaise,
      })),
      taxablePaise: fare.taxablePaise,
      taxPaise: fare.taxPaise,
      passThroughPaise: fare.passThroughPaise,
      roundingPaise: fare.roundingPaise,
      totalPaise: fare.totalPaise,
      isNight: fare.isNight,
    };
  }

  @Get('partners/:organizationId/agreements')
  @RequirePlatformPermission('platform.finance.read')
  listAgreements(@Param('organizationId', new ParseUUIDPipe()) organizationId: string) {
    return this.tariffs.listAgreements(organizationId);
  }

  @Post('partners/:organizationId/agreements')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Set the partner agreement (platform fee, settlement cycle)' })
  createAgreement(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId', new ParseUUIDPipe()) organizationId: string,
    @Body() body: AgreementDto,
  ) {
    return this.tariffs.createAgreement(organizationId, body, principal.userId);
  }

  // --- Bills --------------------------------------------------------------------------

  @Get('review-queue')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'Completed trips needing a finance decision or awaiting invoice' })
  async reviewQueue() {
    const rows = await this.dataSource.query<
      {
        booking_id: string;
        reference: string;
        billing_status: string;
        review_reason: string | null;
        needs_review: boolean;
        updated_at: Date;
      }[]
    >(
      `SELECT f.booking_id, b.reference, f.billing_status, f.review_reason, f.needs_review, f.updated_at
         FROM booking_financials f JOIN bookings b ON b.id = f.booking_id
        WHERE f.needs_review
           OR f.billing_status = 'AWAITING_INVOICE'
           OR (f.billing_status = 'QUOTE_REQUIRED' AND b.status = 'COMPLETED')
        ORDER BY f.updated_at
        LIMIT 500`,
    );
    return rows.map((r) => ({
      bookingId: r.booking_id,
      reference: r.reference,
      billingStatus: r.billing_status,
      needsReview: r.needs_review,
      reviewReason: r.review_reason,
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  @Get('bookings/:bookingId/bill')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary:
      'Bill for one booking: quotes, adjustments, invoice, payments, refunds, credit notes and ledger entries (F-04.2)',
  })
  @ApiOkResponse({ type: FinanceBillResponse })
  bill(@Param('bookingId', new ParseUUIDPipe()) bookingId: string): Promise<FinanceBillResponse> {
    return this.console.financeBill(bookingId);
  }

  @Post('bookings/:bookingId/adjustments')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Authorised discount, correction, toll or parking (reason required)' })
  @ApiCreatedResponse({ type: FinanceBillResponse })
  async adjust(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: FinanceAdjustmentDto,
  ): Promise<FinanceBillResponse> {
    await this.billing.financeAdjustment(
      bookingId,
      body.kind,
      body.amountPaise,
      body.reason,
      principal.userId,
    );
    return this.console.financeBill(bookingId);
  }

  @Post('bookings/:bookingId/manual-quote')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Approved manual quotation (FTS §6)' })
  @ApiCreatedResponse({ type: FinanceBillResponse })
  async manualQuote(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: ManualQuoteDto,
  ): Promise<FinanceBillResponse> {
    await this.billing.manualQuote(
      bookingId,
      body.taxablePaise,
      body.taxPercent,
      body.reason,
      principal.userId,
    );
    return this.console.financeBill(bookingId);
  }

  @Post('bookings/:bookingId/invoice')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Issue the invoice for the latest final quote' })
  @ApiCreatedResponse({ type: FinanceBillResponse })
  async invoice(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ): Promise<FinanceBillResponse> {
    await this.billing.issueInvoice(bookingId, principal.userId);
    return this.console.financeBill(bookingId);
  }

  @Post('bookings/:bookingId/payments')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Record cash or a bank transfer (e.g. hospital credit settlement)' })
  @ApiCreatedResponse({ type: FinanceBillResponse })
  async recordPayment(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: RecordPaymentDto,
  ): Promise<FinanceBillResponse> {
    if (body.method === 'CASH') {
      if (!body.collectedBy) throw new BadRequestException('collectedBy is required for CASH');
      await this.payments.recordCash(
        bookingId,
        body.amountPaise,
        body.collectedBy,
        principal.userId,
      );
    } else {
      if (!body.reference) throw new BadRequestException('reference is required for BANK_TRANSFER');
      await this.payments.recordBankTransfer(
        bookingId,
        body.amountPaise,
        body.reference,
        principal.userId,
      );
    }
    return this.console.financeBill(bookingId);
  }

  @Post('payments/:paymentId/refunds')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({
    summary:
      'Authorised refund: reason and Idempotency-Key required, up to the refundable amount; issues a credit note and reversing entries (E4.20)',
  })
  @ApiCreatedResponse({ type: RefundResponse })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Unique per attempt (8 to 128 characters). A retry with the same key returns the first result and never refunds twice.',
  })
  async refund(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('paymentId', new ParseUUIDPipe()) paymentId: string,
    @Body() body: RefundDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RefundResponse> {
    if (!key) throw new BadRequestException('The Idempotency-Key header is required');
    const { value, replayed } = await this.payments.refund(
      paymentId,
      body.amountPaise,
      body.reason,
      principal.userId,
      key,
    );
    if (replayed) res.setHeader('Idempotent-Replay', 'true');
    return value;
  }

  // --- Settlements and reconciliation -----------------------------------------------------

  @Post('partners/:organizationId/settlements')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Create a DRAFT settlement batch of due partner entries' })
  createBatch(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId', new ParseUUIDPipe()) organizationId: string,
    @Body() body: SettlementDto,
  ) {
    return this.settlements.createBatch(organizationId, body.cutoffDate, principal.userId);
  }

  @Post('settlements/:batchId/approve')
  @RequirePlatformPermission('platform.finance.approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Approve one settlement batch. Idempotency-Key required. The person who created the batch cannot approve it when maker-checker is on. A batch on hold is refused (E5.08)',
  })
  @settlementKeyHeader
  async approve(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('batchId', new ParseUUIDPipe()) batchId: string,
    @Body() body: OptionalReasonDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!key) throw new BadRequestException('The Idempotency-Key header is required');
    const { value, replayed } = await this.settlements.approve(
      batchId,
      principal.userId,
      key,
      body.reason ?? null,
    );
    if (replayed) res.setHeader('Idempotent-Replay', 'true');
    return value;
  }

  @Post('settlements/:batchId/paid')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Mark one approved batch paid with the bank reference finance typed. Idempotency-Key required. A batch on hold is refused (E5.10)',
  })
  @settlementKeyHeader
  async paid(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('batchId', new ParseUUIDPipe()) batchId: string,
    @Body() body: PayoutDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!key) throw new BadRequestException('The Idempotency-Key header is required');
    const { value, replayed } = await this.settlements.markPaid(
      batchId,
      body.payoutReference,
      principal.userId,
      key,
      body.reason?.trim() || null,
    );
    if (replayed) res.setHeader('Idempotent-Replay', 'true');
    return value;
  }

  @Post('settlements/:batchId/hold')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Put a batch on hold, or release it. A reason is required both ways. A held batch is left out of approval and payout (E5.06)',
  })
  @ApiOkResponse({ type: SettlementBatchLine })
  async hold(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('batchId', new ParseUUIDPipe()) batchId: string,
    @Body() body: HoldBatchDto,
  ): Promise<SettlementBatchLine> {
    await this.settlements.setHold(batchId, body.held, body.reason, principal.userId);
    return this.cycles.batchLine(batchId);
  }

  @Post('settlements/:batchId/adjustments')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Add a signed adjustment to a DRAFT batch. A reason is required. It becomes new ledger entries when the batch is approved (E5.05)',
  })
  @ApiOkResponse({ type: SettlementBatchLine })
  async adjustBatch(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('batchId', new ParseUUIDPipe()) batchId: string,
    @Body() body: BatchAdjustmentDto,
  ): Promise<SettlementBatchLine> {
    await this.settlements.addAdjustment(batchId, body.amountPaise, body.reason, principal.userId);
    return this.cycles.batchLine(batchId);
  }

  @Get('partners/:organizationId/statement')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'A partner statement as finance sees it (E5.11)' })
  @ApiOkResponse({ type: SettlementStatementResponse })
  statement(@Param('organizationId', new ParseUUIDPipe()) organizationId: string) {
    return this.settlements.statement(organizationId);
  }

  @Get('reconciliation')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary:
      'Invoices vs payments vs ledger, with the ones that disagree and whether the ledger balances (E5.13)',
  })
  @ApiOkResponse({ type: ReconciliationSummaryResponse })
  reconciliation(@Query() query: ReconciliationQuery): Promise<ReconciliationSummaryResponse> {
    return this.settlements.reconciliation(query.onlyExceptions ?? false);
  }
}

/** Payment gateway webhooks: public, authenticated by signature. */
@ApiTags('Payments')
@Controller('payments/webhooks')
export class PaymentWebhooksController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':provider')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  receive(
    @Param('provider') provider: string,
    @Req() req: Request & { rawBody?: Buffer },
    @Headers(TEST_SIGNATURE_HEADER) signature: string | undefined,
  ) {
    return this.payments.processWebhook(provider, req.rawBody, signature);
  }
}
