import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PageQuery } from '../../iam/iam.dto';
import { RESOLUTION_ACTIONS } from '../reconciliation-rules';
import { AdjustmentLineDto } from './finance-console.dto';

const trim = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

// --- Requests -------------------------------------------------------------------------------

export class ImportGatewayFileDto {
  @ApiProperty({ example: 'gateway_settlement_2026-12-02.csv' })
  @trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  fileName!: string;

  @ApiProperty({
    description:
      'The text of the CSV file (header provider_reference,amount_paise,settled_on). At most 1 MB and 5,000 rows.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1_100_000)
  content!: string;
}

export class ExceptionListQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['OPEN', 'RESOLVED'] })
  @IsOptional()
  @IsIn(['OPEN', 'RESOLVED'])
  status?: string;
}

export class ResolveExceptionDto {
  @ApiProperty({
    enum: RESOLUTION_ACTIONS,
    description:
      'Unknown reference: LINK_TO_BOOKING, ESCALATE_TO_GATEWAY, ACKNOWLEDGE. Amount mismatch or not captured: DISPUTE_WITH_GATEWAY, ADJUST_LEDGER, ACKNOWLEDGE.',
  })
  @IsIn(RESOLUTION_ACTIONS)
  action!: string;

  @ApiProperty({ description: 'Why. Required; audited.' })
  @trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({
    description: 'For LINK_TO_BOOKING: the booking reference, for example FDM00001.',
  })
  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(12)
  bookingReference?: string;

  @ApiPropertyOptional({
    type: [AdjustmentLineDto],
    description:
      'For ADJUST_LEDGER: at least two balanced lines. They become a ledger adjustment (second approver when maker-checker is on).',
  })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => AdjustmentLineDto)
  @ArrayMinSize(2)
  @ArrayMaxSize(20)
  lines?: AdjustmentLineDto[];
}

// --- Responses ------------------------------------------------------------------------------

export class ReconImportResponse {
  @ApiProperty() id!: string;
  @ApiProperty() fileName!: string;
  @ApiProperty() rowCount!: number;
  @ApiProperty() matchedCount!: number;
  @ApiProperty() exceptionCount!: number;
  @ApiProperty({ description: 'Exceptions of this file that are still open.' })
  openExceptions!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Display name of the person who imported it; null when they have none.',
  })
  importedBy!: string | null;
  @ApiProperty() importedAt!: string;
}

export class ReconImportPage {
  @ApiProperty({ type: [ReconImportResponse] }) items!: ReconImportResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class ReconExceptionResponse {
  @ApiProperty() id!: string;
  @ApiProperty() importId!: string;
  @ApiProperty() importFileName!: string;
  @ApiProperty({
    example: 'AMOUNT_MISMATCH',
    description: 'UNKNOWN_REFERENCE, AMOUNT_MISMATCH or NOT_CAPTURED.',
  })
  kind!: string;
  @ApiProperty() providerReference!: string;
  @ApiProperty({ type: String, nullable: true }) bookingId!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Booking reference, a link target for F-04.2.',
  })
  bookingReference!: string | null;
  @ApiProperty({ description: 'What the gateway file says, in paise.' }) fileAmountPaise!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'What this system has, in paise.' })
  paymentAmountPaise!: number | null;
  @ApiProperty() details!: string;
  @ApiProperty({ example: 'OPEN', description: 'OPEN or RESOLVED.' }) status!: string;
  @ApiProperty({ type: [String], description: 'The resolutions that fit this exception.' })
  allowedActions!: string[];
  @ApiProperty({ type: String, nullable: true }) resolutionAction!: string | null;
  @ApiProperty({ type: String, nullable: true }) resolutionReason!: string | null;
  @ApiProperty({ type: String, nullable: true }) resolutionAdjustmentId!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Display name of the resolver.' })
  resolvedBy!: string | null;
  @ApiProperty({ type: String, nullable: true }) resolvedAt!: string | null;
  @ApiProperty() createdAt!: string;
}

export class ReconExceptionPage {
  @ApiProperty({ type: [ReconExceptionResponse] }) items!: ReconExceptionResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty({ description: 'Open exceptions across every file.' }) open!: number;
}

export class ImportResultResponse {
  @ApiProperty({ type: ReconImportResponse }) import!: ReconImportResponse;
  @ApiProperty({ type: [ReconExceptionResponse] }) exceptions!: ReconExceptionResponse[];
}

export class ResolveResultResponse {
  @ApiProperty({ type: ReconExceptionResponse }) exception!: ReconExceptionResponse;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'For ADJUST_LEDGER: PENDING (waits for a second person on F-06) or POSTED. Otherwise null.',
  })
  adjustmentOutcome!: string | null;
}

// --- Invoices vs payments vs ledger (E5.13) --------------------------------------------------

export class ReconciliationInvoiceRow {
  @ApiProperty({ example: 'BN/2026-27/000001' }) invoiceNumber!: string;
  @ApiProperty() bookingId!: string;
  @ApiProperty({ description: 'Invoice total in paise.' }) totalPaise!: number;
  @ApiProperty({ description: 'Captured payments less refunds, in paise.' }) paidPaise!: number;
  @ApiProperty({ description: 'What the ledger says is still receivable, in paise.' })
  receivablePaise!: number;
  @ApiProperty({ example: 'PAID' }) paymentStatus!: string;
  @ApiProperty({ type: [String], description: 'Empty when the three records agree.' })
  issues!: string[];
}

export class ReconciliationSummaryResponse {
  @ApiProperty({ description: 'True when the debit side of the ledger equals the credit side.' })
  ledgerBalanced!: boolean;
  @ApiProperty({ type: [ReconciliationInvoiceRow] }) invoices!: ReconciliationInvoiceRow[];
}
