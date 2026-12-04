import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { SUBJECT_TYPES, type SubjectType } from '../fleet.entities';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'must be a date in YYYY-MM-DD format';

// --- Partner profile -------------------------------------------------------------

export class PartnerProfileDto {
  @ApiProperty({ example: 'Example Ambulance Services Pvt Ltd' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  legalName!: string;

  @ApiProperty({ example: 'Plot 1, Example Road, Hyderabad 500001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  registeredAddress!: string;

  @ApiProperty({ example: 'Hyderabad' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  operatingCity!: string;
}

// --- Vehicles --------------------------------------------------------------------

export class CreateVehicleDto {
  @ApiProperty({ example: 'TS09AB1234', description: 'Spaces and hyphens are removed' })
  @IsString()
  @MaxLength(30)
  registrationNumber!: string;

  @ApiProperty({ example: 'BLS', description: 'Service category code from the catalogue' })
  @Matches(/^[A-Z_]{2,40}$/)
  serviceCategory!: string;

  @ApiPropertyOptional({ example: 'Force' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  make?: string;

  @ApiPropertyOptional({ example: 'Traveller' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  model?: string;

  @ApiPropertyOptional({ example: 2024 })
  @IsOptional()
  @IsInt()
  @Min(1980)
  @Max(2100)
  manufactureYear?: number;
}

export class UpdateVehicleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) registrationNumber?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^[A-Z_]{2,40}$/) serviceCategory?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) make?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) model?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1980) @Max(2100) manufactureYear?: number;
}

export class EquipmentRecordDto {
  @ApiProperty() @IsUUID() equipmentItemId!: string;
  @ApiProperty() @IsBoolean() isPresent!: boolean;
}

export class RecordEquipmentDto {
  @ApiProperty({ type: [EquipmentRecordDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => EquipmentRecordDto)
  items!: EquipmentRecordDto[];
}

// --- Documents -------------------------------------------------------------------

export class SubjectDto {
  @ApiProperty({ enum: SUBJECT_TYPES })
  @IsIn(SUBJECT_TYPES)
  subjectType!: SubjectType;

  @ApiProperty({
    description: 'PARTNER: the organisation ID; VEHICLE: vehicle ID; CREW: membership ID',
  })
  @IsUUID()
  subjectId!: string;
}

export class CreateDocumentDto extends SubjectDto {
  @ApiProperty({ example: 'VEHICLE_INSURANCE' })
  @Matches(/^[A-Z_]{2,40}$/)
  documentType!: string;

  @ApiProperty({ example: 'POL-2026-000123' })
  @Matches(/^[A-Za-z0-9/ .-]{1,64}$/, {
    message: 'documentNumber may contain letters, digits, spaces and / . - (max 64)',
  })
  documentNumber!: string;

  @ApiPropertyOptional({ example: 'Regional Transport Office, Hyderabad' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  issuingAuthority?: string;

  @ApiPropertyOptional({ example: '2026-01-15' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: `issueDate ${DATE_MESSAGE}` })
  @IsISO8601({ strict: true })
  issueDate?: string;

  @ApiPropertyOptional({ example: '2027-01-14' })
  @IsOptional()
  @Matches(DATE_ONLY, { message: `expiryDate ${DATE_MESSAGE}` })
  @IsISO8601({ strict: true })
  expiryDate?: string;
}

export class ListDocumentsQuery {
  @ApiPropertyOptional({ enum: SUBJECT_TYPES })
  @IsOptional()
  @IsIn(SUBJECT_TYPES)
  subjectType?: SubjectType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  subjectId?: string;
}

export class DocumentDecisionDto {
  @ApiProperty({ enum: ['VERIFY', 'REJECT'] })
  @IsIn(['VERIFY', 'REJECT'])
  decision!: 'VERIFY' | 'REJECT';

  @ApiPropertyOptional({ description: 'Required when rejecting' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

// --- Workflow --------------------------------------------------------------------

export class SubmitForReviewDto extends SubjectDto {}

export class ReviewDecisionDto extends SubjectDto {
  @ApiProperty({ enum: ['APPROVE', 'RETURN', 'REJECT', 'SUSPEND', 'REINSTATE'] })
  @IsIn(['APPROVE', 'RETURN', 'REJECT', 'SUSPEND', 'REINSTATE'])
  decision!: 'APPROVE' | 'RETURN' | 'REJECT' | 'SUSPEND' | 'REINSTATE';

  @ApiPropertyOptional({ description: 'Required for RETURN, REJECT, SUSPEND and REINSTATE' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RevealDocumentDto {
  @ApiProperty({ description: 'Why the number is needed. Recorded in the audit log.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class RevealedDocumentResponse {
  @ApiProperty({ description: 'The unmasked number, valid to display until expiresAt' })
  documentNumber!: string;
  @ApiProperty() expiresAt!: string;
}

export class ExpiringQuery {
  @ApiPropertyOptional({ default: 30, minimum: 0, maximum: 365 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  withinDays: number = 30;

  @ApiPropertyOptional({
    default: false,
    description: 'Also list documents whose date has passed (negative daysRemaining)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === true || value === 'true')
  @IsBoolean()
  includeExpired: boolean = false;
}

// --- Catalogue -------------------------------------------------------------------

export class UpdateDocumentTypeDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresExpiry?: boolean;
}

export class CreateEquipmentItemDto {
  @ApiProperty({ example: 'Portable oxygen cylinder' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
}

export class UpdateEquipmentItemDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class RequiredEquipmentDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  equipmentItemIds!: string[];
}
