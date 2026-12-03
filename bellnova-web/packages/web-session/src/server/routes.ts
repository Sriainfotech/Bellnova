import { createHash } from 'node:crypto';
import { isSameOriginJson } from './same-origin';
import { createSingleFlight } from './single-flight';

/**
 * The four /session routes as framework-neutral handlers (ADR-002, ADR-012). They do ONE thing: move
 * tokens between the browser and the backend. The refresh token lives only in an HTTP-only cookie;
 * the short-lived access token is returned to the browser and kept in memory.
 *
 * No business logic belongs here: no permission checks, no data. The apps' guard test fails if a fifth
 * route appears under /session.
 */

/** The part of Next.js's cookie jar the routes use (so this package needs no Next.js import). */
export type CookieJar = {
  get(name: string): { value: string } | undefined;
  set(
    name: string,
    value: string,
    options: {
      httpOnly: boolean;
      secure: boolean;
      sameSite: 'strict';
      path: string;
      maxAge: number;
    },
  ): void;
};

export type SessionRoutesConfig = {
  /** `cookies` from "next/headers". */
  cookies: () => Promise<CookieJar> | CookieJar;
  /** Shown in the person's session list, e.g. "Admin console (web)". */
  deviceName: string;
  /** Server-side base URL of the backend (never exposed to the browser). */
  backendUrl?: () => string;
  /** Secure cookie and the __Secure- prefix. Defaults to NODE_ENV === 'production'. */
  production?: boolean;
  fetchImpl?: typeof fetch;
};

type BackendResult = { status: number; body: unknown };
type Grant = { accessToken: string; refreshToken: string; accessTokenExpiresInSeconds: number };
type MfaChallenge = {
  mfaRequired: true;
  mfaChallengeId: string;
  enrolmentRequired: boolean;
  enrolmentReason: 'FIRST_TIME' | 'ADMIN_RESET' | 'RECOVERY' | null;
};

const COOKIE_PATH = '/session';
const THIRTY_DAYS = 60 * 60 * 24 * 30;
const json = (body: unknown, status = 200) => Response.json(body, { status });
const bad = () => json({ error: 'BAD_REQUEST' }, 400);

export function createSessionRoutes(config: SessionRoutesConfig) {
  const production = config.production ?? process.env.NODE_ENV === 'production';
  const cookieName = production ? '__Secure-bn_rt' : 'bn_rt';
  const doFetch = config.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const singleFlight = createSingleFlight<BackendResult>();

  const options = (maxAge: number) => ({
    httpOnly: true,
    secure: production,
    sameSite: 'strict' as const,
    path: COOKIE_PATH,
    maxAge,
  });
  const readRefreshToken = async () => (await config.cookies()).get(cookieName)?.value;
  // The max age is an upper bound only: the backend decides when a refresh token really expires.
  const writeRefreshToken = async (token: string) =>
    (await config.cookies()).set(cookieName, token, options(THIRTY_DAYS));
  const clearRefreshToken = async () => (await config.cookies()).set(cookieName, '', options(0));

  async function callBackend(
    path: string,
    init: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<BackendResult> {
    const base = config.backendUrl?.() ?? process.env.BACKEND_URL ?? 'http://localhost:3000';
    const response = await doFetch(`${base.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { status: response.status, body };
  }

  async function authenticated(grant: Grant, extra: Record<string, unknown> = {}) {
    await writeRefreshToken(grant.refreshToken);
    return json({
      status: 'authenticated',
      accessToken: grant.accessToken,
      expiresInSeconds: grant.accessTokenExpiresInSeconds,
      ...extra,
    });
  }

  /** Asks the backend to send a sign-in code. The backend decides rate limits and delivery. */
  async function otpRequest(request: Request): Promise<Response> {
    if (!isSameOriginJson(request)) return bad();
    const { phone } = (await request.json().catch(() => ({}))) as { phone?: unknown };
    const result = await callBackend('/api/v1/auth/otp/request', { body: { phone } });
    return json(result.body, result.status);
  }

  /**
   * Forwards one sign-in step (`step`): `otp` (one-time code), `mfa` (authenticator or backup code) or
   * `mfa-confirm` (first code after authenticator set-up). Tokens go into the cookie; a second-factor
   * challenge is returned without setting one.
   */
  async function verify(request: Request): Promise<Response> {
    if (!isSameOriginJson(request)) return bad();
    const input = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const step = input.step ?? 'otp';

    if (step === 'otp') {
      const result = await callBackend('/api/v1/auth/otp/verify', {
        body: { phone: input.phone, code: input.code, deviceName: config.deviceName },
      });
      if (result.status !== 200) return json(result.body, result.status);
      const body = result.body as Partial<Grant> & Partial<MfaChallenge>;
      if (body.mfaRequired && body.mfaChallengeId) {
        return json({
          status: 'second_factor_required',
          challengeId: body.mfaChallengeId,
          enrolmentRequired: Boolean(body.enrolmentRequired),
          enrolmentReason: body.enrolmentReason ?? null,
        });
      }
      if (!body.refreshToken || !body.accessToken) return json({ error: 'BAD_GATEWAY' }, 502);
      return authenticated(body as Grant);
    }

    if (step === 'mfa') {
      const result = await callBackend('/api/v1/auth/mfa/verify', {
        body: {
          mfaChallengeId: input.mfaChallengeId,
          code: input.code,
          backupCode: input.backupCode,
        },
      });
      if (result.status !== 200) return json(result.body, result.status);
      return authenticated(result.body as Grant);
    }

    if (step === 'mfa-confirm') {
      const result = await callBackend('/api/v1/auth/mfa/confirm', {
        body: { mfaChallengeId: input.mfaChallengeId, code: input.code },
      });
      if (result.status !== 200) return json(result.body, result.status);
      const body = result.body as Grant & { backupCodes: string[] };
      return authenticated(body, { backupCodes: body.backupCodes });
    }
    return bad();
  }

  /**
   * Rotates the session. Refresh tokens are single-use, so the new one replaces the cookie
   * immediately; if the backend rejects the token the cookie is cleared and the user signs in again.
   * Concurrent requests carrying the same token share one backend call (see single-flight.ts).
   */
  async function refresh(request: Request): Promise<Response> {
    if (!isSameOriginJson(request)) return bad();
    const refreshToken = await readRefreshToken();
    if (!refreshToken) return json({ error: 'UNAUTHORIZED' }, 401);

    const key = createHash('sha256').update(refreshToken).digest('hex');
    const result = await singleFlight(key, () =>
      callBackend('/api/v1/auth/refresh', { body: { refreshToken } }),
    );
    if (result.status !== 200) {
      if (result.status === 401 || result.status === 403) await clearRefreshToken();
      return json(result.body ?? { error: 'UNAUTHORIZED' }, result.status);
    }
    const tokens = result.body as Grant;
    await writeRefreshToken(tokens.refreshToken);
    return json({
      accessToken: tokens.accessToken,
      expiresInSeconds: tokens.accessTokenExpiresInSeconds,
    });
  }

  /** Ends the session on the backend (best effort) and always clears the cookie. */
  async function logout(request: Request): Promise<Response> {
    if (!isSameOriginJson(request)) return bad();
    const authorization = request.headers.get('authorization');
    if (authorization) {
      await callBackend('/api/v1/auth/logout', { headers: { authorization } }).catch(
        () => undefined,
      );
    }
    await clearRefreshToken();
    return new Response(null, { status: 204 });
  }

  return { otpRequest, verify, refresh, logout, cookieName };
}
