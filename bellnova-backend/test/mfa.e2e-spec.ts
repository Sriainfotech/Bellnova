import type { INestApplication } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { base32Decode, hotp, timeStep } from '../src/modules/auth/mfa/totp';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';

/**
 * Two-step verification for privileged roles (Admin console Phase 1: P1-02, P1-03, P1-04, ADR-004).
 * This suite turns MFA_ENFORCED on for its own app instance and restores the setting afterwards.
 */
// ConfigModule loads .env when AppModule is first imported, so the sign-in code is read lazily.
const devCode = (): string => process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9199${randomInt(10_000_000, 99_999_999)}`;

interface VerifyBody {
  accessToken?: string;
  refreshToken?: string;
  mfaRequired?: boolean;
  mfaChallengeId?: string;
  enrolmentRequired?: boolean;
  enrolmentReason?: string | null;
}

describe('Two-step verification (e2e)', () => {
  let app: INestApplication<App>;
  let http: () => ReturnType<typeof request>;
  let dataSource: DataSource;
  const previous = process.env.MFA_ENFORCED;

  const financePhone = newPhone();
  const superAdminPhone = newPhone();
  let financeUserId: string;
  let secret: Buffer;

  const otpVerify = async (phone: string): Promise<VerifyBody> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    const res = await http()
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code: devCode(), deviceName: 'mfa-e2e' })
      .expect(200);
    return res.body as VerifyBody;
  };
  const lastStep = async (userId: string): Promise<number> => {
    const [row] = await dataSource.query<{ last_used_step: string }[]>(
      'SELECT last_used_step FROM user_mfa WHERE user_id = $1',
      [userId],
    );
    return Number(row.last_used_step);
  };
  /**
   * A valid code the server has not seen yet. Only two distinct unused codes fit in one 30-second
   * window, so the stored "last used step" is rewound first, as if time had passed.
   */
  const freshCode = async (userId: string): Promise<string> => {
    await dataSource.query('UPDATE user_mfa SET last_used_step = $2 WHERE user_id = $1', [
      userId,
      timeStep() - 2,
    ]);
    return hotp(secret, timeStep());
  };

  beforeAll(async () => {
    // Configuration is validated when AppModule is first imported, so set the flag first and import after.
    process.env.MFA_ENFORCED = 'true';
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createTestApp } = require('./create-test-app') as typeof import('./create-test-app');
    app = await createTestApp();
    http = () => request(app.getHttpServer());
    dataSource = app.get(DataSource);
    const platform = await dataSource
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const memberships = app.get(MembershipsService);
    financeUserId = (
      await memberships.addMember(platform.id, financePhone, ['FINANCE'], null, {
        reason: 'mfa e2e seed',
      })
    ).userId;
    await memberships.addMember(platform.id, superAdminPhone, ['SUPER_ADMIN'], null, {
      reason: 'mfa e2e seed',
    });
  });

  afterAll(async () => {
    await app?.close();
    if (previous === undefined) delete process.env.MFA_ENFORCED;
    else process.env.MFA_ENFORCED = previous;
  });

  it('signs in a non-privileged person with the one-time code only', async () => {
    const body = await otpVerify(newPhone());
    expect(body.accessToken).toBeDefined();
    expect(body.mfaRequired).toBeUndefined();
  });

  it('asks a privileged person to enrol first, issuing no tokens yet', async () => {
    const body = await otpVerify(financePhone);
    expect(body).toMatchObject({
      mfaRequired: true,
      enrolmentRequired: true,
      enrolmentReason: 'FIRST_TIME',
    });
    expect(body.accessToken).toBeUndefined();
    expect(body.refreshToken).toBeUndefined();
  });

  it('enrols: key shown, wrong code refused, right code activates and returns 8 backup codes once', async () => {
    const { mfaChallengeId } = await otpVerify(financePhone);
    await http()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaChallengeId, code: '123456' })
      .expect(410);

    const enrol = await http().post('/api/v1/auth/mfa/enrol').send({ mfaChallengeId }).expect(200);
    const uri = new URL(enrol.body.otpauthUri as string);
    expect(uri.protocol).toBe('otpauth:');
    secret = base32Decode(uri.searchParams.get('secret') as string);
    expect((enrol.body.manualKey as string).replace(/ /g, '')).toBe(uri.searchParams.get('secret'));

    const right = hotp(secret, timeStep());
    const wrong = right === '000000' ? '111111' : '000000';
    await http().post('/api/v1/auth/mfa/confirm').send({ mfaChallengeId, code: wrong }).expect(401);
    const confirm = await http()
      .post('/api/v1/auth/mfa/confirm')
      .send({ mfaChallengeId, code: right })
      .expect(200);
    expect(confirm.body.accessToken).toBeDefined();
    expect(confirm.body.backupCodes).toHaveLength(8);

    // Stored safely: the secret is encrypted and backup codes are hashes.
    const [mfa] = await dataSource.query<{ secret_ciphertext: string; enabled_at: Date | null }[]>(
      'SELECT secret_ciphertext, enabled_at FROM user_mfa WHERE user_id = $1',
      [financeUserId],
    );
    expect(mfa.enabled_at).not.toBeNull();
    expect(mfa.secret_ciphertext.startsWith('v1.')).toBe(true);
    expect(mfa.secret_ciphertext).not.toContain(uri.searchParams.get('secret'));
    const codes = await dataSource.query<{ code_hash: string }[]>(
      'SELECT code_hash FROM mfa_backup_codes WHERE user_id = $1',
      [financeUserId],
    );
    expect(codes).toHaveLength(8);
    for (const c of codes) {
      expect(c.code_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(confirm.body.backupCodes).not.toContain(c.code_hash);
    }

    // The challenge is single-use.
    await http().post('/api/v1/auth/mfa/confirm').send({ mfaChallengeId, code: right }).expect(410);

    // /users/me reports the state (UI hint only).
    const me = await http()
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${confirm.body.accessToken as string}`)
      .expect(200);
    expect(me.body.mfa).toEqual({
      required: true,
      enrolled: true,
      backupCodesRemaining: 8,
      resetRequired: false,
    });

    (globalThis as { __backup?: string[] }).__backup = confirm.body.backupCodes as string[];
  });

  it('requires the authenticator on the next sign-in and refuses a replayed step', async () => {
    const challenge = await otpVerify(financePhone);
    expect(challenge).toMatchObject({
      mfaRequired: true,
      enrolmentRequired: false,
      enrolmentReason: null,
    });
    const used = hotp(secret, await lastStep(financeUserId));
    await http()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaChallengeId: challenge.mfaChallengeId, code: used })
      .expect(401);
    const ok = await http()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaChallengeId: challenge.mfaChallengeId, code: await freshCode(financeUserId) })
      .expect(200);
    expect(ok.body.accessToken).toBeDefined();
  });

  it('accepts a backup code once', async () => {
    const backup = ((globalThis as { __backup?: string[] }).__backup ?? [])[0];
    const first = await otpVerify(financePhone);
    await http()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaChallengeId: first.mfaChallengeId, backupCode: backup.toLowerCase() })
      .expect(200);
    const second = await otpVerify(financePhone);
    await http()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaChallengeId: second.mfaChallengeId, backupCode: backup })
      .expect(401);
  });

  it('rejects a request with both or neither of code and backupCode', async () => {
    const { mfaChallengeId } = await otpVerify(financePhone);
    await http().post('/api/v1/auth/mfa/verify').send({ mfaChallengeId }).expect(400);
    await http()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaChallengeId, code: '123456', backupCode: 'AAAA-BBBB' })
      .expect(400);
  });

  it('locks the challenge after 5 wrong codes (AU-10), even for a right code', async () => {
    const { mfaChallengeId } = await otpVerify(financePhone);
    const right = await freshCode(financeUserId);
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 1; i <= 4; i++) {
      await http()
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaChallengeId, code: wrong })
        .expect(401);
    }
    await http().post('/api/v1/auth/mfa/verify').send({ mfaChallengeId, code: wrong }).expect(429);
    await http().post('/api/v1/auth/mfa/verify').send({ mfaChallengeId, code: right }).expect(429);
    const [audit] = await dataSource.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'auth.mfa.locked' AND entity_id = $1`,
      [financeUserId],
    );
    expect(audit.n).toBeGreaterThanOrEqual(1);
  });

  it('regenerates backup codes only with a current authenticator code', async () => {
    const challenge = await otpVerify(financePhone);
    const tokens = await http()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaChallengeId: challenge.mfaChallengeId, code: await freshCode(financeUserId) })
      .expect(200);
    const auth = { Authorization: `Bearer ${tokens.body.accessToken as string}` };
    await http()
      .post('/api/v1/auth/mfa/backup-codes')
      .set(auth)
      .send({ code: '000000' })
      .expect(401);
    const fresh = await http()
      .post('/api/v1/auth/mfa/backup-codes')
      .set(auth)
      .send({ code: await freshCode(financeUserId) })
      .expect(200);
    expect(fresh.body.backupCodes).toHaveLength(8);
  });

  it('an admin reset ends sessions and forces re-enrolment (AU-09)', async () => {
    const challenge = await otpVerify(financePhone);
    const financeTokens = await http()
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaChallengeId: challenge.mfaChallengeId, code: await freshCode(financeUserId) })
      .expect(200);

    // The Super Admin enrols too (MFA is enforced for them), then resets the finance user.
    const saChallenge = await otpVerify(superAdminPhone);
    const enrol = await http()
      .post('/api/v1/auth/mfa/enrol')
      .send({ mfaChallengeId: saChallenge.mfaChallengeId })
      .expect(200);
    const saSecret = base32Decode(
      new URL(enrol.body.otpauthUri as string).searchParams.get('secret') as string,
    );
    const sa = await http()
      .post('/api/v1/auth/mfa/confirm')
      .send({ mfaChallengeId: saChallenge.mfaChallengeId, code: hotp(saSecret, timeStep()) })
      .expect(200);
    const saAuth = { Authorization: `Bearer ${sa.body.accessToken as string}` };

    await http()
      .post(`/api/v1/iam/staff/${financeUserId}/mfa-reset`)
      .set(saAuth)
      .send({})
      .expect(400);
    await http()
      .post(`/api/v1/iam/staff/${financeUserId}/mfa-reset`)
      .set(saAuth)
      .send({ reason: 'Lost phone; identity confirmed by a call' })
      .expect(204);

    await http()
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${financeTokens.body.accessToken as string}`)
      .expect(401);
    const again = await otpVerify(financePhone);
    expect(again).toMatchObject({
      mfaRequired: true,
      enrolmentRequired: true,
      enrolmentReason: 'ADMIN_RESET',
    });
    const [{ n }] = await dataSource.query<{ n: number }[]>(
      'SELECT count(*)::int AS n FROM mfa_backup_codes WHERE user_id = $1',
      [financeUserId],
    );
    expect(n).toBe(0);
  });
});
