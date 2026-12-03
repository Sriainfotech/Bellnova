import {
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { AppConfigService } from '../../../config/config.helpers';
import { maskPhone } from '../../users/phone';
import { AuditService } from '../../audit/audit.service';
import { SessionsService } from '../sessions.service';
import { generateBackupCodes, hashBackupCode, looksLikeBackupCode } from './backup-codes';
import { MfaCrypto } from './mfa-crypto';
import { formatManualKey, generateTotpSecret, otpauthUri, verifyTotp } from './totp';

export const MFA_CHALLENGE_TTL_SECONDS = 300;
export const MFA_MAX_ATTEMPTS = 5;

export type MfaPurpose = 'LOGIN' | 'ENROL';
export type EnrolmentReason = 'FIRST_TIME' | 'ADMIN_RESET' | 'RECOVERY';

export interface MfaChallengeResult {
  mfaRequired: true;
  mfaChallengeId: string;
  enrolmentRequired: boolean;
  enrolmentReason: EnrolmentReason | null;
}

export interface MfaStatus {
  /** True when the person's roles need a second factor and MFA_ENFORCED is on. */
  required: boolean;
  enrolled: boolean;
  backupCodesRemaining: number;
  resetRequired: boolean;
}

interface ChallengeRow {
  id: string;
  user_id: string;
  purpose: MfaPurpose;
  device_name: string | null;
  attempts: number;
  expires_at: Date;
  consumed_at: Date | null;
}

interface MfaRow {
  user_id: string;
  secret_ciphertext: string | null;
  enabled_at: Date | null;
  last_used_step: string | null;
  reset_required: boolean;
  reset_reason: 'ADMIN_RESET' | 'RECOVERY' | null;
}

/**
 * Second factor for privileged roles (ADR-004, OQ-007): TOTP plus single-use backup codes.
 * This service validates challenges; AuthService issues the session once a challenge succeeds.
 */
@Injectable()
export class MfaService {
  private cryptoInstance: MfaCrypto | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
  ) {}

  get enforced(): boolean {
    return this.config.get('MFA_ENFORCED', { infer: true });
  }

  private get crypto(): MfaCrypto {
    if (this.cryptoInstance) return this.cryptoInstance;
    const key = this.config.get('MFA_ENCRYPTION_KEY', { infer: true });
    if (!key) {
      throw new ServiceUnavailableException(
        'Two-step verification is not configured on this server',
      );
    }
    this.cryptoInstance = new MfaCrypto(key);
    return this.cryptoInstance;
  }

  /** Holds a privileged role (roles.is_privileged) through an ACTIVE membership of an ACTIVE organisation. */
  async isPrivileged(
    userId: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<boolean> {
    const rows = await manager.query<unknown[]>(
      `SELECT 1 FROM organization_memberships m
         JOIN organizations o ON o.id = m.organization_id AND o.status = 'ACTIVE'
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id AND r.is_privileged
        WHERE m.user_id = $1 AND m.status = 'ACTIVE' LIMIT 1`,
      [userId],
    );
    return rows.length > 0;
  }

  async status(userId: string): Promise<MfaStatus> {
    const [mfa] = await this.dataSource.query<MfaRow[]>(
      'SELECT * FROM user_mfa WHERE user_id = $1',
      [userId],
    );
    const [{ remaining }] = await this.dataSource.query<{ remaining: number }[]>(
      'SELECT count(*)::int AS remaining FROM mfa_backup_codes WHERE user_id = $1 AND used_at IS NULL',
      [userId],
    );
    return {
      required: this.enforced && (await this.isPrivileged(userId)),
      enrolled: Boolean(mfa?.enabled_at) && !mfa?.reset_required,
      backupCodesRemaining: remaining,
      resetRequired: Boolean(mfa?.reset_required),
    };
  }

  /**
   * Called after a correct OTP. Returns a challenge when a second factor is needed, otherwise null
   * (the caller then issues tokens as before).
   */
  async challengeIfRequired(
    userId: string,
    deviceName: string | null,
    tx: EntityManager,
  ): Promise<MfaChallengeResult | null> {
    if (!this.enforced || !(await this.isPrivileged(userId, tx))) return null;
    const [mfa] = await tx.query<MfaRow[]>('SELECT * FROM user_mfa WHERE user_id = $1', [userId]);
    const enrolled = Boolean(mfa?.enabled_at) && !mfa?.reset_required;
    const purpose: MfaPurpose = enrolled ? 'LOGIN' : 'ENROL';
    const [challenge] = await tx.query<{ id: string }[]>(
      `INSERT INTO mfa_challenges (user_id, purpose, device_name, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(secs => $4)) RETURNING id`,
      [userId, purpose, deviceName, MFA_CHALLENGE_TTL_SECONDS],
    );
    return {
      mfaRequired: true,
      mfaChallengeId: challenge.id,
      enrolmentRequired: !enrolled,
      enrolmentReason: enrolled ? null : (mfa?.reset_reason ?? 'FIRST_TIME'),
    };
  }

  /** Verifies a LOGIN challenge with a TOTP code or a backup code; consumes it on success. */
  async verifyLogin(
    challengeId: string,
    input: { code?: string; backupCode?: string },
  ): Promise<{ userId: string; deviceName: string | null; method: 'totp' | 'backup_code' }> {
    return this.withChallenge(challengeId, 'LOGIN', async (challenge, tx) => {
      const [mfa] = await tx.query<MfaRow[]>(
        'SELECT * FROM user_mfa WHERE user_id = $1 FOR UPDATE',
        [challenge.user_id],
      );
      if (!mfa?.enabled_at || !mfa.secret_ciphertext || mfa.reset_required) return null;

      if (input.backupCode && looksLikeBackupCode(input.backupCode)) {
        const used = await tx.query<{ id: string }[]>(
          `UPDATE mfa_backup_codes SET used_at = now()
            WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING id`,
          [challenge.user_id, hashBackupCode(input.backupCode)],
        );
        const rows = Array.isArray(used[0]) ? (used[0] as { id: string }[]) : used;
        return rows.length > 0
          ? {
              userId: challenge.user_id,
              deviceName: challenge.device_name,
              method: 'backup_code' as const,
            }
          : null;
      }
      if (!input.code) return null;
      const secret = this.crypto.decrypt(mfa.secret_ciphertext);
      const step = verifyTotp(
        secret,
        input.code,
        mfa.last_used_step === null ? null : Number(mfa.last_used_step),
      );
      if (step === null) return null;
      await tx.query(
        'UPDATE user_mfa SET last_used_step = $2, updated_at = now() WHERE user_id = $1',
        [challenge.user_id, step],
      );
      return {
        userId: challenge.user_id,
        deviceName: challenge.device_name,
        method: 'totp' as const,
      };
    });
  }

  /** Starts (or restarts) authenticator enrolment for an ENROL challenge. Returns the key once. */
  async startEnrolment(challengeId: string): Promise<{ otpauthUri: string; manualKey: string }> {
    return this.dataSource.transaction(async (tx) => {
      const challenge = await this.loadChallenge(tx, challengeId, 'ENROL');
      const secret = generateTotpSecret();
      const [user] = await tx.query<{ phone_e164: string }[]>(
        'SELECT phone_e164 FROM users WHERE id = $1',
        [challenge.user_id],
      );
      await tx.query(
        `INSERT INTO user_mfa (user_id, secret_ciphertext, enabled_at, last_used_step)
         VALUES ($1, $2, NULL, NULL)
         ON CONFLICT (user_id) DO UPDATE SET secret_ciphertext = EXCLUDED.secret_ciphertext,
           enabled_at = NULL, last_used_step = NULL, updated_at = now()`,
        [challenge.user_id, this.crypto.encrypt(secret)],
      );
      return {
        otpauthUri: otpauthUri(secret, `Console ${maskPhone(user.phone_e164)}`),
        manualKey: formatManualKey(secret),
      };
    });
  }

  /** Confirms enrolment with the first code; returns 8 backup codes (shown once). */
  async confirmEnrolment(
    challengeId: string,
    code: string,
  ): Promise<{ userId: string; deviceName: string | null; backupCodes: string[] }> {
    return this.withChallenge(challengeId, 'ENROL', async (challenge, tx) => {
      const [mfa] = await tx.query<MfaRow[]>(
        'SELECT * FROM user_mfa WHERE user_id = $1 FOR UPDATE',
        [challenge.user_id],
      );
      if (!mfa?.secret_ciphertext) {
        throw new ConflictException('Start enrolment first');
      }
      const step = verifyTotp(this.crypto.decrypt(mfa.secret_ciphertext), code, null);
      if (step === null) return null;
      await tx.query(
        `UPDATE user_mfa SET enabled_at = now(), last_used_step = $2, reset_required = false,
           reset_reason = NULL, updated_at = now() WHERE user_id = $1`,
        [challenge.user_id, step],
      );
      const backupCodes = await this.replaceBackupCodes(tx, challenge.user_id);
      await this.audit.record(
        {
          action: 'auth.mfa.enrolled',
          entityType: 'user',
          entityId: challenge.user_id,
          actorUserId: challenge.user_id,
          metadata: { method: 'totp', previousReset: mfa.reset_reason ?? 'NONE' },
        },
        tx,
      );
      return { userId: challenge.user_id, deviceName: challenge.device_name, backupCodes };
    });
  }

  /** Signed-in user regenerates backup codes; a current authenticator code is required. */
  async regenerateBackupCodes(userId: string, code: string): Promise<string[]> {
    return this.dataSource.transaction(async (tx) => {
      const [mfa] = await tx.query<MfaRow[]>(
        'SELECT * FROM user_mfa WHERE user_id = $1 FOR UPDATE',
        [userId],
      );
      if (!mfa?.enabled_at || !mfa.secret_ciphertext || mfa.reset_required) {
        throw new ConflictException('Two-step verification is not set up');
      }
      const step = verifyTotp(
        this.crypto.decrypt(mfa.secret_ciphertext),
        code,
        mfa.last_used_step === null ? null : Number(mfa.last_used_step),
      );
      if (step === null) throw new UnauthorizedException('That code did not work');
      await tx.query(
        'UPDATE user_mfa SET last_used_step = $2, updated_at = now() WHERE user_id = $1',
        [userId, step],
      );
      const codes = await this.replaceBackupCodes(tx, userId);
      await this.audit.record(
        {
          action: 'auth.mfa.backup_codes_regenerated',
          entityType: 'user',
          entityId: userId,
          actorUserId: userId,
        },
        tx,
      );
      return codes;
    });
  }

  /**
   * Removes a person's second factor (admin reset or approved recovery). Their next sign-in must
   * re-enrol (AU-09 / AU-05) and every active session ends (P1-D4).
   */
  async reset(
    userId: string,
    actorUserId: string,
    reason: string,
    resetReason: 'ADMIN_RESET' | 'RECOVERY',
    tx: EntityManager,
  ): Promise<void> {
    await tx.query('DELETE FROM mfa_backup_codes WHERE user_id = $1', [userId]);
    await tx.query(
      `INSERT INTO user_mfa (user_id, secret_ciphertext, enabled_at, reset_required, reset_reason)
       VALUES ($1, NULL, NULL, true, $2)
       ON CONFLICT (user_id) DO UPDATE SET secret_ciphertext = NULL, enabled_at = NULL,
         last_used_step = NULL, reset_required = true, reset_reason = $2, updated_at = now()`,
      [userId, resetReason],
    );
    await tx.query(
      'UPDATE mfa_challenges SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL',
      [userId],
    );
    await this.sessions.revokeAllForUser(userId, 'MFA_RESET', actorUserId, tx);
    await this.audit.record(
      {
        action: 'auth.mfa.reset',
        entityType: 'user',
        entityId: userId,
        actorUserId,
        reason,
        metadata: { resetReason },
      },
      tx,
    );
  }

  // ---------------------------------------------------------------------------

  private async replaceBackupCodes(tx: EntityManager, userId: string): Promise<string[]> {
    await tx.query('DELETE FROM mfa_backup_codes WHERE user_id = $1', [userId]);
    const codes = generateBackupCodes();
    for (const code of codes) {
      await tx.query('INSERT INTO mfa_backup_codes (user_id, code_hash) VALUES ($1, $2)', [
        userId,
        hashBackupCode(code),
      ]);
    }
    return codes;
  }

  private async loadChallenge(
    tx: EntityManager,
    id: string,
    purpose: MfaPurpose,
  ): Promise<ChallengeRow> {
    const [challenge] = await tx.query<ChallengeRow[]>(
      'SELECT * FROM mfa_challenges WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!challenge || challenge.purpose !== purpose || challenge.consumed_at) {
      throw new GoneException('This sign-in step has expired. Sign in again.');
    }
    if (new Date(challenge.expires_at).getTime() <= Date.now()) {
      throw new GoneException('This sign-in step has expired. Sign in again.');
    }
    if (challenge.attempts >= MFA_MAX_ATTEMPTS) {
      throw new HttpException(
        'Too many attempts. Sign in again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return challenge;
  }

  /**
   * Runs `check` for a challenge. A null result is a wrong code: the attempt is counted (in its own
   * committed transaction) and the 5th wrong code locks the challenge (AU-10).
   */
  private async withChallenge<T>(
    challengeId: string,
    purpose: MfaPurpose,
    check: (challenge: ChallengeRow, tx: EntityManager) => Promise<T | null>,
  ): Promise<T> {
    const outcome = await this.dataSource.transaction(async (tx) => {
      const challenge = await this.loadChallenge(tx, challengeId, purpose);
      const result = await check(challenge, tx);
      if (result === null) return { ok: false as const };
      await tx.query('UPDATE mfa_challenges SET consumed_at = now() WHERE id = $1', [challengeId]);
      return { ok: true as const, result };
    });
    if (outcome.ok) return outcome.result;

    const [row] = await this.dataSource.query<{ attempts: number; user_id: string }[]>(
      'UPDATE mfa_challenges SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts, user_id',
      [challengeId],
    );
    const updated = Array.isArray(row) ? (row as { attempts: number; user_id: string }[])[0] : row;
    if (updated && updated.attempts >= MFA_MAX_ATTEMPTS) {
      await this.audit.record({
        action: 'auth.mfa.locked',
        entityType: 'user',
        entityId: updated.user_id,
        actorUserId: null,
        metadata: { attempts: updated.attempts },
      });
      throw new HttpException(
        'Too many attempts. Sign in again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    throw new UnauthorizedException('That code did not work');
  }
}
