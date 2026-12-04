import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { PageQuery } from '../../iam/iam.dto';

const STATUSES = ['ACTIVE', 'SUSPENDED', 'SETUP_PENDING'];

export class HospitalListQuery extends PageQuery {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: 'ACTIVE' | 'SUSPENDED' | 'SETUP_PENDING';

  @ApiPropertyOptional({ description: 'Part of the hospital name' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

export class DepartmentResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class HospitalAdminResponse {
  @ApiProperty() membershipId!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ example: '+91******3210', description: 'Masked mobile number' }) phone!: string;
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] }) status!: string;
}

export class HospitalResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: STATUSES }) status!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: [DepartmentResponse] }) departments!: DepartmentResponse[];
  @ApiProperty({ type: [HospitalAdminResponse], description: 'Hospital admins (not revoked)' })
  admins!: HospitalAdminResponse[];
}

export class HospitalPageResponse {
  @ApiProperty({ type: [HospitalResponse] }) items!: HospitalResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class AddDepartmentDto {
  @ApiProperty({ example: 'Emergency Medicine' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;
}

export class OrganizationStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] })
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status!: 'ACTIVE' | 'SUSPENDED';

  @ApiProperty({ description: 'Why the status changes. Recorded in the audit log.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
