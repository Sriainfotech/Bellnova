import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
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
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentPrincipal, RequirePlatformPermission } from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import {
  AdjustmentDecisionResponse,
  AdjustmentResponse,
  CancellationChargeDto,
  CaptureDto,
  CaptureResponse,
  CreditNotePageResponse,
  DecideAdjustmentDto,
  FinanceBillResponse,
  FinanceSettingsResponse,
  FinanceSummaryResponse,
  HospitalCandidateResponse,
  HospitalInvoiceDetailResponse,
  HospitalInvoiceDraftDto,
  HospitalInvoiceListQuery,
  HospitalInvoicePageResponse,
  HospitalInvoicePaymentDto,
  InvoicePageResponse,
  InvoiceResendResponse,
  LedgerAdjustmentDto,
  LedgerQuery,
  LedgerResponse,
  OptionalReasonDto,
  PaymentListQuery,
  PaymentPageResponse,
  RetryLinkResponse,
  SearchQuery,
} from './dto/finance-console.dto';
import { FinanceConsoleService } from './finance-console.service';
import { HospitalInvoicesService } from './hospital-invoices.service';
import { LedgerService } from './ledger.service';
import { PaymentsService } from './payments.service';

const idempotencyHeader = ApiHeader({
  name: 'Idempotency-Key',
  required: true,
  description:
    'Unique per attempt (8 to 128 characters). A retry with the same key returns the first result and never repeats the money movement.',
});

/**
 * Admin & Finance console, Phase 4: summary, settings, payments, invoices, credit notes, hospital
 * invoices and the ledger (F-01, F-03 to F-06). Existing routes (tariffs, bill, refunds) stay in
 * `FinanceController`. Every route has an access decorator; money routes need an Idempotency-Key.
 */
@ApiTags('Finance')
@ApiBearerAuth()
@Controller('finance')
export class FinanceConsoleController {
  constructor(
    private readonly console: FinanceConsoleService,
    private readonly payments: PaymentsService,
    private readonly hospitalInvoices: HospitalInvoicesService,
    private readonly ledger: LedgerService,
  ) {}

  // --- F-01, F-03 ---------------------------------------------------------------------------

  @Get('summary')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary:
      'Collections, awaiting capture, failed, partner payable, platform revenue, reconciliation exceptions and the needs-action list (E4.01)',
  })
  @ApiOkResponse({ type: FinanceSummaryResponse })
  summary(): Promise<FinanceSummaryResponse> {
    return this.console.summary(this.payments.gatewayMode);
  }

  @Get('settings')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary:
      'Cancellation rule, fixed numbering and rounding rules, tax per plan, partner agreements and placeholder flags with their open questions. Changes go through the change requests (E4.13)',
  })
  @ApiOkResponse({ type: FinanceSettingsResponse })
  settings(): Promise<FinanceSettingsResponse> {
    return this.console.settings();
  }

  // --- F-04 payments --------------------------------------------------------------------------

  @Get('payments')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary:
      'One row per booking with its payment state; links to the booking, never copies it (E4.14)',
  })
  @ApiOkResponse({ type: PaymentPageResponse })
  listPayments(@Query() query: PaymentListQuery): Promise<PaymentPageResponse> {
    return this.console.listPayments(query);
  }

  @Post('bookings/:bookingId/payments/capture')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Capture the authorised gateway payment of a booking through the gateway adapter (a mock until a gateway is configured). Idempotency-Key required (E4.17)',
  })
  @ApiOkResponse({ type: CaptureResponse })
  @idempotencyHeader
  async capture(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CaptureDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CaptureResponse> {
    if (!key) throw new BadRequestException('The Idempotency-Key header is required');
    const { value, replayed } = await this.payments.capture(
      bookingId,
      principal.userId,
      key,
      body.reason ?? null,
    );
    if (replayed) res.setHeader('Idempotent-Replay', 'true');
    return value;
  }

  @Post('bookings/:bookingId/payments/retry-link')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Tell the person who booked that a payment failed, through the notification adapter (E4.18)',
  })
  @ApiOkResponse({ type: RetryLinkResponse })
  retryLink(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ): Promise<RetryLinkResponse> {
    return this.console.retryLink(bookingId, principal.userId);
  }

  @Post('bookings/:bookingId/cancellation-charge')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Apply the signed-off cancellation rule to a cancelled booking. No signed-off rule means no charge (409). Reason required (E4.19)',
  })
  @ApiOkResponse({ type: FinanceBillResponse })
  cancellationCharge(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: CancellationChargeDto,
  ): Promise<FinanceBillResponse> {
    return this.console.cancellationCharge(bookingId, body.reason, principal.userId);
  }

  // --- F-05 invoices ----------------------------------------------------------------------------

  @Get('invoices')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'Customer invoices (E4.25)' })
  @ApiOkResponse({ type: InvoicePageResponse })
  listInvoices(@Query() query: SearchQuery): Promise<InvoicePageResponse> {
    return this.console.listInvoices(query);
  }

  @Get('invoices/:invoiceId/document')
  @RequirePlatformPermission('platform.finance.read')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
  @ApiProduces('text/html')
  @ApiOperation({
    summary: 'Printable invoice as an HTML page; PDF only after an ADR (E4.26, D-19)',
  })
  @ApiOkResponse({ description: 'An HTML document', schema: { type: 'string' } })
  document(@Param('invoiceId', new ParseUUIDPipe()) invoiceId: string): Promise<string> {
    return this.console.invoiceDocument(invoiceId);
  }

  @Post('invoices/:invoiceId/resend')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send the invoice message again through the notification adapters (E4.27)',
  })
  @ApiOkResponse({ type: InvoiceResendResponse })
  resend(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('invoiceId', new ParseUUIDPipe()) invoiceId: string,
  ): Promise<InvoiceResendResponse> {
    return this.console.resendInvoice(invoiceId, principal.userId);
  }

  @Get('credit-notes')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'Credit notes, made by refunds (E4.28)' })
  @ApiOkResponse({ type: CreditNotePageResponse })
  listCreditNotes(@Query() query: SearchQuery): Promise<CreditNotePageResponse> {
    return this.console.listCreditNotes(query);
  }

  // --- F-05 hospital invoices -----------------------------------------------------------------

  @Get('hospital-invoices')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({ summary: 'Hospital invoices by period (E4.29)' })
  @ApiOkResponse({ type: HospitalInvoicePageResponse })
  listHospitalInvoices(
    @Query() query: HospitalInvoiceListQuery,
  ): Promise<HospitalInvoicePageResponse> {
    return this.hospitalInvoices.list(query);
  }

  @Get('hospital-invoices/candidates')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary: 'Hospitals with on-credit trips that are not on an invoice yet (E4.38)',
  })
  @ApiOkResponse({ type: [HospitalCandidateResponse] })
  hospitalCandidates(): Promise<HospitalCandidateResponse[]> {
    return this.hospitalInvoices.candidates();
  }

  @Post('hospital-invoices')
  @RequirePlatformPermission('platform.finance.manage')
  @ApiOperation({
    summary:
      "Draft a hospital invoice for a period from the hospital's on-credit trips; each line refers to a booking id (E4.30)",
  })
  @ApiCreatedResponse({ type: HospitalInvoiceDetailResponse })
  draftHospitalInvoice(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: HospitalInvoiceDraftDto,
  ): Promise<HospitalInvoiceDetailResponse> {
    return this.hospitalInvoices.createDraft(body, principal.userId);
  }

  @Post('hospital-invoices/:id/issue')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Issue a draft: DRAFT to ISSUED, number allocated (E4.31)' })
  @ApiOkResponse({ type: HospitalInvoiceDetailResponse })
  issueHospitalInvoice(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: OptionalReasonDto,
  ): Promise<HospitalInvoiceDetailResponse> {
    return this.hospitalInvoices.issue(id, principal.userId, body.reason ?? null);
  }

  @Post('hospital-invoices/:id/payments')
  @RequirePlatformPermission('platform.finance.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Record the hospital's bank payment for the whole invoice: ISSUED to PAID (E4.32)",
  })
  @ApiOkResponse({ type: HospitalInvoiceDetailResponse })
  payHospitalInvoice(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: HospitalInvoicePaymentDto,
  ): Promise<HospitalInvoiceDetailResponse> {
    return this.hospitalInvoices.recordPayment(id, body, principal.userId, body.reason ?? null);
  }

  // --- F-06 ledger ----------------------------------------------------------------------------

  @Get('ledger')
  @RequirePlatformPermission('platform.finance.read')
  @ApiOperation({
    summary:
      'Ledger entries with account balances; filters by booking, partner and account. Includes adjustments waiting for approval (E4.33)',
  })
  @ApiOkResponse({ type: LedgerResponse })
  readLedger(@Query() query: LedgerQuery): Promise<LedgerResponse> {
    return this.console.ledger(query);
  }

  @Post('ledger/adjustments')
  @RequirePlatformPermission('platform.finance.approve')
  @ApiOperation({
    summary:
      'Manual adjustment as new balanced entries; reason required. With maker-checker on it waits for a second person; nothing existing is edited (E4.34)',
  })
  @ApiCreatedResponse({ type: AdjustmentResponse })
  createAdjustment(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: LedgerAdjustmentDto,
  ): Promise<AdjustmentResponse> {
    return this.ledger.create(body, principal.userId);
  }

  @Post('ledger/adjustments/:id/approve')
  @RequirePlatformPermission('platform.finance.approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve a waiting adjustment; posts its entries. Not its maker (E4.36)',
  })
  @ApiOkResponse({ type: AdjustmentDecisionResponse })
  approveAdjustment(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: DecideAdjustmentDto,
  ): Promise<AdjustmentDecisionResponse> {
    return this.ledger.decide(id, 'APPROVE', body.reason, principal.userId);
  }

  @Post('ledger/adjustments/:id/reject')
  @RequirePlatformPermission('platform.finance.approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reject a waiting adjustment; nothing is posted. Not its maker (E4.37)',
  })
  @ApiOkResponse({ type: AdjustmentDecisionResponse })
  rejectAdjustment(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: DecideAdjustmentDto,
  ): Promise<AdjustmentDecisionResponse> {
    return this.ledger.decide(id, 'REJECT', body.reason, principal.userId);
  }
}
