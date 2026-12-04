import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListAuditLogsQuery {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;

  @ApiPropertyOptional({ description: 'Return records with a sequence lower than this (paging)' })
  @IsOptional()
  @Matches(/^\d{1,19}$/)
  beforeSequence?: string;
}

export class AuditLogResponse {
  @ApiProperty() sequence!: string;
  @ApiProperty() id!: string;
  @ApiProperty() occurredAt!: string;
  @ApiProperty({ nullable: true, type: String }) actorUserId!: string | null;
  @ApiProperty() action!: string;
  @ApiProperty() entityType!: string;
  @ApiProperty({ nullable: true, type: String }) entityId!: string | null;
  @ApiProperty({ nullable: true, type: String }) organizationId!: string | null;
  @ApiProperty({ nullable: true, type: String }) reason!: string | null;
  @ApiProperty({ nullable: true, type: String }) correlationId!: string | null;
  @ApiProperty() platformOverride!: boolean;
  @ApiProperty({ type: Object }) metadata!: Record<string, unknown>;
}

export class AuditLogPageResponse {
  @ApiProperty({ type: [AuditLogResponse] }) items!: AuditLogResponse[];
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Pass as beforeSequence for the next page',
  })
  nextBeforeSequence!: string | null;
}

export class AuditIntegrityResponse {
  @ApiProperty() valid!: boolean;
  @ApiProperty() checked!: number;
  @ApiProperty({ nullable: true, type: String }) firstInvalidSequence!: string | null;
}

/** Platform-wide audit search (E3.16). Every filter is optional and they combine with AND. */
export class SearchAuditLogsQuery extends ListAuditLogsQuery {
  @ApiPropertyOptional({ format: 'uuid', description: 'The person who acted' })
  @IsOptional()
  @IsUUID()
  actor?: string;

  @ApiPropertyOptional({
    example: 'compliance.',
    description: 'Action name or the start of one, e.g. compliance. or organization.status_changed',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  action?: string;

  @ApiPropertyOptional({ example: 'vehicle' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  entityType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  entityId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'From this day or moment (ISO 8601)' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Up to this moment (ISO 8601); a plain date includes the whole day',
  })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional({ description: 'Words in the action, entity type, reason or actor name' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;
}

export class AuditSearchItemResponse extends AuditLogResponse {
  @ApiProperty({ nullable: true, type: String }) actorName!: string | null;
  @ApiProperty({
    type: [String],
    description: 'Roles recorded with the action, otherwise the roles the person holds today',
  })
  actorRoles!: string[];
  @ApiProperty({ nullable: true, type: String }) organizationName!: string | null;
}

export class AuditSearchPageResponse {
  @ApiProperty({ type: [AuditSearchItemResponse] }) items!: AuditSearchItemResponse[];
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Pass as beforeSequence for the next page',
  })
  nextBeforeSequence!: string | null;
}
