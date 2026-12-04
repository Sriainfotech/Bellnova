import { describe, expect, it, vi } from 'vitest';
import { createSessionRoutes, type CookieJar } from './routes';

function harness(backend: () => { status: number; body: unknown }) {
  const jar = new Map<string, string>();
  const cookies: CookieJar = {
    get: (name) => {
      const value = jar.get(name);
      return value ? { value } : undefined;
    },
    set: (name, value) => void jar.set(name, value),
  };
  const calls: { url: string; body: unknown; headers: Record<string, string> }[] = [];
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
      headers,
    });
    const r = backend();
    return new Response(r.body === null ? '' : JSON.stringify(r.body), { status: r.status });
  });
  const routes = createSessionRoutes({
    cookies: () => cookies,
    deviceName: 'Test app (web)',
    backendUrl: () => 'http://backend.test',
    production: false,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  return { routes, jar, calls };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://app.test/session/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json', host: 'app.test', ...headers },
    body: JSON.stringify(body),
  });

const grant = { accessToken: 'a1', refreshToken: 'r1', accessTokenExpiresInSeconds: 900 };

describe('session routes', () => {
  it('verify (otp): keeps the refresh token in the cookie and returns only the access token', async () => {
    const { routes, jar, calls } = harness(() => ({ status: 200, body: grant }));
    const res = await routes.verify(post({ phone: '+919999900001', code: '123456' }));
    expect(await res.json()).toEqual({
      status: 'authenticated',
      accessToken: 'a1',
      expiresInSeconds: 900,
    });
    expect(jar.get('bn_rt')).toBe('r1');
    expect(calls[0]?.url).toBe('http://backend.test/api/v1/auth/otp/verify');
    expect(calls[0]?.body).toEqual({
      phone: '+919999900001',
      code: '123456',
      deviceName: 'Test app (web)',
    });
  });

  it('verify (otp): returns the second-factor challenge without setting a cookie', async () => {
    const { routes, jar } = harness(() => ({
      status: 200,
      body: {
        mfaRequired: true,
        mfaChallengeId: 'c1',
        enrolmentRequired: true,
        enrolmentReason: 'ADMIN_RESET',
      },
    }));
    const body = await (await routes.verify(post({ step: 'otp', phone: '+91', code: '1' }))).json();
    expect(body).toEqual({
      status: 'second_factor_required',
      challengeId: 'c1',
      enrolmentRequired: true,
      enrolmentReason: 'ADMIN_RESET',
    });
    expect(jar.size).toBe(0);
  });

  it('verify (mfa): forwards the challenge and code, then sets the cookie', async () => {
    const { routes, jar, calls } = harness(() => ({ status: 200, body: grant }));
    const res = await routes.verify(post({ step: 'mfa', mfaChallengeId: 'c1', code: '654321' }));
    expect((await res.json()).status).toBe('authenticated');
    expect(calls[0]?.url).toBe('http://backend.test/api/v1/auth/mfa/verify');
    expect(calls[0]?.body).toEqual({ mfaChallengeId: 'c1', code: '654321' });
    expect(jar.get('bn_rt')).toBe('r1');
  });

  it('verify (mfa-confirm): returns the backup codes once, in the body', async () => {
    const { routes } = harness(() => ({
      status: 200,
      body: { ...grant, backupCodes: ['AAAA-BBBB'] },
    }));
    const res = await routes.verify(post({ step: 'mfa-confirm', mfaChallengeId: 'c1', code: '1' }));
    expect((await res.json()).backupCodes).toEqual(['AAAA-BBBB']);
  });

  it('passes backend errors through and sets no cookie', async () => {
    const { routes, jar } = harness(() => ({ status: 401, body: { error: 'UNAUTHORIZED' } }));
    const res = await routes.verify(post({ step: 'mfa', mfaChallengeId: 'c1', code: '000000' }));
    expect(res.status).toBe(401);
    expect(jar.size).toBe(0);
  });

  it('rejects an unknown step, non-JSON and cross-origin requests', async () => {
    const { routes } = harness(() => ({ status: 200, body: grant }));
    expect((await routes.verify(post({ step: 'admin-secret' }))).status).toBe(400);
    const wrongType = new Request('http://app.test/session/verify', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    });
    expect((await routes.verify(wrongType)).status).toBe(400);
    expect((await routes.refresh(post({}, { origin: 'http://evil.test' }))).status).toBe(400);
  });

  it('refresh: rotates the cookie, and clears it when the backend rejects the token', async () => {
    let answer: { status: number; body: unknown } = {
      status: 200,
      body: { accessToken: 'a2', refreshToken: 'r2', accessTokenExpiresInSeconds: 900 },
    };
    const { routes, jar } = harness(() => answer);
    jar.set('bn_rt', 'r1');
    expect(await (await routes.refresh(post({}))).json()).toEqual({
      accessToken: 'a2',
      expiresInSeconds: 900,
    });
    expect(jar.get('bn_rt')).toBe('r2');
    answer = { status: 401, body: { error: 'UNAUTHORIZED' } };
    expect((await routes.refresh(post({}))).status).toBe(401);
    expect(jar.get('bn_rt')).toBe('');
    expect((await routes.refresh(post({}))).status).toBe(401);
  });

  it('refresh: concurrent requests with the same token make one backend call', async () => {
    const { routes, jar, calls } = harness(() => ({
      status: 200,
      body: { accessToken: 'a2', refreshToken: 'r2', accessTokenExpiresInSeconds: 900 },
    }));
    jar.set('bn_rt', 'r1');
    await Promise.all([routes.refresh(post({})), routes.refresh(post({}))]);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('logout: forwards the bearer token and always clears the cookie', async () => {
    const { routes, jar, calls } = harness(() => ({ status: 204, body: null }));
    jar.set('bn_rt', 'r1');
    const res = await routes.logout(post({}, { authorization: 'Bearer abc' }));
    expect(res.status).toBe(204);
    expect(jar.get('bn_rt')).toBe('');
    expect(calls[0]?.headers.authorization).toBe('Bearer abc');
  });

  it('otpRequest: forwards only the phone number', async () => {
    const { routes, calls } = harness(() => ({
      status: 202,
      body: { resendAvailableInSeconds: 60 },
    }));
    await routes.otpRequest(post({ phone: '+919999900001', extra: 'ignored' }));
    expect(calls[0]?.body).toEqual({ phone: '+919999900001' });
  });
});
