import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { UsersService } from '../users/users.service';
import type { TokenResponse, VerifyOtpResponse } from './dto/auth.dto';
import { MfaService } from './mfa/mfa.service';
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
    private readonly mfa: MfaService,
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
  ): Promise<VerifyOtpResponse> {
    await this.otp.verify(phone, code);

    const outcome = await this.dataSource.transaction(async (tx) => {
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
      // Privileged roles need a second factor when MFA_ENFORCED is on (ADR-004, OQ-007).
      const challenge = await this.mfa.challengeIfRequired(user.id, deviceName, tx);
      if (challenge) {
        await this.audit.record(
          {
            action: challenge.enrolmentRequired
              ? 'auth.mfa.enrolment_required'
              : 'auth.mfa.challenged',
            entityType: 'user',
            entityId: user.id,
            actorUserId: user.id,
          },
          tx,
        );
        return { challenge, session: null };
      }
      return { challenge: null, session: await this.startSession(user.id, deviceName, 'otp', tx) };
    });

    if (outcome.challenge) return outcome.challenge;
    const { session } = outcome;
    return this.buildTokens(session.userId, session.sessionId, session.refreshToken);
  }

  /** Second step of sign-in: authenticator or backup code for an MFA challenge. */
  async completeMfaLogin(
    challengeId: string,
    input: { code?: string; backupCode?: string },
  ): Promise<TokenResponse> {
    const verified = await this.mfa.verifyLogin(challengeId, input);
    const session = await this.dataSource.transaction((tx) =>
      this.startSession(verified.userId, verified.deviceName, `otp+${verified.method}`, tx),
    );
    return this.buildTokens(session.userId, session.sessionId, session.refreshToken);
  }

  /** Enrolment confirmation: activates the authenticator, returns backup codes and starts a session. */
  async confirmMfaEnrolment(
    challengeId: string,
    code: string,
  ): Promise<TokenResponse & { backupCodes: string[] }> {
    const confirmed = await this.mfa.confirmEnrolment(challengeId, code);
    const session = await this.dataSource.transaction((tx) =>
      this.startSession(confirmed.userId, confirmed.deviceName, 'otp+totp_enrolment', tx),
    );
    return {
      ...(await this.buildTokens(session.userId, session.sessionId, session.refreshToken)),
      backupCodes: confirmed.backupCodes,
    };
  }

  private async startSession(
    userId: string,
    deviceName: string | null,
    method: string,
    tx: EntityManager,
  ): Promise<{ userId: string; sessionId: string; refreshToken: string }> {
    const [user] = await tx.query<{ status: string }[]>('SELECT status FROM users WHERE id = $1', [
      userId,
    ]);
    if (user?.status !== 'ACTIVE') throw new ForbiddenException('This account is suspended');
    const session = await this.sessions.create(userId, deviceName, tx);
    await this.audit.record(
      {
        action: 'auth.login',
        entityType: 'auth_session',
        entityId: session.sessionId,
        actorUserId: userId,
        metadata: { method },
      },
      tx,
    );
    return { userId, ...session };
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
