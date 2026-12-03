import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Screen IDs are fixed (roadmap rule 10): AU-xx, A-xx, F-xx, N-xx, S-xx, detail screens .2. */
export const SCREEN_ID_PATTERN = /^(AU|A|F|N|S)-\d{2}(\.2)?$/;
const PERMISSION_CODE = /^[a-z][a-z0-9_.]{2,79}$/;

/** Common paging convention for new lists (docs/api/API_CONVENTIONS.md). */
export class PageQuery {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 25;
}

export class StaffQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['ACTIVE', 'SUSPENDED', 'REVOKED', 'INVITED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED', 'REVOKED', 'INVITED'])
  status?: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'INVITED';

  @ApiPropertyOptional({ example: 'FINANCE' })
  @IsOptional()
  @Matches(/^[A-Z_]{2,40}$/)
  role?: string;

  @ApiPropertyOptional({ description: 'Name, or the last digits of the mobile number' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

export class StaffMember {
  @ApiProperty() userId!: string;
  @ApiProperty() membershipId!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ example: '+91******0001', description: 'Masked mobile number' }) phone!: string;
  @ApiProperty({ type: [String] }) roles!: string[];
  @ApiProperty({
    enum: ['INVITED', 'ACTIVE', 'SUSPENDED', 'REVOKED'],
    description: 'INVITED = active membership that has never signed in',
  })
  status!: string;
  @ApiProperty() twoStepEnrolled!: boolean;
  @ApiProperty() twoStepResetRequired!: boolean;
  @ApiProperty({ nullable: true, type: String }) lastActiveAt!: string | null;
  @ApiProperty() addedAt!: string;
}

export class StaffPage {
  @ApiProperty({ type: [StaffMember] }) items!: StaffMember[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class PermissionInfo {
  @ApiProperty() code!: string;
  @ApiProperty() description!: string;
}

export class RoleInfo {
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['PERSONAL', 'PLATFORM', 'HOSPITAL', 'FLEET_PARTNER'] }) scope!: string;
  @ApiProperty() isPrivileged!: boolean;
  @ApiProperty({ description: 'SUPER_ADMIN cannot be edited' }) editable!: boolean;
  @ApiProperty({ type: [String] }) permissions!: string[];
}

export class RolesMatrix {
  @ApiProperty({ type: [RoleInfo] }) roles!: RoleInfo[];
  @ApiProperty({ type: [PermissionInfo] }) permissions!: PermissionInfo[];
}

export class ReplacePermissionsDto {
  @ApiProperty({ type: [String], example: ['platform.finance.read'] })
  @IsArray()
  @ArrayMaxSize(80)
  @ArrayUnique()
  @Matches(PERMISSION_CODE, { each: true })
  permissionCodes!: string[];

  @ApiProperty({ example: 'Finance needs read access to compliance status (client email 03 Dec)' })
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class ReasonDto {
  @ApiProperty({ example: 'Lost phone; identity confirmed by a call' })
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class CreateAccessRequestDto {
  @ApiProperty({ example: 'F-04' })
  @Matches(SCREEN_ID_PATTERN, { message: 'screenId must be a screen ID such as A-02 or F-04.2' })
  screenId!: string;

  @ApiPropertyOptional({ example: 'I approve refunds for the finance team' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class AccessRequestQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['ACCESS', 'RECOVERY'] })
  @IsOptional()
  @IsIn(['ACCESS', 'RECOVERY'])
  kind?: 'ACCESS' | 'RECOVERY';

  @ApiPropertyOptional({ enum: ['PENDING', 'APPROVED', 'REJECTED'] })
  @IsOptional()
  @IsIn(['PENDING', 'APPROVED', 'REJECTED'])
  status?: 'PENDING' | 'APPROVED' | 'REJECTED';
}

export class AccessRequestItem {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['ACCESS', 'RECOVERY'] }) kind!: string;
  @ApiProperty({ nullable: true, type: String }) userId!: string | null;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ example: '+91******0001', description: 'Masked mobile number' }) phone!: string;
  @ApiProperty({ nullable: true, type: String }) screenId!: string | null;
  @ApiProperty({ nullable: true, type: String }) reason!: string | null;
  @ApiProperty({ enum: ['PENDING', 'APPROVED', 'REJECTED'] }) status!: string;
  @ApiProperty({ nullable: true, type: String }) decidedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) decisionReason!: string | null;
  @ApiProperty() createdAt!: string;
}

export class AccessRequestPage {
  @ApiProperty({ type: [AccessRequestItem] }) items!: AccessRequestItem[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class AccessRequestDecisionDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] })
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @ApiProperty({ example: 'Confirmed with the finance lead' })
  @IsString()
  @IsNotEmpty()
  @Length(3, 500)
  reason!: string;

  @ApiPropertyOptional({
    type: [String],
    description: "ACCESS only: roles to add to the person's platform membership when approving",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @Matches(/^[A-Z_]{2,40}$/, { each: true })
  roleCodes?: string[];
}

export class CreatedId {
  @ApiProperty() id!: string;
}
