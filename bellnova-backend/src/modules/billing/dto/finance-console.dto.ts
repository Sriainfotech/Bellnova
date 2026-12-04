import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PageQuery } from '../../iam/iam.dto';
import { LEDGER_ACCOUNTS } from '../ledger-rules';
import { TARIFF_STATUSES } from '../tariff-rules';

const MAX_PAISE = 100_000_000_00;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const PAYMENT_STATES = [
  'CAPTURED',
  'AWAITING_CAPTURE',
  'FAILED',
  'RETRY_SENT',
  'CANCELLED',
  'REFUNDED',
  'BILLED_TO_INSTITUTION',
  'AWAITING_PAYMENT',
  'NOT_BILLABLE',
];
const PAYMENT_FILTERS = ['ALL', 'NEEDS_ACTION', 'CAPTURED', 'FAILED', 'REFUNDS'];

/** Trims text before validation, so a reason made only of spaces counts as missing (as in Phase 3). */
const trim = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

// --- Requests -------------------------------------------------------------------------------

export class OptionalReasonDto {
  @ApiPropertyOptional({
    description: 'Why, in a few words. Recorded in the audit log when given.',
  })
  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class RequiredReasonDto {
  @ApiProperty({ description: 'Why. Required; recorded in the audit log.' })
  @trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

export class SignOffDto {
  @ApiProperty({
    description: "Where the client's written sign-off is recorded (mail, minute, document)",
  })
  @trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reference!: string;

  @ApiProperty({ example: '2027-04-01', description: 'The date the rates take effect' })
  @Matches(DATE_ONLY)
  effectiveFrom!: string;
}

export class TariffPreviewDto {
  @ApiProperty({ description: 'Trip distance in kilometres' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000)
  distanceKm!: number;

  @ApiProperty() @IsInt() @Min(0) @Max(1440) waitingMinutes!: number;

  @ApiPropertyOptional({ description: 'Price the trip inside the plan night window' })
  @IsOptional()
  @IsBoolean()
  night?: boolean;
}

export class CaptureDto extends OptionalReasonDto {}

export class CancellationChargeDto extends RequiredReasonDto {}

export class PaymentListQuery extends PageQuery {
  @ApiPropertyOptional({ enum: PAYMENT_FILTERS, default: 'ALL' })
  @IsOptional()
  @IsIn(PAYMENT_FILTERS)
  filter?: 'ALL' | 'NEEDS_ACTION' | 'CAPTURED' | 'FAILED' | 'REFUNDS';

  @ApiPropertyOptional({ description: 'Booking reference or partner name' })
  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(80)
  q?: string;
}

export class SearchQuery extends PageQuery {
  @ApiPropertyOptional({ description: 'Document number or booking reference' })
  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(80)
  q?: string;
}

export class HospitalInvoiceListQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['DRAFT', 'ISSUED', 'PAID'] })
  @IsOptional()
  @IsIn(['DRAFT', 'ISSUED', 'PAID'])
  status?: 'DRAFT' | 'ISSUED' | 'PAID';

  @ApiPropertyOptional() @IsOptional() @IsUUID() hospitalOrganizationId?: string;
}

export class HospitalInvoiceDraftDto {
  @ApiProperty() @IsUUID() hospitalOrganizationId!: string;
  @ApiProperty({ example: '2027-01-01' }) @Matches(DATE_ONLY) periodStart!: string;
  @ApiProperty({ example: '2027-01-31' }) @Matches(DATE_ONLY) periodEnd!: string;
}

export class HospitalInvoicePaymentDto {
  @ApiProperty({ example: 'UTR123456789' })
  @Matches(/^[A-Za-z0-9/._-]{4,90}$/)
  reference!: string;

  @ApiProperty({ description: 'Must equal the invoice total, in paise' })
  @IsInt()
  @Min(1)
  @Max(MAX_PAISE * 100)
  amountPaise!: number;

  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(300) reason?: string;
}

export class LedgerQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ enum: LEDGER_ACCOUNTS })
  @IsOptional()
  @IsIn(LEDGER_ACCOUNTS)
  account?: (typeof LEDGER_ACCOUNTS)[number];
}

export class AdjustmentLineDto {
  @ApiProperty({ enum: LEDGER_ACCOUNTS })
  @IsIn(LEDGER_ACCOUNTS)
  account!: (typeof LEDGER_ACCOUNTS)[number];

  @ApiProperty({ description: 'Signed whole paise; not zero' })
  @IsInt()
  @Min(-MAX_PAISE)
  @Max(MAX_PAISE)
  amountPaise!: number;

  @ApiPropertyOptional({ description: 'The partner or hospital the line belongs to' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

export class LedgerAdjustmentDto {
  @ApiPropertyOptional({ description: 'The booking this is about, if any' })
  @IsOptional()
  @IsUUID()
  bookingId?: string;

  @ApiProperty() @trim() @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;

  @ApiProperty({ type: [AdjustmentLineDto], description: 'At least two lines that balance' })
  @ValidateNested({ each: true })
  @Type(() => AdjustmentLineDto)
  @ArrayMinSize(2)
  @ArrayMaxSize(20)
  lines!: AdjustmentLineDto[];
}

export class DecideAdjustmentDto {
  @ApiProperty() @trim() @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

// --- Responses --------------------------------------------------------------------------------

export class PageMeta {
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class TariffPlanResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) versionLabel!: string | null;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'PATIENT, HOSPITAL or null for all channels',
  })
  channel!: string | null;
  @ApiProperty({ nullable: true, type: String }) hospitalOrganizationId!: string | null;
  @ApiProperty({ enum: TARIFF_STATUSES }) status!: string;
  @ApiProperty() baseFarePaise!: number;
  @ApiProperty() includedKm!: number;
  @ApiProperty() perKmPaise!: number;
  @ApiProperty() waitingFreeMinutes!: number;
  @ApiProperty() waitingPerMinutePaise!: number;
  @ApiProperty() categoryMultiplier!: number;
  @ApiProperty() crewEquipmentChargePaise!: number;
  @ApiProperty() nightSurchargePercent!: number;
  @ApiProperty({ nullable: true, type: String }) nightStart!: string | null;
  @ApiProperty({ nullable: true, type: String }) nightEnd!: string | null;
  @ApiProperty() taxPercent!: number;
  @ApiProperty() roadFactor!: number;
  @ApiProperty({ nullable: true, type: String }) signoffReference!: string | null;
  @ApiProperty({ nullable: true, type: String, example: '2027-04-01' }) effectiveFrom!:
    string | null;
  @ApiProperty({ nullable: true, type: String }) signedOffAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) createdByUserId!: string | null;
  @ApiProperty({ nullable: true, type: String }) activatedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) retiredAt!: string | null;
  @ApiProperty({ description: 'True for values the local demo seed made up' })
  isPlaceholder!: boolean;
  @ApiProperty() createdAt!: string;
}

export class FareLineResponse {
  @ApiProperty() code!: string;
  @ApiProperty() description!: string;
  @ApiProperty() amountPaise!: number;
}

export class TariffPreviewResponse {
  @ApiProperty({ type: [FareLineResponse] }) lines!: FareLineResponse[];
  @ApiProperty() taxablePaise!: number;
  @ApiProperty() taxPaise!: number;
  @ApiProperty() passThroughPaise!: number;
  @ApiProperty() roundingPaise!: number;
  @ApiProperty() totalPaise!: number;
  @ApiProperty() isNight!: boolean;
}

export class FinanceKpis {
  @ApiProperty({ description: 'Captured money, net of refunds' }) collectedPaise!: number;
  @ApiProperty() collectedCount!: number;
  @ApiProperty() awaitingCaptureCount!: number;
  @ApiProperty() awaitingCapturePaise!: number;
  @ApiProperty() failedCount!: number;
  @ApiProperty({ description: 'Partner payable balance on the ledger' })
  openPartnerPayablePaise!: number;
  @ApiProperty({ description: 'Platform revenue on the ledger' }) platformRevenuePaise!: number;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Null when the reconciliation read did not answer',
  })
  reconciliationExceptions!: number | null;
}

export class NeedsActionItem {
  @ApiProperty({
    enum: ['CAPTURE', 'FAILED_PAYMENT', 'CANCELLATION', 'FINANCE_DECISION', 'TARIFF_VERSION'],
  })
  kind!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ nullable: true, type: String }) bookingId!: string | null;
  @ApiProperty({ description: 'Booking reference or tariff version label' }) detail!: string;
}

export class GatewayInfo {
  @ApiProperty({ enum: ['mock', 'live', 'not_configured'] }) mode!: string;
}

export class FinanceSummaryResponse {
  @ApiProperty({ type: FinanceKpis }) kpis!: FinanceKpis;
  @ApiProperty({ type: [NeedsActionItem] }) needsAction!: NeedsActionItem[];
  @ApiProperty({ type: GatewayInfo }) gateway!: GatewayInfo;
  @ApiProperty({
    description: 'True while any shown tariff or agreement holds seeded placeholder values',
  })
  hasPlaceholders!: boolean;
}

export class FinanceSettingResponse {
  @ApiProperty() key!: string;
  @ApiProperty() label!: string;
  @ApiPropertyOptional({
    oneOf: [{ type: 'number' }, { type: 'object', additionalProperties: { type: 'number' } }],
  })
  value?: number | Record<string, number>;
  @ApiProperty() isPlaceholder!: boolean;
  @ApiProperty({ nullable: true, type: String }) openQuestion!: string | null;
  @ApiProperty() inEffect!: boolean;
}

export class FixedRuleResponse {
  @ApiProperty() label!: string;
  @ApiProperty() value!: string;
  @ApiProperty({ description: 'Why it is not a setting' }) note!: string;
}

export class PlanTaxResponse {
  @ApiProperty() planId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({ nullable: true, type: String }) versionLabel!: string | null;
  @ApiProperty({ enum: TARIFF_STATUSES }) status!: string;
  @ApiProperty() taxPercent!: number;
  @ApiProperty() isPlaceholder!: boolean;
}

export class AgreementResponse {
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ nullable: true, type: Number }) platformFeePercent!: number | null;
  @ApiProperty({ nullable: true, type: Number }) platformFeeFixedPaise!: number | null;
  @ApiProperty({ nullable: true, type: String, description: 'WEEKLY or DAYS_AFTER_TRIP' })
  settlementCycle!: string | null;
  @ApiProperty({ nullable: true, type: Number }) settlementDelayDays!: number | null;
  @ApiProperty({ nullable: true, type: String }) effectiveFrom!: string | null;
  @ApiProperty() isPlaceholder!: boolean;
}

export class PlaceholderResponse {
  @ApiProperty({ enum: ['SETTING', 'TARIFF', 'AGREEMENT'] }) kind!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ nullable: true, type: String }) openQuestion!: string | null;
}

export class PendingChangeResponse {
  @ApiProperty({ description: 'Decide it with POST /config/change-requests/{id}/decision' })
  id!: string;
  @ApiProperty() key!: string;
  @ApiProperty() label!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: 'The value that would apply if approved',
  })
  value!: Record<string, number>;
  @ApiProperty() reason!: string;
  @ApiProperty() signOffReference!: string;
  @ApiProperty() proposedByUserId!: string;
  @ApiProperty() proposedAt!: string;
}

export class FinanceSettingsResponse {
  @ApiProperty({ type: [FinanceSettingResponse] }) settings!: FinanceSettingResponse[];
  @ApiProperty({ type: [FixedRuleResponse] }) fixed!: FixedRuleResponse[];
  @ApiProperty({ type: [PlanTaxResponse] }) planTax!: PlanTaxResponse[];
  @ApiProperty({ type: [AgreementResponse] }) agreements!: AgreementResponse[];
  @ApiProperty({ type: [PlaceholderResponse] }) placeholders!: PlaceholderResponse[];
  @ApiProperty({
    type: [PendingChangeResponse],
    description: 'Finance setting changes waiting for a second person to decide',
  })
  pendingChanges!: PendingChangeResponse[];
}

export class PaymentRowResponse {
  @ApiProperty() bookingId!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: ['PATIENT', 'HOSPITAL'] }) channel!: string;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({ nullable: true, type: String }) partnerName!: string | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Invoice total, or the authorised amount before an invoice',
  })
  amountPaise!: number | null;
  @ApiProperty({ nullable: true, type: String, description: 'CASH, BANK_TRANSFER or GATEWAY' })
  method!: string | null;
  @ApiProperty({ enum: PAYMENT_STATES }) state!: string;
  @ApiProperty({ description: 'Staff can capture an authorised payment now' }) capturable!: boolean;
  @ApiProperty() updatedAt!: string;
}

export class PaymentPageResponse extends PageMeta {
  @ApiProperty({ type: [PaymentRowResponse] }) items!: PaymentRowResponse[];
}

export class BillPaymentResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['CASH', 'BANK_TRANSFER', 'GATEWAY'] }) method!: string;
  @ApiProperty({ enum: ['AUTHORISED', 'SUCCEEDED', 'FAILED'] }) status!: string;
  @ApiProperty() amountPaise!: number;
  @ApiProperty() refundedPaise!: number;
  @ApiProperty({ nullable: true, type: String }) providerReference!: string | null;
  @ApiProperty({ nullable: true, type: String }) failureReason!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'CREW or PLATFORM' })
  collectedBy!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ nullable: true, type: String }) capturedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) retryLinkSentAt!: string | null;
}

export class BillRefundResponse {
  @ApiProperty() id!: string;
  @ApiProperty() paymentId!: string;
  @ApiProperty() amountPaise!: number;
  @ApiProperty() reason!: string;
  @ApiProperty() createdAt!: string;
}

export class CreditNoteResponse {
  @ApiProperty() id!: string;
  @ApiProperty() number!: string;
  @ApiProperty() bookingId!: string;
  @ApiProperty() bookingReference!: string;
  @ApiProperty() invoiceId!: string;
  @ApiProperty() invoiceNumber!: string;
  @ApiProperty() amountPaise!: number;
  @ApiProperty() reason!: string;
  @ApiProperty() issuedAt!: string;
}

export class LedgerEntryResponse {
  @ApiProperty() id!: string;
  @ApiProperty() occurredAt!: string;
  @ApiProperty({ nullable: true, type: String }) bookingId!: string | null;
  @ApiProperty({ nullable: true, type: String }) bookingReference!: string | null;
  @ApiProperty({ enum: LEDGER_ACCOUNTS }) account!: string;
  @ApiProperty() entryType!: string;
  @ApiProperty({ nullable: true, type: Number }) debitPaise!: number | null;
  @ApiProperty({ nullable: true, type: Number }) creditPaise!: number | null;
  @ApiProperty({ nullable: true, type: String }) organizationId!: string | null;
  @ApiProperty({ nullable: true, type: String }) organizationName!: string | null;
  @ApiProperty({ nullable: true, type: String }) adjustmentId!: string | null;
}

export class FinanceBookingRefResponse {
  @ApiProperty() id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: ['PATIENT', 'HOSPITAL'] }) channel!: string;
  @ApiProperty() status!: string;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({ nullable: true, type: String }) partnerName!: string | null;
  @ApiProperty({ nullable: true, type: String }) hospitalName!: string | null;
}

export class TariffRefResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) versionLabel!: string | null;
  @ApiProperty() isPlaceholder!: boolean;
}

export class QuoteLineResponse {
  @ApiProperty() code!: string;
  @ApiProperty() description!: string;
  @ApiProperty() amountPaise!: number;
}

export class QuoteViewResponse {
  @ApiProperty() kind!: string;
  @ApiProperty() version!: number;
  @ApiProperty() isEstimate!: boolean;
  @ApiProperty({ type: [QuoteLineResponse] }) lines!: QuoteLineResponse[];
  @ApiProperty() taxablePaise!: number;
  @ApiProperty() taxPaise!: number;
  @ApiProperty() passThroughPaise!: number;
  @ApiProperty() roundingPaise!: number;
  @ApiProperty() totalPaise!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ nullable: true, type: String }) distanceSource!: string | null;
  @ApiProperty() createdAt!: string;
}

export class AdjustmentViewResponse {
  @ApiProperty() id!: string;
  @ApiProperty() kind!: string;
  @ApiProperty() amountPaise!: number;
  @ApiProperty() reason!: string;
  @ApiProperty() status!: string;
  @ApiProperty() createdAt!: string;
}

export class InvoiceViewResponse {
  @ApiProperty() id!: string;
  @ApiProperty() number!: string;
  @ApiProperty() totalPaise!: number;
  @ApiProperty() taxPaise!: number;
  @ApiProperty() issuedAt!: string;
}

export class FinanceBillResponse {
  @ApiProperty() billingStatus!: string;
  @ApiProperty() paymentStatus!: string;
  @ApiProperty() needsReview!: boolean;
  @ApiProperty({ nullable: true, type: String }) reviewReason!: string | null;
  @ApiProperty({ nullable: true, type: QuoteViewResponse }) estimate!: QuoteViewResponse | null;
  @ApiProperty({ nullable: true, type: QuoteViewResponse }) current!: QuoteViewResponse | null;
  @ApiProperty({ type: [AdjustmentViewResponse] }) adjustments!: AdjustmentViewResponse[];
  @ApiProperty({ nullable: true, type: InvoiceViewResponse }) invoice!: InvoiceViewResponse | null;
  @ApiProperty() paidPaise!: number;
  @ApiProperty({ nullable: true, type: Number }) balancePaise!: number | null;
  @ApiProperty({ type: FinanceBookingRefResponse }) booking!: FinanceBookingRefResponse;
  @ApiProperty({ nullable: true, type: TariffRefResponse }) tariff!: TariffRefResponse | null;
  @ApiProperty({ enum: PAYMENT_STATES }) paymentState!: string;
  @ApiProperty() capturable!: boolean;
  @ApiProperty({
    description: 'The booking is cancelled, has no invoice and a signed-off rule exists',
  })
  cancellationChargeAllowed!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Why no charge is possible, when the booking is cancelled',
  })
  cancellationChargeNote!: string | null;
  @ApiProperty({ type: GatewayInfo }) gateway!: GatewayInfo;
  @ApiProperty({ type: [BillPaymentResponse] }) payments!: BillPaymentResponse[];
  @ApiProperty({ type: [BillRefundResponse] }) refunds!: BillRefundResponse[];
  @ApiProperty({ type: [CreditNoteResponse] }) creditNotes!: CreditNoteResponse[];
  @ApiProperty({ type: [LedgerEntryResponse] }) ledger!: LedgerEntryResponse[];
}

export class CaptureResponse {
  @ApiProperty() paymentId!: string;
  @ApiProperty() bookingId!: string;
  @ApiProperty() amountPaise!: number;
  @ApiProperty() invoiceNumber!: string;
  @ApiProperty({ enum: ['mock', 'live', 'not_used'] }) gatewayMode!: string;
  @ApiProperty() gatewayReference!: string;
}

export class RetryLinkResponse {
  @ApiProperty() paymentId!: string;
  @ApiProperty() retryLinkSentAt!: string;
  @ApiProperty({
    enum: ['mock', 'live', 'not_configured'],
    description: 'The notification adapter that delivers it',
  })
  adapterMode!: string;
}

export class RefundResponse {
  @ApiProperty() refundId!: string;
  @ApiProperty() amountPaise!: number;
  @ApiProperty() creditNoteId!: string;
  @ApiProperty() creditNoteNumber!: string;
  @ApiProperty({ enum: ['mock', 'live', 'not_used'] }) gatewayMode!: string;
}

export class InvoiceRowResponse {
  @ApiProperty() id!: string;
  @ApiProperty() number!: string;
  @ApiProperty() bookingId!: string;
  @ApiProperty() bookingReference!: string;
  @ApiProperty({ enum: ['PATIENT', 'HOSPITAL'] }) payerType!: string;
  @ApiProperty({ nullable: true, type: String }) hospitalName!: string | null;
  @ApiProperty() totalPaise!: number;
  @ApiProperty() paymentStatus!: string;
  @ApiProperty() issuedAt!: string;
}

export class InvoicePageResponse extends PageMeta {
  @ApiProperty({ type: [InvoiceRowResponse] }) items!: InvoiceRowResponse[];
}

export class CreditNotePageResponse extends PageMeta {
  @ApiProperty({ type: [CreditNoteResponse] }) items!: CreditNoteResponse[];
}

export class InvoiceResendResponse {
  @ApiProperty({ description: 'Messages queued for the person who booked' }) queued!: number;
  @ApiProperty({ enum: ['mock', 'live', 'not_configured'], description: 'The email adapter' })
  emailAdapterMode!: string;
}

export class HospitalInvoiceResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ nullable: true, type: String }) number!: string | null;
  @ApiProperty() hospitalOrganizationId!: string;
  @ApiProperty() hospitalName!: string;
  @ApiProperty({ example: '2027-01-01' }) periodStart!: string;
  @ApiProperty({ example: '2027-01-31' }) periodEnd!: string;
  @ApiProperty({ enum: ['DRAFT', 'ISSUED', 'PAID'] }) status!: string;
  @ApiProperty() totalPaise!: number;
  @ApiProperty() tripCount!: number;
  @ApiProperty({ nullable: true, type: String }) paidReference!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ nullable: true, type: String }) issuedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) paidAt!: string | null;
}

export class HospitalInvoiceLineResponse {
  @ApiProperty() bookingId!: string;
  @ApiProperty() invoiceId!: string;
  @ApiProperty() amountPaise!: number;
}

export class HospitalInvoiceDetailResponse extends HospitalInvoiceResponse {
  @ApiProperty({ type: [HospitalInvoiceLineResponse] }) lines!: HospitalInvoiceLineResponse[];
}

export class HospitalCandidateResponse {
  @ApiProperty() hospitalOrganizationId!: string;
  @ApiProperty() hospitalName!: string;
  @ApiProperty({ description: 'On-credit trips not yet on any hospital invoice' })
  tripCount!: number;
  @ApiProperty() totalPaise!: number;
  @ApiProperty({ example: '2027-01-01', description: 'Date of the oldest of those trips' })
  firstInvoicedOn!: string;
  @ApiProperty({ example: '2027-01-31', description: 'Date of the newest of those trips' })
  lastInvoicedOn!: string;
}

export class HospitalInvoicePageResponse extends PageMeta {
  @ApiProperty({ type: [HospitalInvoiceResponse] }) items!: HospitalInvoiceResponse[];
}

export class AccountBalanceResponse {
  @ApiProperty({ enum: LEDGER_ACCOUNTS }) account!: string;
  @ApiProperty({ enum: ['DEBIT', 'CREDIT'] }) side!: string;
  @ApiProperty() balancePaise!: number;
}

export class PendingAdjustmentLine {
  @ApiProperty({ enum: LEDGER_ACCOUNTS }) account!: string;
  @ApiProperty() amountPaise!: number;
}

export class PendingAdjustmentResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ nullable: true, type: String }) bookingId!: string | null;
  @ApiProperty({ nullable: true, type: String }) bookingReference!: string | null;
  @ApiProperty() reason!: string;
  @ApiProperty({ type: [PendingAdjustmentLine] }) lines!: PendingAdjustmentLine[];
  @ApiProperty() createdByUserId!: string;
  @ApiProperty() createdAt!: string;
}

export class LedgerResponse extends PageMeta {
  @ApiProperty({ type: [LedgerEntryResponse] }) items!: LedgerEntryResponse[];
  @ApiProperty({ type: [AccountBalanceResponse], description: 'Over the filtered entries' })
  balances!: AccountBalanceResponse[];
  @ApiProperty({
    description: 'Debit-side and credit-side balances are equal for the filtered entries',
  })
  balanced!: boolean;
  @ApiProperty({ type: [PendingAdjustmentResponse] })
  pendingAdjustments!: PendingAdjustmentResponse[];
}

export class AdjustmentResponse {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: ['PENDING', 'POSTED'],
    description: 'PENDING waits for a second person (maker-checker)',
  })
  outcome!: string;
}

export class AdjustmentDecisionResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) status!: string;
}
