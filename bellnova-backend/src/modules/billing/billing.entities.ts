import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { AdjustmentKind, FareLine } from './fare-calculator';

/**
 * bigint columns are returned by the pg driver as strings; this transformer
 * converts them to numbers. Paise values stay far below Number.MAX_SAFE_INTEGER
 * (≈ ₹90 trillion), so no precision is lost.
 */
const paise = {
  type: 'bigint' as const,
  transformer: {
    to: (value: number | null | undefined) => value,
    from: (value: string | null) => (value === null ? null : Number(value)),
  },
};
const decimal = (precision: number, scale: number) => ({
  type: 'numeric' as const,
  precision,
  scale,
  transformer: {
    to: (value: number | null | undefined) => value,
    from: (value: string | null) => (value === null ? null : Number(value)),
  },
});

export type TariffStatus = 'DRAFT' | 'PENDING_SIGNOFF' | 'APPROVED' | 'ACTIVE' | 'RETIRED';

@Entity({ name: 'tariff_plans' })
export class TariffPlan {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ name: 'service_category_code', type: 'varchar', length: 40 })
  serviceCategoryCode!: string;
  @Column({ type: 'varchar', length: 16, nullable: true }) channel!: 'PATIENT' | 'HOSPITAL' | null;
  @Column({ name: 'hospital_organization_id', type: 'uuid', nullable: true })
  hospitalOrganizationId!: string | null;
  @Column({ type: 'varchar', length: 16, default: 'DRAFT' }) status!: TariffStatus;
  @Column({ type: 'char', length: 3, default: 'INR' }) currency!: string;
  @Column({ name: 'base_fare_paise', ...paise }) baseFarePaise!: number;
  @Column({ name: 'included_km', ...decimal(7, 2) }) includedKm!: number;
  @Column({ name: 'per_km_paise', ...paise }) perKmPaise!: number;
  @Column({ name: 'waiting_free_minutes', type: 'integer' }) waitingFreeMinutes!: number;
  @Column({ name: 'waiting_per_minute_paise', ...paise }) waitingPerMinutePaise!: number;
  @Column({ name: 'category_multiplier', ...decimal(5, 3) }) categoryMultiplier!: number;
  @Column({ name: 'crew_equipment_charge_paise', ...paise }) crewEquipmentChargePaise!: number;
  @Column({ name: 'night_surcharge_percent', ...decimal(5, 2) }) nightSurchargePercent!: number;
  @Column({ name: 'night_start', type: 'char', length: 5, nullable: true }) nightStart!:
    string | null;
  @Column({ name: 'night_end', type: 'char', length: 5, nullable: true }) nightEnd!: string | null;
  @Column({ name: 'tax_percent', ...decimal(5, 2) }) taxPercent!: number;
  @Column({ name: 'road_factor', ...decimal(4, 2) }) roadFactor!: number;
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true }) createdByUserId!:
    string | null;
  @Column({ name: 'activated_by_user_id', type: 'uuid', nullable: true })
  activatedByUserId!: string | null;
  @Column({ name: 'activated_at', type: 'timestamptz', nullable: true }) activatedAt!: Date | null;
  @Column({ name: 'retired_at', type: 'timestamptz', nullable: true }) retiredAt!: Date | null;
  /** Plans that share a label are one version of the rate card (D-16). */
  @Column({ name: 'version_label', type: 'varchar', length: 60, nullable: true })
  versionLabel!: string | null;
  @Column({ name: 'signoff_reference', type: 'varchar', length: 200, nullable: true })
  signoffReference!: string | null;
  @Column({ name: 'signed_off_by_user_id', type: 'uuid', nullable: true })
  signedOffByUserId!: string | null;
  @Column({ name: 'signed_off_at', type: 'timestamptz', nullable: true }) signedOffAt!: Date | null;
  @Column({ name: 'effective_from', type: 'date', nullable: true }) effectiveFrom!: string | null;
  /** True only for values the local demo seed made up; the screens say so. */
  @Column({ name: 'is_placeholder', type: 'boolean', default: false }) isPlaceholder!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

export type SettlementCycle = 'WEEKLY' | 'DAYS_AFTER_TRIP';

@Entity({ name: 'partner_agreements' })
export class PartnerAgreement {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organization_id', type: 'uuid' }) organizationId!: string;
  @Column({ name: 'platform_fee_percent', ...decimal(5, 2) }) platformFeePercent!: number;
  @Column({ name: 'platform_fee_fixed_paise', ...paise }) platformFeeFixedPaise!: number;
  @Column({ name: 'settlement_cycle', type: 'varchar', length: 20 })
  settlementCycle!: SettlementCycle;
  @Column({ name: 'settlement_delay_days', type: 'integer' }) settlementDelayDays!: number;
  @Column({ type: 'varchar', length: 16, default: 'ACTIVE' }) status!: 'ACTIVE' | 'RETIRED';
  @Column({ name: 'effective_from', type: 'date' }) effectiveFrom!: string;
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true }) createdByUserId!:
    string | null;
  @Column({ name: 'retired_at', type: 'timestamptz', nullable: true }) retiredAt!: Date | null;
  @Column({ name: 'is_placeholder', type: 'boolean', default: false }) isPlaceholder!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export type BillingStatus =
  'QUOTE_REQUIRED' | 'ESTIMATED' | 'AWAITING_INVOICE' | 'INVOICED' | 'NOT_BILLABLE';
export type PaymentStatus = 'UNPAID' | 'PART_PAID' | 'PAID' | 'ON_CREDIT' | 'REFUNDED';

@Entity({ name: 'booking_financials' })
export class BookingFinancials {
  @PrimaryColumn({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'billing_status', type: 'varchar', length: 20 }) billingStatus!: BillingStatus;
  @Column({ name: 'payment_status', type: 'varchar', length: 20, default: 'UNPAID' })
  paymentStatus!: PaymentStatus;
  @Column({ name: 'tariff_plan_id', type: 'uuid', nullable: true }) tariffPlanId!: string | null;
  @Column({ name: 'needs_review', type: 'boolean', default: false }) needsReview!: boolean;
  @Column({ name: 'review_reason', type: 'varchar', length: 300, nullable: true })
  reviewReason!: string | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

export type QuoteKind = 'ESTIMATE' | 'FINAL' | 'MANUAL';

@Entity({ name: 'fare_quotes' })
export class FareQuote {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ type: 'integer' }) version!: number;
  @Column({ type: 'varchar', length: 10 }) kind!: QuoteKind;
  @Column({ name: 'tariff_plan_id', type: 'uuid', nullable: true }) tariffPlanId!: string | null;
  @Column({ type: 'jsonb' }) inputs!: Record<string, unknown>;
  @Column({ type: 'jsonb' }) lines!: FareLine[];
  @Column({ name: 'taxable_paise', ...paise }) taxablePaise!: number;
  @Column({ name: 'tax_paise', ...paise }) taxPaise!: number;
  @Column({ name: 'pass_through_paise', ...paise }) passThroughPaise!: number;
  @Column({ name: 'rounding_paise', ...paise }) roundingPaise!: number;
  @Column({ name: 'total_paise', ...paise }) totalPaise!: number;
  @Column({ type: 'char', length: 3, default: 'INR' }) currency!: string;
  @Column({ type: 'varchar', length: 300, nullable: true }) reason!: string | null;
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true }) createdByUserId!:
    string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export type AdjustmentStatus = 'PROPOSED' | 'APPROVED' | 'REJECTED';

@Entity({ name: 'fare_adjustments' })
export class FareAdjustment {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ type: 'varchar', length: 20 }) kind!: AdjustmentKind;
  @Column({ name: 'amount_paise', ...paise }) amountPaise!: number;
  @Column({ type: 'varchar', length: 300 }) reason!: string;
  @Column({ type: 'varchar', length: 16 }) status!: AdjustmentStatus;
  @Column({ name: 'proposed_by_user_id', type: 'uuid', nullable: true }) proposedByUserId!:
    string | null;
  @Column({ name: 'decided_by_user_id', type: 'uuid', nullable: true }) decidedByUserId!:
    string | null;
  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true }) decidedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ name: 'invoices' })
export class Invoice {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'varchar', length: 24 }) number!: string;
  @Column({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'quote_id', type: 'uuid' }) quoteId!: string;
  @Column({ name: 'payer_type', type: 'varchar', length: 16 }) payerType!: 'PATIENT' | 'HOSPITAL';
  @Column({ name: 'hospital_organization_id', type: 'uuid', nullable: true })
  hospitalOrganizationId!: string | null;
  @Column({ name: 'partner_organization_id', type: 'uuid', nullable: true })
  partnerOrganizationId!: string | null;
  @Column({ name: 'taxable_paise', ...paise }) taxablePaise!: number;
  @Column({ name: 'tax_paise', ...paise }) taxPaise!: number;
  @Column({ name: 'pass_through_paise', ...paise }) passThroughPaise!: number;
  @Column({ name: 'total_paise', ...paise }) totalPaise!: number;
  @Column({ type: 'char', length: 3, default: 'INR' }) currency!: string;
  @Column({ name: 'issued_by_user_id', type: 'uuid', nullable: true }) issuedByUserId!:
    string | null;
  @CreateDateColumn({ name: 'issued_at', type: 'timestamptz' }) issuedAt!: Date;
}

export type PaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'GATEWAY';
/** AUTHORISED = the gateway holds the money and staff may capture it (D-18). */
export type PaymentRecordStatus = 'AUTHORISED' | 'SUCCEEDED' | 'FAILED';

@Entity({ name: 'payments' })
export class Payment {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'invoice_id', type: 'uuid', nullable: true }) invoiceId!: string | null;
  @Column({ type: 'varchar', length: 20 }) method!: PaymentMethod;
  @Column({ name: 'collected_by', type: 'varchar', length: 10, nullable: true })
  collectedBy!: 'CREW' | 'PLATFORM' | null;
  @Column({ type: 'varchar', length: 30 }) provider!: string;
  @Column({ name: 'provider_reference', type: 'varchar', length: 100, nullable: true })
  providerReference!: string | null;
  @Column({ name: 'amount_paise', ...paise }) amountPaise!: number;
  @Column({ name: 'refunded_paise', ...paise, default: 0 }) refundedPaise!: number;
  @Column({ type: 'varchar', length: 16 }) status!: PaymentRecordStatus;
  @Column({ name: 'recorded_by_user_id', type: 'uuid', nullable: true }) recordedByUserId!:
    string | null;
  @Column({ name: 'captured_at', type: 'timestamptz', nullable: true }) capturedAt!: Date | null;
  @Column({ name: 'failure_reason', type: 'varchar', length: 200, nullable: true })
  failureReason!: string | null;
  @Column({ name: 'retry_link_sent_at', type: 'timestamptz', nullable: true })
  retryLinkSentAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ name: 'refunds' })
export class Refund {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'payment_id', type: 'uuid' }) paymentId!: string;
  @Column({ name: 'amount_paise', ...paise }) amountPaise!: number;
  @Column({ type: 'varchar', length: 300 }) reason!: string;
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true }) createdByUserId!:
    string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export type LedgerAccount =
  'CUSTOMER_RECEIVABLE' | 'PLATFORM_REVENUE' | 'PARTNER_PAYABLE' | 'TAX_PAYABLE' | 'CASH_AND_BANK';

@Entity({ name: 'ledger_entries' })
export class LedgerEntry {
  @PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' }) id!: string;
  @Column({ name: 'booking_id', type: 'uuid', nullable: true }) bookingId!: string | null;
  @Column({ name: 'invoice_id', type: 'uuid', nullable: true }) invoiceId!: string | null;
  @Column({ name: 'payment_id', type: 'uuid', nullable: true }) paymentId!: string | null;
  @Column({ name: 'refund_id', type: 'uuid', nullable: true }) refundId!: string | null;
  @Column({ name: 'organization_id', type: 'uuid', nullable: true }) organizationId!: string | null;
  @Column({ name: 'adjustment_id', type: 'uuid', nullable: true }) adjustmentId!: string | null;
  @Column({ type: 'varchar', length: 30 }) account!: LedgerAccount;
  @Column({ name: 'amount_paise', ...paise }) amountPaise!: number;
  @Column({ name: 'entry_type', type: 'varchar', length: 30 }) entryType!: string;
  @CreateDateColumn({ name: 'occurred_at', type: 'timestamptz' }) occurredAt!: Date;
}

export type SettlementStatus = 'DRAFT' | 'APPROVED' | 'PAID';

@Entity({ name: 'settlement_batches' })
export class SettlementBatch {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organization_id', type: 'uuid' }) organizationId!: string;
  @Column({ name: 'cutoff_date', type: 'date' }) cutoffDate!: string;
  @Column({ type: 'varchar', length: 16, default: 'DRAFT' }) status!: SettlementStatus;
  @Column({ name: 'total_payable_paise', ...paise }) totalPayablePaise!: number;
  @Column({ name: 'entry_count', type: 'integer' }) entryCount!: number;
  @Column({ name: 'payout_reference', type: 'varchar', length: 100, nullable: true })
  payoutReference!: string | null;
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true }) createdByUserId!:
    string | null;
  @Column({ name: 'approved_by_user_id', type: 'uuid', nullable: true })
  approvedByUserId!: string | null;
  @Column({ name: 'paid_by_user_id', type: 'uuid', nullable: true }) paidByUserId!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true }) approvedAt!: Date | null;
  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true }) paidAt!: Date | null;
  @Column({ name: 'cycle_id', type: 'uuid', nullable: true }) cycleId!: string | null;
  @Column({ type: 'boolean', default: false }) held!: boolean;
  @Column({ name: 'hold_reason', type: 'varchar', length: 500, nullable: true })
  holdReason!: string | null;
  @Column({ name: 'adjustment_paise', ...paise, default: 0 }) adjustmentPaise!: number;
}

export type PayoutCycleStatus = 'OPEN' | 'CALCULATED' | 'APPROVED' | 'PAID';

@Entity({ name: 'settlement_cycles' })
export class PayoutCycle {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'period_start', type: 'date' }) periodStart!: string;
  @Column({ name: 'period_end', type: 'date' }) periodEnd!: string;
  @Column({ name: 'payout_date', type: 'date' }) payoutDate!: string;
  @Column({ type: 'varchar', length: 16, default: 'OPEN' }) status!: PayoutCycleStatus;
  @Column({ name: 'created_by_user_id', type: 'uuid' }) createdByUserId!: string;
  @Column({ name: 'calculated_by_user_id', type: 'uuid', nullable: true })
  calculatedByUserId!: string | null;
  @Column({ name: 'approved_by_user_id', type: 'uuid', nullable: true })
  approvedByUserId!: string | null;
  @Column({ name: 'paid_by_user_id', type: 'uuid', nullable: true }) paidByUserId!: string | null;
  @Column({ name: 'bank_reference', type: 'varchar', length: 100, nullable: true })
  bankReference!: string | null;
  @Column({ name: 'bank_adapter', type: 'varchar', length: 40, nullable: true })
  bankAdapter!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'calculated_at', type: 'timestamptz', nullable: true })
  calculatedAt!: Date | null;
  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true }) approvedAt!: Date | null;
  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true }) paidAt!: Date | null;
}

@Entity({ name: 'settlement_adjustments' })
export class SettlementAdjustment {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'batch_id', type: 'uuid' }) batchId!: string;
  @Column({ name: 'amount_paise', ...paise }) amountPaise!: number;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ name: 'created_by_user_id', type: 'uuid' }) createdByUserId!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ name: 'recon_imports' })
export class ReconImport {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'file_name', type: 'varchar', length: 200 }) fileName!: string;
  @Column({ type: 'char', length: 64 }) sha256!: string;
  @Column({ name: 'row_count', type: 'integer' }) rowCount!: number;
  @Column({ name: 'matched_count', type: 'integer' }) matchedCount!: number;
  @Column({ name: 'exception_count', type: 'integer' }) exceptionCount!: number;
  @Column({ name: 'imported_by_user_id', type: 'uuid' }) importedByUserId!: string;
  @CreateDateColumn({ name: 'imported_at', type: 'timestamptz' }) importedAt!: Date;
}

export type ReconExceptionKind = 'UNKNOWN_REFERENCE' | 'AMOUNT_MISMATCH' | 'NOT_CAPTURED';

@Entity({ name: 'recon_exceptions' })
export class ReconException {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'import_id', type: 'uuid' }) importId!: string;
  @Column({ type: 'varchar', length: 24 }) kind!: ReconExceptionKind;
  @Column({ name: 'provider_reference', type: 'varchar', length: 100 }) providerReference!: string;
  @Column({ name: 'booking_id', type: 'uuid', nullable: true }) bookingId!: string | null;
  @Column({ name: 'file_amount_paise', ...paise }) fileAmountPaise!: number;
  @Column({ name: 'payment_amount_paise', ...paise, nullable: true }) paymentAmountPaise!:
    number | null;
  @Column({ type: 'varchar', length: 300 }) details!: string;
  @Column({ type: 'varchar', length: 12, default: 'OPEN' }) status!: 'OPEN' | 'RESOLVED';
  @Column({ name: 'resolution_action', type: 'varchar', length: 30, nullable: true })
  resolutionAction!: string | null;
  @Column({ name: 'resolution_reason', type: 'varchar', length: 500, nullable: true })
  resolutionReason!: string | null;
  @Column({ name: 'resolution_adjustment_id', type: 'uuid', nullable: true })
  resolutionAdjustmentId!: string | null;
  @Column({ name: 'resolved_by_user_id', type: 'uuid', nullable: true })
  resolvedByUserId!: string | null;
  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true }) resolvedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ name: 'credit_notes' })
export class CreditNote {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'varchar', length: 24 }) number!: string;
  @Column({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'invoice_id', type: 'uuid' }) invoiceId!: string;
  @Column({ name: 'refund_id', type: 'uuid', nullable: true }) refundId!: string | null;
  @Column({ name: 'amount_paise', ...paise }) amountPaise!: number;
  @Column({ type: 'varchar', length: 300 }) reason!: string;
  @Column({ name: 'issued_by_user_id', type: 'uuid', nullable: true }) issuedByUserId!:
    string | null;
  @CreateDateColumn({ name: 'issued_at', type: 'timestamptz' }) issuedAt!: Date;
}

export type HospitalInvoiceStatus = 'DRAFT' | 'ISSUED' | 'PAID';

@Entity({ name: 'hospital_invoices' })
export class HospitalInvoice {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'varchar', length: 24, nullable: true }) number!: string | null;
  @Column({ name: 'hospital_organization_id', type: 'uuid' }) hospitalOrganizationId!: string;
  @Column({ name: 'period_start', type: 'date' }) periodStart!: string;
  @Column({ name: 'period_end', type: 'date' }) periodEnd!: string;
  @Column({ type: 'varchar', length: 10, default: 'DRAFT' }) status!: HospitalInvoiceStatus;
  @Column({ name: 'total_paise', ...paise }) totalPaise!: number;
  @Column({ name: 'paid_reference', type: 'varchar', length: 100, nullable: true })
  paidReference!: string | null;
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true }) createdByUserId!:
    string | null;
  @Column({ name: 'issued_by_user_id', type: 'uuid', nullable: true }) issuedByUserId!:
    string | null;
  @Column({ name: 'issued_at', type: 'timestamptz', nullable: true }) issuedAt!: Date | null;
  @Column({ name: 'paid_by_user_id', type: 'uuid', nullable: true }) paidByUserId!: string | null;
  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true }) paidAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ name: 'hospital_invoice_lines' })
export class HospitalInvoiceLine {
  @PrimaryColumn({ name: 'hospital_invoice_id', type: 'uuid' }) hospitalInvoiceId!: string;
  @PrimaryColumn({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'invoice_id', type: 'uuid' }) invoiceId!: string;
  @Column({ name: 'amount_paise', ...paise }) amountPaise!: number;
}

export type LedgerAdjustmentStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface LedgerAdjustmentLine {
  account: LedgerAccount;
  amountPaise: number;
  organizationId: string | null;
}

@Entity({ name: 'ledger_adjustments' })
export class LedgerAdjustment {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'booking_id', type: 'uuid', nullable: true }) bookingId!: string | null;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ type: 'jsonb' }) lines!: LedgerAdjustmentLine[];
  @Column({ type: 'varchar', length: 10, default: 'PENDING' }) status!: LedgerAdjustmentStatus;
  @Column({ name: 'created_by', type: 'uuid' }) createdBy!: string;
  @Column({ name: 'approved_by', type: 'uuid', nullable: true }) approvedBy!: string | null;
  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true }) decidedAt!: Date | null;
  @Column({ name: 'decision_reason', type: 'varchar', length: 500, nullable: true })
  decisionReason!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export const BILLING_ENTITIES = [
  TariffPlan,
  PartnerAgreement,
  BookingFinancials,
  FareQuote,
  FareAdjustment,
  Invoice,
  Payment,
  Refund,
  LedgerEntry,
  SettlementBatch,
  CreditNote,
  HospitalInvoice,
  HospitalInvoiceLine,
  LedgerAdjustment,
  PayoutCycle,
  SettlementAdjustment,
  ReconImport,
  ReconException,
];
