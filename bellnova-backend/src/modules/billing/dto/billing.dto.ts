import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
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

const MAX_PAISE = 100_000_000_00; // ₹10 crore: a sanity ceiling for any single amount
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class PointDto {
  @ApiProperty() @IsNumber() @IsLatitude() lat!: number;
  @ApiProperty() @IsNumber() @IsLongitude() lng!: number;
}

export class EstimateDto {
  @ApiProperty({ example: 'BLS' }) @Matches(/^[A-Z_]{2,40}$/) serviceCategory!: string;
  @ApiProperty({ type: PointDto }) @ValidateNested() @Type(() => PointDto) pickup!: PointDto;
  @ApiProperty({ type: PointDto }) @ValidateNested() @Type(() => PointDto) destination!: PointDto;
}

/** All amounts in integer paise; all values entered by finance (none are pre-filled). */
export class TariffDto {
  @ApiProperty({ example: 'BLS standard 2027' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({
    example: 'FY2027-v1',
    description: 'Plans that share a label are one version of the rate card',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  versionLabel?: string;

  @ApiProperty({ example: 'BLS' }) @Matches(/^[A-Z_]{2,40}$/) serviceCategory!: string;

  @ApiPropertyOptional({ enum: ['PATIENT', 'HOSPITAL'], description: 'Omit for all channels' })
  @IsOptional()
  @IsIn(['PATIENT', 'HOSPITAL'])
  channel?: 'PATIENT' | 'HOSPITAL';

  @ApiPropertyOptional({ description: 'Hospital contract plan (replaces the standard tariff)' })
  @IsOptional()
  @IsUUID()
  hospitalOrganizationId?: string;

  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PAISE) baseFarePaise!: number;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10000) includedKm!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PAISE) perKmPaise!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(1440) waitingFreeMinutes!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PAISE) waitingPerMinutePaise!: number;
  @ApiProperty({ example: 1 })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(99)
  categoryMultiplier!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PAISE) crewEquipmentChargePaise!: number;
  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(500)
  nightSurchargePercent!: number;
  @ApiPropertyOptional({ example: '22:00' }) @IsOptional() @Matches(HHMM) nightStart?: string;
  @ApiPropertyOptional({ example: '06:00' }) @IsOptional() @Matches(HHMM) nightEnd?: string;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) taxPercent!: number;
  @ApiProperty({ example: 1.3 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(5)
  roadFactor!: number;
}

export class AgreementDto {
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) platformFeePercent!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_PAISE) platformFeeFixedPaise!: number;
  @ApiProperty({ enum: ['WEEKLY', 'DAYS_AFTER_TRIP'] })
  @IsIn(['WEEKLY', 'DAYS_AFTER_TRIP'])
  settlementCycle!: 'WEEKLY' | 'DAYS_AFTER_TRIP';
  @ApiProperty({ description: 'N for T+N (DAYS_AFTER_TRIP); 0 for WEEKLY' })
  @IsInt()
  @Min(0)
  @Max(90)
  settlementDelayDays!: number;
  @ApiProperty({ example: '2026-12-01' }) @Matches(DATE_ONLY) effectiveFrom!: string;
}

export class CrewAdjustmentDto {
  @ApiProperty({ enum: ['TOLL', 'PARKING', 'ADDITIONAL_CHARGE'] })
  @IsIn(['TOLL', 'PARKING', 'ADDITIONAL_CHARGE'])
  kind!: 'TOLL' | 'PARKING' | 'ADDITIONAL_CHARGE';

  @ApiProperty() @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  @ApiProperty({ example: 'ORR toll plaza' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

export class FinanceAdjustmentDto {
  @ApiProperty({ enum: ['TOLL', 'PARKING', 'DISCOUNT', 'CORRECTION'] })
  @IsIn(['TOLL', 'PARKING', 'DISCOUNT', 'CORRECTION'])
  kind!: 'TOLL' | 'PARKING' | 'DISCOUNT' | 'CORRECTION';

  @ApiProperty({ description: 'Negative for discounts; corrections may be either sign' })
  @IsInt()
  @Min(-MAX_PAISE)
  @Max(MAX_PAISE)
  amountPaise!: number;

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(300) reason!: string;
}

export class AdjustmentDecisionDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
}

export class ManualQuoteDto {
  @ApiProperty({ description: 'Taxable fare before tax, in paise' })
  @IsInt()
  @Min(0)
  @Max(MAX_PAISE)
  taxablePaise!: number;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) taxPercent!: number;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(300) reason!: string;
}

export class RecordPaymentDto {
  @ApiProperty({ enum: ['CASH', 'BANK_TRANSFER'] }) @IsIn(['CASH', 'BANK_TRANSFER']) method!:
    'CASH' | 'BANK_TRANSFER';
  @ApiProperty() @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;

  @ApiPropertyOptional({ description: 'Required for BANK_TRANSFER' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9/._-]{4,100}$/)
  reference?: string;

  @ApiPropertyOptional({ enum: ['CREW', 'PLATFORM'], description: 'Required for CASH' })
  @IsOptional()
  @IsIn(['CREW', 'PLATFORM'])
  collectedBy?: 'CREW' | 'PLATFORM';
}

export class CrewCashDto {
  @ApiProperty() @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
}

export class RefundDto {
  @ApiProperty() @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  @ApiProperty({ description: 'Why. Required; recorded in the audit log and on the credit note.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

export class SettlementDto {
  @ApiProperty({ example: '2026-12-07' }) @Matches(DATE_ONLY) cutoffDate!: string;
}

export class PayoutDto {
  @ApiProperty({ example: 'UTR123456789' })
  @Matches(/^[A-Za-z0-9/._-]{4,100}$/)
  payoutReference!: string;

  @ApiPropertyOptional({ description: 'A note recorded in the audit log.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class ReconciliationQuery {
  // Explicit: Boolean('false') would be true.
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  onlyExceptions?: boolean;
}
