import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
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
