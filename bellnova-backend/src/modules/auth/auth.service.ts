import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { UsersService } from '../users/users.service';
import type { TokenResponse } from './dto/auth.dto';
import { OtpService } from './otp/otp.service';
import { SessionsService } from './sessions.service';
import { TokenService } from './token.service';

@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly otp: OtpService,
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Completes OTP login. A first successful login registers the user; any
   * organisation access comes only from memberships granted by an authorised
   * administrator, never from self-registration.
   */
  async loginWithOtp(
    phone: string,
    code: string,
    deviceName: string | null,
  ): Promise<TokenResponse> {
    await this.otp.verify(phone, code);

    const { userId, sessionId, refreshToken } = await this.dataSource.transaction(async (tx) => {
      const { user, created } = await this.users.findOrCreateByPhone(phone, tx);
      if (user.status !== 'ACTIVE') {
        throw new ForbiddenException('This account is suspended');
      }
      if (created) {
        await this.audit.record(
          {
            action: 'user.registered',
            entityType: 'user',
            entityId: user.id,
            actorUserId: user.id,
          },
          tx,
        );
      }
      const session = await this.sessions.create(user.id, deviceName, tx);
      await this.audit.record(
        {
          action: 'auth.login',
          entityType: 'auth_session',
          entityId: session.sessionId,
          actorUserId: user.id,
          metadata: { method: 'otp' },
        },
        tx,
      );
      return { userId: user.id, ...session };
    });

    return this.buildTokens(userId, sessionId, refreshToken);
  }

  async refresh(refreshToken: string): Promise<TokenResponse> {
    const rotated = await this.sessions.rotate(refreshToken);
    return this.buildTokens(rotated.userId, rotated.sessionId, rotated.refreshToken);
  }

  private async buildTokens(
    userId: string,
    sessionId: string,
    refreshToken: string,
  ): Promise<TokenResponse> {
    return {
      accessToken: await this.tokens.issueAccessToken(userId, sessionId),
      accessTokenExpiresInSeconds: this.tokens.accessTokenTtlSeconds,
      refreshToken,
      tokenType: 'Bearer',
    };
  }
}
