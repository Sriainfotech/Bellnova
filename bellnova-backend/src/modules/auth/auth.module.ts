import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { NodeEnvironment } from '../../config/env.validation';
import { AuditModule } from '../audit/audit.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthenticationGuard } from './authentication.guard';
import { MfaController } from './mfa/mfa.controller';
import { MfaService } from './mfa/mfa.service';
import { OtpChallenge } from './otp/otp-challenge.entity';
import { DevelopmentOtpProvider, OTP_PROVIDER, type OtpProvider } from './otp/otp-provider';
import { OtpService } from './otp/otp.service';
import { AuthSession } from './session.entity';
import { SessionsService } from './sessions.service';
import { TokenService } from './token.service';

const DEV_PROVIDER_ENVIRONMENTS = [NodeEnvironment.Development, NodeEnvironment.Test];

@Module({
  imports: [
    TypeOrmModule.forFeature([OtpChallenge, AuthSession]),
    JwtModule.register({}),
    UsersModule,
    AuditModule,
  ],
  controllers: [AuthController, MfaController],
  providers: [
    AuthService,
    OtpService,
    SessionsService,
    TokenService,
    AuthenticationGuard,
    MfaService,
    {
      provide: OTP_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): OtpProvider => {
        const provider = config.get('OTP_PROVIDER', { infer: true });
        const environment = config.get('NODE_ENV', { infer: true });
        if (provider === 'development') {
          // Defence in depth: config validation already refuses this outside dev/test.
          if (!DEV_PROVIDER_ENVIRONMENTS.includes(environment)) {
            throw new Error('The development OTP provider is not allowed in this environment');
          }
          return new DevelopmentOtpProvider(config.get('DEV_OTP_CODE', { infer: true }) ?? '');
        }
        throw new Error(`Unsupported OTP provider: ${String(provider)}`);
      },
    },
  ],
  exports: [AuthenticationGuard, SessionsService, TokenService, MfaService],
})
export class AuthModule {}
