import { Controller, Get, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { AppConfigService } from '../../config/config.helpers';
import { Authenticated } from '../access-control/access.decorators';

type AdapterMode = 'mock' | 'live' | 'not_configured';

class AdapterModes {
  @ApiProperty({ enum: ['mock', 'live', 'not_configured'] }) otp!: AdapterMode;
  @ApiProperty({ enum: ['mock', 'live', 'not_configured'] }) sms!: AdapterMode;
  @ApiProperty({ enum: ['mock', 'live', 'not_configured'] }) push!: AdapterMode;
  @ApiProperty({ enum: ['mock', 'live', 'not_configured'] }) email!: AdapterMode;
  @ApiProperty({ enum: ['mock', 'live', 'not_configured'] }) paymentGateway!: AdapterMode;
  @ApiProperty({ enum: ['mock', 'live', 'not_configured'] }) bankPayouts!: AdapterMode;
}

export class EnvironmentInfo {
  @ApiProperty({
    enum: ['mock', 'local', 'staging', 'production'],
    description: 'mock = automated tests, local = a developer machine',
  })
  tier!: 'mock' | 'local' | 'staging' | 'production';
  @ApiProperty({ type: AdapterModes }) adapters!: AdapterModes;
  @ApiProperty() mfaEnforced!: boolean;
  @ApiProperty() makerCheckerEnabled!: boolean;
  @ApiProperty({ description: 'Admin console idle sign-out (PLACEHOLDER pending OQ-023 #2)' })
  idleTimeoutMinutes!: number;
}

const TIERS = {
  test: 'mock',
  development: 'local',
  staging: 'staging',
  production: 'production',
} as const;

/** What the shell shows in its environment badge (ADR-008). Never returns secrets or hostnames. */
@ApiTags('Platform')
@ApiBearerAuth()
@Controller('meta')
export class MetaController {
  constructor(@Inject(ConfigService) private readonly config: AppConfigService) {}

  @Get('environment')
  @Authenticated()
  @ApiOperation({ summary: 'Environment tier and which providers are mock adapters' })
  @ApiOkResponse({ type: EnvironmentInfo })
  environment(): EnvironmentInfo {
    const mode = (value: string | undefined, devValue: string): AdapterMode =>
      !value || value === 'none' ? 'not_configured' : value === devValue ? 'mock' : 'live';
    return {
      tier: TIERS[this.config.get('NODE_ENV', { infer: true })],
      adapters: {
        otp: mode(this.config.get('OTP_PROVIDER', { infer: true }), 'development'),
        sms: mode(this.config.get('NOTIFICATIONS_SMS_PROVIDER', { infer: true }), 'development'),
        push: mode(this.config.get('NOTIFICATIONS_PUSH_PROVIDER', { infer: true }), 'development'),
        email: mode(
          this.config.get('NOTIFICATIONS_EMAIL_PROVIDER', { infer: true }),
          'development',
        ),
        paymentGateway: mode(this.config.get('PAYMENT_PROVIDER', { infer: true }), 'test'),
        bankPayouts: 'not_configured',
      },
      mfaEnforced: this.config.get('MFA_ENFORCED', { infer: true }),
      makerCheckerEnabled: this.config.get('MAKER_CHECKER_ENABLED', { infer: true }),
      idleTimeoutMinutes: this.config.get('ADMIN_IDLE_TIMEOUT_MINUTES', { infer: true }),
    };
  }
}
