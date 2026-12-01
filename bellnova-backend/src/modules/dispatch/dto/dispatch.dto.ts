import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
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
import { E164_MESSAGE, E164_PATTERN } from '../../users/phone';

export class PlaceDto {
  @ApiProperty({ example: 17.385 }) @IsNumber() @IsLatitude() lat!: number;
  @ApiProperty({ example: 78.4867 }) @IsNumber() @IsLongitude() lng!: number;

  @ApiProperty({ example: 'Example Street, Hyderabad' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  address!: string;

  @ApiPropertyOptional({ example: 'Opposite the bus stop' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  landmark?: string;
}

export class CreateBookingDto {
  @ApiProperty({ example: 'BLS' })
  @Matches(/^[A-Z_]{2,40}$/)
  serviceCategory!: string;

  @ApiProperty({ type: PlaceDto })
  @ValidateNested()
  @Type(() => PlaceDto)
  pickup!: PlaceDto;

  @ApiProperty({ type: PlaceDto })
  @ValidateNested()
  @Type(() => PlaceDto)
  destination!: PlaceDto;

  @ApiProperty({ example: '+919876543210', description: 'Contact at pickup' })
  @Matches(E164_PATTERN, { message: E164_MESSAGE })
  contactPhone!: string;

  @ApiPropertyOptional({ example: 'A. Patient' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  patientName?: string;

  @ApiPropertyOptional({ example: 'Wheelchair user; needs stretcher' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  mobilityNeeds?: string;

  @ApiPropertyOptional({
    example: 'Oxygen requested',
    description: 'Operational notes only; do not enter diagnoses',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class HospitalCreateBookingDto extends CreateBookingDto {
  @ApiPropertyOptional({ example: 'DIS-2026-1182', description: 'Authorised hospital reference' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9/ ._-]{1,64}$/)
  hospitalReference?: string;
}

export class CancelBookingDto {
  @ApiProperty({ example: 'PATIENT_REQUEST', description: 'See GET /bookings/reference-data' })
  @Matches(/^[A-Z_]{2,40}$/)
  reasonCode!: string;

  @ApiPropertyOptional({ description: 'Required when reasonCode is OTHER' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ReasonDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class OverrideDto extends ReasonDto {
  @ApiProperty() @IsUUID() vehicleId!: string;
}

export class StartShiftDto {
  @ApiProperty() @IsUUID() vehicleId!: string;
}

export const NETWORK_TYPES = ['WIFI', '5G', '4G', '3G', '2G', 'NONE', 'UNKNOWN'] as const;

export class HeartbeatDto {
  @ApiProperty() @IsNumber() @IsLatitude() lat!: number;
  @ApiProperty() @IsNumber() @IsLongitude() lng!: number;

  @ApiPropertyOptional({ description: 'GPS accuracy in metres' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  accuracyM?: number;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100) batteryPercent?: number;

  @ApiPropertyOptional({ enum: NETWORK_TYPES })
  @IsOptional()
  @IsIn(NETWORK_TYPES)
  networkType?: string;

  @ApiProperty({ description: 'When the fix was taken on the device (ISO 8601)' })
  @IsISO8601({ strict: true })
  recordedAt!: string;
}

export class DeclineOfferDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export const CREW_SETTABLE_STATUSES = [
  'EN_ROUTE',
  'ARRIVED',
  'ON_TRIP',
  'AT_DESTINATION',
  'COMPLETED',
] as const;

export class CrewStatusDto {
  @ApiProperty({ enum: CREW_SETTABLE_STATUSES })
  @IsIn(CREW_SETTABLE_STATUSES)
  status!: (typeof CREW_SETTABLE_STATUSES)[number];
}

export class QueueQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 500, default: 100, description: 'Page size' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  @ApiPropertyOptional({ minimum: 0, default: 0, description: 'Rows to skip (oldest first)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @ApiPropertyOptional({
    enum: ['EMERGENCY', 'SCHEDULED', 'HOSPITAL', 'UNFULFILLED', 'DELAYED'],
    description: 'Only bookings in this segment (decided by the backend)',
  })
  @IsOptional()
  @IsIn(['EMERGENCY', 'SCHEDULED', 'HOSPITAL', 'UNFULFILLED', 'DELAYED'])
  segment?: string;
}
