import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { PageQuery } from '../../iam/iam.dto';
import { CONFIG_ACTIONS, CONFIG_TARGETS, ZONE_STATUSES } from '../config-rules';

const REQUEST_STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'];

export class ServiceZoneResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ZONE_STATUSES }) status!: string;
}

export class SettingResponse {
  @ApiProperty({ example: 'OFFER_RESPONSE_TIMEOUT_SECONDS' }) key!: string;
  @ApiPropertyOptional({
    oneOf: [{ type: 'number' }, { type: 'object', additionalProperties: { type: 'number' } }],
    description: 'A number or a set of named weights. Absent until a change request is approved.',
  })
  value?: number | Record<string, number>;
  @ApiProperty({ description: 'True while the value is a stand-in nobody has signed off' })
  isPlaceholder!: boolean;
  @ApiProperty({ nullable: true, type: String, example: 'OQ-020' }) openQuestion!: string | null;
  @ApiProperty({
    description:
      'Stored only: nothing reads this value yet, so changing it has no effect on dispatch',
  })
  inEffect!: boolean;
  @ApiProperty() updatedAt!: string;
}

export class ChangeRequestListQuery extends PageQuery {
  @ApiPropertyOptional({ enum: REQUEST_STATUSES })
  @IsOptional()
  @IsIn(REQUEST_STATUSES)
  status?: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
}

export class ProposeChangeDto {
  @ApiProperty({ enum: CONFIG_TARGETS })
  @IsIn(CONFIG_TARGETS)
  target!: (typeof CONFIG_TARGETS)[number];

  @ApiProperty({ enum: CONFIG_ACTIONS })
  @IsIn(CONFIG_ACTIONS)
  action!: (typeof CONFIG_ACTIONS)[number];

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      'ZONE create {name}; update {id, name?, status?}. CATEGORY create {key, name, description?, sortOrder?}; update {key, name?, description?, isActive?, sortOrder?}. SETTING update {key, value}.',
  })
  @IsObject()
  payload!: Record<string, unknown>;

  @ApiProperty({ description: 'Why the change is needed' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  @ApiProperty({
    description: 'Where the sign-off for this change is recorded (a ticket, a minute, a document)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  signOffReference!: string;
}

export class DecideChangeDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] }) @IsIn(['APPROVE', 'REJECT']) decision!:
    'APPROVE' | 'REJECT';

  @ApiProperty({
    description: 'Why the change is approved or rejected. Recorded in the audit log.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ChangeRequestResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: CONFIG_TARGETS }) target!: string;
  @ApiProperty({ enum: CONFIG_ACTIONS }) action!: string;
  @ApiProperty({ description: 'Which zone, category or setting this is about' }) subject!: string;
  @ApiProperty({ type: Object }) payload!: Record<string, unknown>;
  @ApiProperty() reason!: string;
  @ApiProperty() signOffReference!: string;
  @ApiProperty({ enum: REQUEST_STATUSES }) status!: string;
  @ApiProperty() proposedByUserId!: string;
  @ApiProperty({ nullable: true, type: String }) proposedByName!: string | null;
  @ApiProperty() proposedAt!: string;
  @ApiProperty({ nullable: true, type: String }) decidedByUserId!: string | null;
  @ApiProperty({ nullable: true, type: String }) decidedByName!: string | null;
  @ApiProperty({ nullable: true, type: String }) decidedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) decisionReason!: string | null;
}

export class ChangeRequestPageResponse {
  @ApiProperty({ type: [ChangeRequestResponse] }) items!: ChangeRequestResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}
