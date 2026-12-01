import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import type { components } from '@/api/schema';
import { callBackend } from '@/server/backend';
import { clearRefreshToken, readRefreshToken, writeRefreshToken } from '@/server/refresh-cookie';
import { isSameOriginJson } from '@/server/same-origin';
import { createSingleFlight } from '@/server/single-flight';

type TokenResponse = components['schemas']['TokenResponse'];

const singleFlight = createSingleFlight<{ status: number; body: unknown }>();

/**
 * Rotates the session. Refresh tokens are single-use, so the new one replaces the cookie
 * immediately; if the backend rejects the token the cookie is cleared and the user signs in again.
 * Concurrent requests carrying the same token share one backend call (see single-flight.ts).
 */
export async function POST(request: Request) {
  if (!isSameOriginJson(request)) {
    return NextResponse.json({ error: 'BAD_REQUEST' }, { status: 400 });
  }
  const refreshToken = await readRefreshToken();
  if (!refreshToken) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });

  const key = createHash('sha256').update(refreshToken).digest('hex');
  const result = await singleFlight(key, () =>
    callBackend('/api/v1/auth/refresh', { body: { refreshToken } }),
  );
  if (result.status !== 200) {
    if (result.status === 401 || result.status === 403) await clearRefreshToken();
    return NextResponse.json(result.body ?? { error: 'UNAUTHORIZED' }, { status: result.status });
  }
  const tokens = result.body as TokenResponse;
  await writeRefreshToken(tokens.refreshToken);
  return NextResponse.json({
    accessToken: tokens.accessToken,
    expiresInSeconds: tokens.accessTokenExpiresInSeconds,
  });
}
