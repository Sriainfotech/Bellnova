import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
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
import { COMPLAINT_CATEGORIES, type ComplaintCategory } from '../incidents.entities';
import { SEVERITIES, type Severity } from '../incident-rules';

export class LocationDto {
  @ApiProperty() @IsNumber() @IsLatitude() lat!: number;
  @ApiProperty() @IsNumber() @IsLongitude() lng!: number;
}

export class ReportIncidentDto {
  @ApiProperty({ example: 'BREAKDOWN', description: 'See GET /incident-categories' })
  @Matches(/^[A-Z_]{2,30}$/)
  category!: string;

  @ApiProperty({ enum: SEVERITIES }) @IsIn(SEVERITIES) severity!: Severity;

  @ApiPropertyOptional({
    description: 'Operational details; do not enter diagnoses or patient names',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) peopleInvolved?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
  @ApiPropertyOptional({ type: LocationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationDto)
  location?: LocationDto;
}

export class CommandReportIncidentDto extends ReportIncidentDto {
  @ApiPropertyOptional({
    description: 'Vehicle concerned (its fleet partner is linked automatically)',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;
}

export class NoteDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(1000) note!: string;
}

export class SeverityDto {
  @ApiProperty({ enum: SEVERITIES }) @IsIn(SEVERITIES) severity!: Severity;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class IncidentStatusDto {
  @ApiProperty({ enum: ['INVESTIGATING', 'RESOLVED'] })
  @IsIn(['INVESTIGATING', 'RESOLVED'])
  status!: 'INVESTIGATING' | 'RESOLVED';

  @ApiPropertyOptional({ description: 'Required when resolving' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class IncidentListQuery {
  @ApiPropertyOptional({ enum: ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'CLOSED'] })
  @IsOptional()
  @IsIn(['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'CLOSED'])
  status?: 'OPEN' | 'ACKNOWLEDGED' | 'INVESTIGATING' | 'RESOLVED' | 'CLOSED';

  @ApiPropertyOptional({ enum: SEVERITIES }) @IsOptional() @IsIn(SEVERITIES) severity?: Severity;

  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit: number = 100;
}

export class CreateComplaintDto {
  @ApiProperty({ enum: COMPLAINT_CATEGORIES })
  @IsIn(COMPLAINT_CATEGORIES)
  category!: ComplaintCategory;
  @ApiProperty({ description: 'Up to 2,000 characters' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  description!: string;
}

export class FeedbackDto {
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5) rating!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) comment?: string;
}

export class ComplaintListQuery {
  @ApiPropertyOptional({ enum: ['OPEN', 'IN_REVIEW', 'RESOLVED', 'CLOSED'] })
  @IsOptional()
  @IsIn(['OPEN', 'IN_REVIEW', 'RESOLVED', 'CLOSED'])
  status?: 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'CLOSED';

  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit: number = 100;
}

export class ResolveComplaintDto {
  @ApiProperty({ description: 'Shown to the complainant' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  resolution!: string;
}

/** One row of the incident list (`GET /incidents`), read-only in the Admin Console (A-10). */
export class IncidentListItemResponse {
  @ApiProperty() id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ example: 'CREW', description: 'Who reported it' }) source!: string;
  @ApiProperty({ nullable: true, type: String }) organizationId!: string | null;
  @ApiProperty({ nullable: true, type: String }) organizationName!: string | null;
  @ApiProperty({ nullable: true, type: String }) bookingId!: string | null;
  @ApiProperty({ nullable: true, type: String }) bookingReference!: string | null;
  @ApiProperty({ nullable: true, type: String }) vehicleId!: string | null;
  @ApiProperty({ nullable: true, type: String }) vehicleRegistration!: string | null;
  @ApiProperty() category!: string;
  @ApiProperty({ enum: SEVERITIES }) severity!: string;
  @ApiProperty({ enum: ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'CLOSED'] })
  status!: string;
  @ApiProperty() escalationLevel!: number;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ nullable: true, type: String }) acknowledgedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) resolvedAt!: string | null;
}

/** One row of the complaint list (`GET /complaints`). The complaint text is only in the audited detail. */
export class ComplaintListItemResponse {
  @ApiProperty() id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty() bookingId!: string;
  @ApiProperty({ nullable: true, type: String }) bookingReference!: string | null;
  @ApiProperty() category!: string;
  @ApiProperty({ enum: ['OPEN', 'IN_REVIEW', 'RESOLVED', 'CLOSED'] }) status!: string;
  @ApiProperty({ nullable: true, type: String }) assignedToUserId!: string | null;
  @ApiProperty() createdAt!: string;
}
