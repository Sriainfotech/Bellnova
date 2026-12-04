import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Authenticated, CurrentPrincipal } from '../access-control/access.decorators';
import { AccessControlService } from '../access-control/access-control.service';
import type { AuthPrincipal } from '../access-control/access.types';
import { MfaService } from '../auth/mfa/mfa.service';
import { MembershipsService } from '../organizations/memberships.service';
import { UsersService } from '../users/users.service';

export class UpdateProfileDto {
  @ApiProperty({ type: String, example: 'A. Kumar', nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  displayName?: string | null;
}

class MyMembership {
  @ApiProperty() membershipId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ enum: ['PLATFORM', 'HOSPITAL', 'FLEET_PARTNER'] }) organizationType!: string;
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] }) status!: string;
  @ApiProperty({ type: [String] }) roles!: string[];
}

class MyMfaStatus {
  @ApiProperty({ description: 'True when my roles need a second factor and MFA is enforced' })
  required!: boolean;
  @ApiProperty() enrolled!: boolean;
  @ApiProperty() backupCodesRemaining!: number;
  @ApiProperty({ description: 'An administrator reset my two-step; I must enrol again' })
  resetRequired!: boolean;
}

export class MeResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '+919876543210' }) phone!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ type: [MyMembership] }) memberships!: MyMembership[];
  @ApiProperty({
    type: [String],
    description:
      'Platform-level permissions held through ACTIVE platform memberships. A UI hint only: the server enforces every permission on every request.',
    example: ['platform.bookings.read'],
  })
  platformPermissions!: string[];
  @ApiProperty({ type: MyMfaStatus }) mfa!: MyMfaStatus;
}

@ApiTags('Account')
@ApiBearerAuth()
@Controller('users/me')
export class AccountController {
  constructor(
    private readonly users: UsersService,
    private readonly memberships: MembershipsService,
    private readonly accessControl: AccessControlService,
    private readonly mfa: MfaService,
  ) {}

  @Get()
  @Authenticated()
  @ApiOperation({ summary: 'My profile and the organisations/roles I hold' })
  @ApiOkResponse({ type: MeResponse })
  async me(@CurrentPrincipal() principal: AuthPrincipal): Promise<MeResponse> {
    return this.build(principal.userId);
  }

  @Patch()
  @Authenticated()
  @ApiOperation({ summary: 'Update my display name' })
  @ApiOkResponse({ type: MeResponse })
  async update(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: UpdateProfileDto,
  ): Promise<MeResponse> {
    await this.users.updateDisplayName(principal.userId, body.displayName?.trim() ?? null);
    return this.build(principal.userId);
  }

  private async build(userId: string): Promise<MeResponse> {
    const [user, memberships, platformPermissions, mfa] = await Promise.all([
      this.users.findById(userId),
      this.memberships.listForUser(userId),
      this.accessControl.getPlatformPermissions(userId),
      this.mfa.status(userId),
    ]);
    if (!user) throw new Error('Authenticated user not found');
    return {
      id: user.id,
      phone: user.phoneE164,
      displayName: user.displayName,
      memberships: memberships.map((m) => ({
        membershipId: m.id,
        organizationId: m.organizationId,
        organizationName: m.organization.name,
        organizationType: m.organization.type,
        status: m.status,
        roles: m.roles.map((r) => r.code).sort(),
      })),
      platformPermissions: [...platformPermissions].sort(),
      mfa,
    };
  }
}
