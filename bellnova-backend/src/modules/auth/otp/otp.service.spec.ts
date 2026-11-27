import { HttpException, HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import type { DataSource } from 'typeorm';
import type { OtpProvider } from './otp-provider';
import { OtpService } from './otp.service';

const SETTINGS: Record<string, unknown> = {
  OTP_LENGTH: 6,
  OTP_TTL_SECONDS: 300,
  OTP_MAX_VERIFY_ATTEMPTS: 5,
  OTP_RESEND_COOLDOWN_SECONDS: 60,
  OTP_MAX_REQUESTS_PER_HOUR: 3,
  OTP_HASH_SECRET: 'unit_test_otp_hash_secret_0123456789abcdef',
};

const PHONE = '+919900000099';

function build(redisState: { cooldownTaken?: boolean; hourlyCount?: number } = {}) {
  const keys: string[] = [];
  const redis = {
    set: jest.fn((key: string) => {
      keys.push(key);
      return Promise.resolve(redisState.cooldownTaken ? null : 'OK');
    }),
    incr: jest.fn((key: string) => {
      keys.push(key);
      return Promise.resolve(redisState.hourlyCount ?? 1);
    }),
    expire: jest.fn(() => Promise.resolve(1)),
  };
  const repo = { update: jest.fn(), insert: jest.fn() };
  const dataSource = {
    transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ getRepository: () => repo }),
    ),
    getRepository: () => repo,
  };
  const provider: OtpProvider = {
    name: 'test',
    generateCode: jest.fn(() => '123456'),
    deliver: jest.fn(() => Promise.resolve()),
  };
  const config = { get: (key: string) => SETTINGS[key] } as unknown as ConfigService;
  const service = new OtpService(
    dataSource as unknown as DataSource,
    redis as unknown as Redis,
    provider,
    config as never,
  );
  return { service, redis, repo, provider, keys };
}

describe('OtpService.request', () => {
  it('stores only an HMAC of the code and delivers it', async () => {
    const { service, repo, provider } = build();
    const result = await service.request(PHONE);

    expect(result).toEqual({ expiresInSeconds: 300, resendAvailableInSeconds: 60 });
    const inserted = (repo.insert.mock.calls[0] as [{ codeHash: string }])[0];
    expect(inserted.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(inserted)).not.toContain('123456');
    expect(provider.deliver).toHaveBeenCalledWith(PHONE, '123456');
  });

  it('never puts the phone number into Redis keys', async () => {
    const { service, keys } = build();
    await service.request(PHONE);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key).not.toContain('9900000099');
  });

  it('enforces the resend cooldown with 429', async () => {
    const { service, provider } = build({ cooldownTaken: true });
    await expect(service.request(PHONE)).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
    expect(provider.deliver).not.toHaveBeenCalled();
  });

  it('enforces the hourly cap with 429', async () => {
    const { service, provider } = build({ hourlyCount: 4 });
    const error = (await service.request(PHONE).catch((e: unknown) => e)) as HttpException;
    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(provider.deliver).not.toHaveBeenCalled();
  });

  it('invalidates the challenge and returns 503 when delivery fails', async () => {
    const { service, provider, repo } = build();
    (provider.deliver as jest.Mock).mockRejectedValueOnce(new Error('gateway down'));
    await expect(service.request(PHONE)).rejects.toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
    });
    expect(repo.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: expect.any(String) }),
      expect.objectContaining({ consumedAt: expect.any(Date) }),
    );
  });
});
