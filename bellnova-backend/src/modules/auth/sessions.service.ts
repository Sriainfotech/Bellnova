import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DataSource, EntityManager, IsNull, MoreThan } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import { AuthSession, type SessionRevocationReason } from './session.entity';

const INVALID_REFRESH_MESSAGE = 'Invalid or expired refresh token';

export const hashRefreshToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

const newRefreshToken = (): string => randomBytes(32).toString('base64url');

@Injectable()
export class SessionsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  private get repo() {
    return this.dataSource.getRepository(AuthSession);
  }

  private refreshExpiry(): Date {
    const days = this.config.get('AUTH_REFRESH_TOKEN_TTL_DAYS', {
      infer: true,
    });
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  async create(
    userId: string,
    deviceName: string | null,
    manager?: EntityManager,
  ): Promise<{ sessionId: string; refreshToken: string }> {
    const refreshToken = newRefreshToken();
    const sessionId = randomUUID();
    const repo = manager ? manager.getRepository(AuthSession) : this.repo;
    await repo.insert({
      id: sessionId,
      userId,
      refreshTokenHash: hashRefreshToken(refreshToken),
      deviceName,
      lastUsedAt: new Date(),
      expiresAt: this.refreshExpiry(),
    });
    return { sessionId, refreshToken };
  }

  /**
   * Exchanges a refresh token for a new one (rotation). Reusing a token that
   * was already rotated revokes the whole session.
   */
  async rotate(
    refreshToken: string,
  ): Promise<{ sessionId: string; userId: string; refreshToken: string }> {
    const presentedHash = hashRefreshToken(refreshToken);
    const nextToken = newRefreshToken();
    const nextHash = hashRefreshToken(nextToken);

    // Atomic compare-and-swap: only one concurrent caller can rotate a token.
    // For UPDATE statements TypeORM's postgres driver returns [rows, rowCount].
    const raw = await this.dataSource.query<unknown>(
      `UPDATE auth_sessions
          SET previous_refresh_token_hash = refresh_token_hash,
              refresh_token_hash = $2,
              last_used_at = now()
        WHERE refresh_token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
        RETURNING id, user_id`,
      [presentedHash, nextHash],
    );
    const updated = (Array.isArray(raw) && Array.isArray(raw[0]) ? raw[0] : raw) as {
      id: string;
      user_id: string;
    }[];
    if (updated.length === 1) {
      return { sessionId: updated[0].id, userId: updated[0].user_id, refreshToken: nextToken };
    }

    const reused = await this.repo.findOne({
      where: { previousRefreshTokenHash: presentedHash, revokedAt: IsNull() },
    });
    if (reused) {
      await this.revoke(reused.id, 'REFRESH_TOKEN_REUSE', null);
    }
    throw new UnauthorizedException(INVALID_REFRESH_MESSAGE);
  }

  async isActive(sessionId: string, userId: string): Promise<boolean> {
    return this.repo.exists({
      where: { id: sessionId, userId, revokedAt: IsNull(), expiresAt: MoreThan(new Date()) },
    });
  }

  listActive(userId: string): Promise<AuthSession[]> {
    return this.repo.find({
      where: { userId, revokedAt: IsNull(), expiresAt: MoreThan(new Date()) },
      order: { lastUsedAt: 'DESC' },
    });
  }

  /**
   * Revokes a session. `actorUserId` null means the system revoked it
   * (e.g. refresh-token reuse). Returns false if nothing was revoked.
   */
  /**
   * Revokes every active session of a user inside the caller's transaction (e.g. after a two-step
   * reset). Returns how many sessions ended.
   */
  async revokeAllForUser(
    userId: string,
    reason: SessionRevocationReason,
    actorUserId: string | null,
    tx: EntityManager,
  ): Promise<number> {
    const rows = await tx.query<{ id: string }[]>(
      `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = $2
        WHERE user_id = $1 AND revoked_at IS NULL RETURNING id`,
      [userId, reason],
    );
    const ended = Array.isArray(rows[0]) ? (rows[0] as { id: string }[]) : rows;
    if (ended.length > 0) {
      await this.audit.record(
        {
          action: 'auth.session.revoked_all',
          entityType: 'user',
          entityId: userId,
          actorUserId,
          metadata: { revocationReason: reason, sessions: ended.length },
        },
        tx,
      );
    }
    return ended.length;
  }

  async revoke(
    sessionId: string,
    reason: SessionRevocationReason,
    actorUserId: string | null,
    ownerUserId?: string,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (tx) => {
      const where = ownerUserId
        ? { id: sessionId, userId: ownerUserId, revokedAt: IsNull() }
        : { id: sessionId, revokedAt: IsNull() };
      const session = await tx.getRepository(AuthSession).findOne({ where });
      if (!session) return false;

      await tx
        .getRepository(AuthSession)
        .update({ id: sessionId }, { revokedAt: new Date(), revokedReason: reason });
      await this.audit.record(
        {
          action:
            reason === 'REFRESH_TOKEN_REUSE'
              ? 'auth.session.reuse_detected'
              : 'auth.session.revoked',
          entityType: 'auth_session',
          entityId: sessionId,
          actorUserId,
          metadata: { revocationReason: reason, sessionOwnerId: session.userId },
        },
        tx,
      );
      return true;
    });
  }
}
