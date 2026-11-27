import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { DataSource, IsNull } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import type { AppConfigService } from '../../../config/config.helpers';
import { REDIS_CLIENT } from '../../../redis/redis.constants';
import { OtpChallenge } from './otp-challenge.entity';
import { OTP_PROVIDER, type OtpProvider } from './otp-provider';

export interface OtpRequestResult {
  expiresInSeconds: number;
  resendAvailableInSeconds: number;
}

const INVALID_CODE_MESSAGE = 'Invalid or expired code';

/**
 * Issues and verifies one-time passwords.
 *
 * - Codes are stored only as HMAC-SHA256(secret, challengeId:code).
 * - Per-phone resend cooldown and hourly cap are enforced in Redis; Redis keys
 *   contain an HMAC of the phone number, never the number itself.
 * - Each challenge allows a limited number of verification attempts.
 * - Responses are identical for known and unknown numbers (no enumeration).
 * - Codes and phone numbers are never logged.
 */
@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(OTP_PROVIDER) private readonly provider: OtpProvider,
    @Inject(ConfigService) private readonly config: AppConfigService,
  ) {}

  private get settings() {
    const config = this.config;
    return {
      length: config.get('OTP_LENGTH', { infer: true }),
      ttlSeconds: config.get('OTP_TTL_SECONDS', { infer: true }),
      maxAttempts: config.get('OTP_MAX_VERIFY_ATTEMPTS', { infer: true }),
      cooldownSeconds: config.get('OTP_RESEND_COOLDOWN_SECONDS', { infer: true }),
      maxPerHour: config.get('OTP_MAX_REQUESTS_PER_HOUR', { infer: true }),
      secret: config.get('OTP_HASH_SECRET', { infer: true }),
    };
  }

  async request(phoneE164: string): Promise<OtpRequestResult> {
    const { length, ttlSeconds, cooldownSeconds, maxPerHour } = this.settings;
    await this.enforceRateLimits(phoneE164, cooldownSeconds, maxPerHour);

    const code = this.provider.generateCode(length);
    const repo = this.dataSource.getRepository(OtpChallenge);

    const challengeId = randomUUID();
    await this.dataSource.transaction(async (tx) => {
      const challenges = tx.getRepository(OtpChallenge);
      // Only the newest challenge for a number is ever valid.
      await challenges.update({ phoneE164, consumedAt: IsNull() }, { consumedAt: new Date() });
      await challenges.insert({
        id: challengeId,
        phoneE164,
        codeHash: this.hashCode(challengeId, code),
        expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      });
    });

    try {
      await this.provider.deliver(phoneE164, code);
    } catch (error) {
      await repo.update({ id: challengeId }, { consumedAt: new Date() });
      this.logger.error(
        `OTP delivery failed via ${this.provider.name}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw new HttpException('Unable to send verification code', HttpStatus.SERVICE_UNAVAILABLE);
    }

    return { expiresInSeconds: ttlSeconds, resendAvailableInSeconds: cooldownSeconds };
  }

  /**
   * Verifies a code for the phone's newest open challenge and consumes it.
   * Throws 401 with a generic message on any failure.
   */
  async verify(phoneE164: string, code: string): Promise<void> {
    const { maxAttempts } = this.settings;

    const outcome = await this.dataSource.transaction(async (tx) => {
      const challenge = await tx
        .getRepository(OtpChallenge)
        .createQueryBuilder('c')
        .setLock('pessimistic_write')
        .where('c.phone_e164 = :phoneE164', { phoneE164 })
        .andWhere('c.consumed_at IS NULL')
        .andWhere('c.expires_at > now()')
        .orderBy('c.created_at', 'DESC')
        .getOne();

      if (!challenge) return 'invalid' as const;

      const attempts = challenge.attempts + 1;
      const matches = this.safeEqual(challenge.codeHash, this.hashCode(challenge.id, code));
      const exhausted = attempts >= maxAttempts;

      await tx
        .getRepository(OtpChallenge)
        .update(
          { id: challenge.id },
          { attempts, consumedAt: matches || exhausted ? new Date() : null },
        );
      return matches ? ('ok' as const) : ('invalid' as const);
    });

    if (outcome !== 'ok') {
      this.logger.warn('OTP verification failed');
      throw new UnauthorizedException(INVALID_CODE_MESSAGE);
    }
  }

  private async enforceRateLimits(
    phoneE164: string,
    cooldownSeconds: number,
    maxPerHour: number,
  ): Promise<void> {
    const phoneKey = createHmac('sha256', this.settings.secret).update(phoneE164).digest('hex');

    if (cooldownSeconds > 0) {
      const acquired = await this.redis.set(
        `otp:cooldown:${phoneKey}`,
        '1',
        'EX',
        cooldownSeconds,
        'NX',
      );
      if (acquired !== 'OK') {
        throw new HttpException(
          'Please wait before requesting another code',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const hourlyKey = `otp:hourly:${phoneKey}`;
    const count = await this.redis.incr(hourlyKey);
    if (count === 1) await this.redis.expire(hourlyKey, 3600);
    if (count > maxPerHour) {
      throw new HttpException(
        'Too many verification codes requested. Try again later',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private hashCode(challengeId: string, code: string): string {
    return createHmac('sha256', this.settings.secret)
      .update(`${challengeId}:${code}`)
      .digest('hex');
  }

  private safeEqual(a: string, b: string): boolean {
    const left = Buffer.from(a, 'utf8');
    const right = Buffer.from(b, 'utf8');
    return left.length === right.length && timingSafeEqual(left, right);
  }
}
