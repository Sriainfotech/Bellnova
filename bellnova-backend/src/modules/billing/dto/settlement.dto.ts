import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageQuery } from '../../iam/iam.dto';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAISE = 100_000_000_00;
export const CYCLE_STATUS_FILTERS = ['OPEN', 'CALCULATED', 'APPROVED', 'PAID'];

const trim = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

// --- Requests -------------------------------------------------------------------------------

export class OpenCycleDto {
  @ApiProperty({ example: '2026-11-01', description: 'First day of the period (inclusive).' })
  @Matches(DATE_ONLY)
  periodStart!: string;

  @ApiProperty({
    example: '2026-11-30',
    description: 'Last day of the period (inclusive). Not in the future.',
  })
  @Matches(DATE_ONLY)
  periodEnd!: string;

  @ApiProperty({
    example: '2026-12-02',
    description: 'The day finance intends to pay. Chosen by finance; there is no default.',
  })
  @Matches(DATE_ONLY)
  payoutDate!: string;
}

export class CycleListQuery extends PageQuery {
  @ApiPropertyOptional({ enum: CYCLE_STATUS_FILTERS })
  @IsOptional()
  @IsIn(CYCLE_STATUS_FILTERS)
  status?: string;
}

export class HoldBatchDto {
  @ApiProperty({ description: 'true puts the batch on hold, false releases it.' })
  @IsBoolean()
  held!: boolean;

  @ApiProperty({ description: 'Why. Required for a hold and for a release; audited.' })
  @trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class BatchAdjustmentDto {
  @ApiProperty({
    description:
      'Signed whole paise, never zero. Positive pays the partner more, negative pays less. Posted to the ledger when the batch is approved.',
    example: -2500,
  })
  @Type(() => Number)
  @IsInt()
  @Min(-MAX_PAISE)
  @Max(MAX_PAISE)
  amountPaise!: number;

  @ApiProperty({ description: 'Why. Required; audited.' })
  @trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

// --- Responses ------------------------------------------------------------------------------

export class SettlementAdjustmentRow {
  @ApiProperty() id!: string;
  @ApiProperty() batchId!: string;
  @ApiProperty({ description: 'Signed whole paise.' }) amountPaise!: number;
  @ApiProperty() reason!: string;
  @ApiProperty() createdAt!: string;
}

export class SettlementBatchLine {
  @ApiProperty() id!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty({ description: 'The partner organisation name.' }) organizationName!: string;
  @ApiProperty({ example: '2026-11-30' }) cutoffDate!: string;
  @ApiProperty({ example: 'DRAFT', description: 'DRAFT, APPROVED or PAID.' }) status!: string;
  @ApiProperty() entryCount!: number;
  @ApiProperty({ description: 'Sum of the settled partner-payable entries, in paise.' })
  totalPayablePaise!: number;
  @ApiProperty({ description: 'Signed sum of the adjustments, in paise.' })
  adjustmentPaise!: number;
  @ApiProperty({ description: 'What is paid: total plus adjustments, in paise.' })
  payoutPaise!: number;
  @ApiProperty() held!: boolean;
  @ApiProperty({ type: String, nullable: true }) holdReason!: string | null;
  @ApiProperty({ type: String, nullable: true }) payoutReference!: string | null;
  @ApiProperty({ type: [SettlementAdjustmentRow] }) adjustments!: SettlementAdjustmentRow[];
}

export class SettlementCycleSummary {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '2026-11-01' }) periodStart!: string;
  @ApiProperty({ example: '2026-11-30' }) periodEnd!: string;
  @ApiProperty({ example: '2026-12-02' }) payoutDate!: string;
  @ApiProperty({ example: 'OPEN', description: 'OPEN, CALCULATED, APPROVED or PAID.' })
  status!: string;
  @ApiProperty() batchCount!: number;
  @ApiProperty() heldCount!: number;
  @ApiProperty() totalPayablePaise!: number;
  @ApiProperty() adjustmentPaise!: number;
  @ApiProperty() payoutPaise!: number;
  @ApiProperty({ type: String, nullable: true }) calculatedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) approvedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) paidAt!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The payout file reference from the bank adapter.',
  })
  bankReference!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Which payout adapter paid it.' })
  bankAdapter!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Who calculated it (display name).' })
  calculatedBy!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Who approved it (display name).' })
  approvedBy!: string | null;
}

export class SettlementCycleDetail extends SettlementCycleSummary {
  @ApiProperty({ type: [SettlementBatchLine] }) batches!: SettlementBatchLine[];
  @ApiProperty({
    example: 'mock',
    description:
      'The payout adapter now configured: mock (development), live, or not_configured. A mock moves no money.',
  })
  payoutAdapterMode!: string;
}

export class SettlementCyclePage {
  @ApiProperty({ type: [SettlementCycleSummary] }) items!: SettlementCycleSummary[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class SkippedPartner {
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ description: 'Why no batch was made for this partner.' }) reason!: string;
}

export class CalculateCycleResponse {
  @ApiProperty({ type: SettlementCycleDetail }) cycle!: SettlementCycleDetail;
  @ApiProperty({ description: 'Batches created by this call (0 when it was repeated).' })
  createdBatches!: number;
  @ApiProperty({ type: [SkippedPartner] }) skipped!: SkippedPartner[];
}

// --- Partner statement (E5.11 for finance, E5.12 for the Fleet Portal) -----------------------

export class StatementEntry {
  @ApiProperty({ description: 'Ledger entry id.' }) entryId!: string;
  @ApiProperty({ type: String, nullable: true }) bookingId!: string | null;
  @ApiProperty({ description: 'Signed whole paise.' }) amountPaise!: number;
  @ApiProperty({ example: 'INVOICE' }) type!: string;
  @ApiProperty() at!: string;
}

export class StatementBatch {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '2026-11-30' }) cutoffDate!: string;
  @ApiProperty({ example: 'PAID', description: 'DRAFT, APPROVED or PAID.' }) status!: string;
  @ApiProperty() totalPayablePaise!: number;
  @ApiProperty() entryCount!: number;
  @ApiProperty({ type: String, nullable: true }) payoutReference!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: String, nullable: true }) paidAt!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Added in Phase 5.' })
  cycleId!: string | null;
  @ApiProperty({ description: 'Added in Phase 5. A held batch is not paid until it is released.' })
  held!: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'Added in Phase 5.' })
  holdReason!: string | null;
  @ApiProperty({ description: 'Added in Phase 5. Signed whole paise.' }) adjustmentPaise!: number;
  @ApiProperty({ description: 'Added in Phase 5. Total plus adjustments, in paise.' })
  payoutPaise!: number;
}

export class StatementCycle {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '2026-11-01' }) periodStart!: string;
  @ApiProperty({ example: '2026-11-30' }) periodEnd!: string;
  @ApiProperty({ example: '2026-12-02' }) payoutDate!: string;
  @ApiProperty({ example: 'PAID' }) status!: string;
  @ApiProperty({ type: String, nullable: true }) bankReference!: string | null;
}

export class StatementAdjustment {
  @ApiProperty() id!: string;
  @ApiProperty() batchId!: string;
  @ApiProperty({ description: 'Signed whole paise.' }) amountPaise!: number;
  @ApiProperty() reason!: string;
  @ApiProperty() createdAt!: string;
}

export class SettlementStatementResponse {
  @ApiProperty() organizationId!: string;
  @ApiProperty({ description: 'What the ledger says is owed to the partner, in paise.' })
  balancePaise!: number;
  @ApiProperty({ type: [StatementEntry] }) unsettled!: StatementEntry[];
  @ApiProperty({ type: [StatementBatch] }) batches!: StatementBatch[];
  @ApiProperty({ type: [StatementCycle], description: 'Added in Phase 5.' })
  cycles!: StatementCycle[];
  @ApiProperty({ type: [StatementAdjustment], description: 'Added in Phase 5.' })
  adjustments!: StatementAdjustment[];
}
