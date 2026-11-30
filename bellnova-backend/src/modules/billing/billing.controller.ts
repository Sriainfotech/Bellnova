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
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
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
import { PaymentsService, TEST_SIGNATURE_HEADER } from './payments.service';
import { SettlementsService } from './settlements.service';
import { TariffsService } from './tariffs.service';

const org = (access: AccessContext) => access.organizationId as string;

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
    summary: 'Fleet owner: partner ledger balance, unsettled trips and payout batches',
  })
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
  ) {}

  // --- Tariffs and agreements -------------------------------------------------------

  @Get('tariffs')
  @RequirePlatformPermission('platform.finance.read')
  listTariffs() {
    return this.tariffs.list();
  }

  @Post('tariffs')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Create a DRAFT tariff plan (all values entered by finance)' })
  createTariff(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: TariffDto) {
    return this.tariffs.createDraft(body, principal.userId);
  }

  @Put('tariffs/:id')
  @RequirePlatformPermission('platform.finance.manage')
  updateTariff(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: TariffDto,
  ) {
    return this.tariffs.updateDraft(id, body, principal.userId);
  }

  @Post('tariffs/:id/activate')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate a draft (retires the active plan of the same scope)' })
  activateTariff(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.tariffs.activate(id, principal.userId);
  }

  @Post('tariffs/:id/retire')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  retireTariff(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.tariffs.retire(id, principal.userId);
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
  bill(@Param('bookingId', new ParseUUIDPipe()) bookingId: string) {
    return this.billing.bill(bookingId);
  }

  @Post('bookings/:bookingId/adjustments')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Authorised discount, correction, toll or parking (reason required)' })
  adjust(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: FinanceAdjustmentDto,
  ) {
    return this.billing.financeAdjustment(
      bookingId,
      body.kind,
      body.amountPaise,
      body.reason,
      principal.userId,
    );
  }

  @Post('bookings/:bookingId/manual-quote')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Approved manual quotation (FTS §6)' })
  manualQuote(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: ManualQuoteDto,
  ) {
    return this.billing.manualQuote(
      bookingId,
      body.taxablePaise,
      body.taxPercent,
      body.reason,
      principal.userId,
    );
  }

  @Post('bookings/:bookingId/invoice')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Issue the invoice for the latest final quote' })
  async invoice(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    await this.billing.issueInvoice(bookingId, principal.userId);
    return this.billing.bill(bookingId);
  }

  @Post('bookings/:bookingId/payments')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Record cash or a bank transfer (e.g. hospital credit settlement)' })
  async recordPayment(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: RecordPaymentDto,
  ) {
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
    return this.billing.bill(bookingId);
  }

  @Post('payments/:paymentId/refunds')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({ summary: 'Authorised manual refund (reason required)' })
  async refund(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('paymentId', new ParseUUIDPipe()) paymentId: string,
    @Body() body: RefundDto,
  ) {
    const refund = await this.payments.refund(
      paymentId,
      body.amountPaise,
      body.reason,
      principal.userId,
    );
    return { refundId: refund.id, amountPaise: refund.amountPaise };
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
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  approve(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('batchId', new ParseUUIDPipe()) batchId: string,
  ) {
    return this.settlements.approve(batchId, principal.userId);
  }

  @Post('settlements/:batchId/paid')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  paid(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('batchId', new ParseUUIDPipe()) batchId: string,
    @Body() body: PayoutDto,
  ) {
    return this.settlements.markPaid(batchId, body.payoutReference, principal.userId);
  }

  @Get('partners/:organizationId/statement')
  @RequirePlatformPermission('platform.finance.read')
  statement(@Param('organizationId', new ParseUUIDPipe()) organizationId: string) {
    return this.settlements.statement(organizationId);
  }

  @Get('reconciliation')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'Invoices vs payments vs ledger; exceptions queue' })
  reconciliation(@Query() query: ReconciliationQuery) {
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
