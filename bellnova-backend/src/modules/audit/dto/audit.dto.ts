import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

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
