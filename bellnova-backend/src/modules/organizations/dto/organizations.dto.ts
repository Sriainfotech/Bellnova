import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { E164_MESSAGE, E164_PATTERN } from '../../users/phone';

const ROLE_CODE = /^[A-Z_]{2,40}$/;

export class CreateOrganizationDto {
  @ApiProperty({ example: 'Example Multispeciality Hospital' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ enum: ['HOSPITAL', 'FLEET_PARTNER'] })
  @IsIn(['HOSPITAL', 'FLEET_PARTNER'])
  type!: 'HOSPITAL' | 'FLEET_PARTNER';

  @ApiPropertyOptional({
    enum: ['ACTIVE', 'SETUP_PENDING'],
    default: 'ACTIVE',
    description:
      'SETUP_PENDING creates an organisation that cannot sign in until it is activated (a hospital needs a hospital admin first)',
  })
  @IsOptional()
  @IsIn(['ACTIVE', 'SETUP_PENDING'])
  status?: 'ACTIVE' | 'SETUP_PENDING';

  @ApiProperty({ description: 'Why this organisation is created. Stored in the audit log.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class OrganizationResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['PLATFORM', 'HOSPITAL', 'FLEET_PARTNER'] }) type!: string;
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED', 'SETUP_PENDING'] }) status!: string;
  @ApiProperty() createdAt!: string;
}

export class AddMemberDto {
  @ApiProperty({ example: '+919876543210' })
  @Matches(E164_PATTERN, { message: E164_MESSAGE })
  phone!: string;

  @ApiProperty({
    example: ['HOSPITAL_DESK_AGENT'],
    description: 'Role codes valid for this organisation type',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique()
  @Matches(ROLE_CODE, { each: true })
  roles!: string[];

  @ApiPropertyOptional({
    description:
      'Why this person is added. The Admin Console always sends it; it is stored in the audit log.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class UpdateMembershipDto {
  @ApiPropertyOptional({ example: ['HOSPITAL_ADMIN'] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique()
  @Matches(ROLE_CODE, { each: true })
  roles?: string[];

  @ApiPropertyOptional({ enum: ['ACTIVE', 'SUSPENDED', 'REVOKED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED', 'REVOKED'])
  status?: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';

  @ApiPropertyOptional({ description: 'Required when changing roles, suspending or revoking' })
  @ValidateIf(
    (o: UpdateMembershipDto) =>
      o.roles !== undefined || o.status === 'SUSPENDED' || o.status === 'REVOKED',
  )
  @IsString()
  @IsNotEmpty({
    message: 'reason is required when changing roles, suspending or revoking a membership',
  })
  @MaxLength(500)
  reason?: string;
}

export class MembershipResponse {
  @ApiProperty() id!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() userId!: string;
  @ApiProperty({ example: '+91******3210', description: 'Masked mobile number' }) phone!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED', 'REVOKED'] }) status!: string;
  @ApiProperty({ type: [String] }) roles!: string[];
  @ApiProperty() createdAt!: string;
}
