import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { E164_MESSAGE, E164_PATTERN } from '../../users/phone';

export class RequestOtpDto {
  @ApiProperty({ example: '+919876543210', description: 'Mobile number in E.164 format' })
  @Matches(E164_PATTERN, { message: E164_MESSAGE })
  phone!: string;
}

export class RequestOtpResponse {
  @ApiProperty({ example: 'If the number can receive SMS, a verification code has been sent' })
  message!: string;
  @ApiProperty({ example: 300 }) expiresInSeconds!: number;
  @ApiProperty({ example: 60 }) resendAvailableInSeconds!: number;
}

export class VerifyOtpDto {
  @ApiProperty({ example: '+919876543210' })
  @Matches(E164_PATTERN, { message: E164_MESSAGE })
  phone!: string;

  @ApiProperty({ example: '123456' })
  @Matches(/^\d{4,8}$/, { message: 'code must be 4-8 digits' })
  code!: string;

  @ApiPropertyOptional({ example: 'Pixel 8 - Partner App', description: 'Shown in session list' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deviceName?: string;
}

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  @Length(20, 200)
  refreshToken!: string;
}

export class TokenResponse {
  @ApiProperty() accessToken!: string;
  @ApiProperty({ example: 900 }) accessTokenExpiresInSeconds!: number;
  @ApiProperty() refreshToken!: string;
  @ApiProperty({ example: 'Bearer' }) tokenType!: 'Bearer';
}

export class SessionResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ nullable: true, type: String }) deviceName!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() lastUsedAt!: string;
  @ApiProperty() expiresAt!: string;
  @ApiProperty({ description: 'True for the session making this request' }) current!: boolean;
}

/**
 * Result of OTP verification. Either the token fields (sign-in complete, unchanged for every existing
 * client) or, for privileged roles with MFA_ENFORCED, an MFA challenge and no tokens (ADR-004).
 */
export class VerifyOtpResponse {
  @ApiPropertyOptional() accessToken?: string;
  @ApiPropertyOptional({ example: 900 }) accessTokenExpiresInSeconds?: number;
  @ApiPropertyOptional() refreshToken?: string;
  @ApiPropertyOptional({ example: 'Bearer' }) tokenType?: 'Bearer';
  @ApiPropertyOptional({
    description: 'True when a second factor is required before tokens are issued',
  })
  mfaRequired?: boolean;
  @ApiPropertyOptional({
    description: 'Pass to /auth/mfa/verify, /auth/mfa/enrol or /auth/mfa/confirm',
  })
  mfaChallengeId?: string;
  @ApiPropertyOptional({ description: 'True when the person must set up an authenticator first' })
  enrolmentRequired?: boolean;
  @ApiPropertyOptional({
    enum: ['FIRST_TIME', 'ADMIN_RESET', 'RECOVERY'],
    nullable: true,
    type: String,
    description: 'Why enrolment is needed (selects AU-08, AU-09 or AU-05)',
  })
  enrolmentReason?: 'FIRST_TIME' | 'ADMIN_RESET' | 'RECOVERY' | null;
}

export class MfaChallengeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  mfaChallengeId!: string;
}

export class MfaVerifyDto extends MfaChallengeDto {
  @ApiPropertyOptional({ example: '123456', description: 'Authenticator code' })
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code?: string;

  @ApiPropertyOptional({ example: 'K7Q2-M4XP', description: 'One of the saved backup codes' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  backupCode?: string;
}

export class MfaConfirmDto extends MfaChallengeDto {
  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}

export class MfaEnrolResponse {
  @ApiProperty({ description: 'otpauth:// URI for a QR code; shown once' }) otpauthUri!: string;
  @ApiProperty({ example: 'JBSW Y3DP EHPK 3PXP', description: 'Key for typing by hand' })
  manualKey!: string;
}

export class MfaConfirmResponse extends TokenResponse {
  @ApiProperty({ type: [String], description: 'Single-use backup codes, shown once' })
  backupCodes!: string[];
}

export class RegenerateBackupCodesDto {
  @ApiProperty({ example: '123456', description: 'A current authenticator code' })
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}

export class BackupCodesResponse {
  @ApiProperty({ type: [String] }) backupCodes!: string[];
}

export class RecoveryRequestDto {
  @ApiProperty({ example: '+919876543210' })
  @Matches(E164_PATTERN, { message: E164_MESSAGE })
  phone!: string;

  @ApiProperty({ example: 'Lost the phone with my authenticator app' })
  @IsString()
  @Length(3, 300)
  reason!: string;
}

export class AcceptedResponse {
  @ApiProperty() message!: string;
}
