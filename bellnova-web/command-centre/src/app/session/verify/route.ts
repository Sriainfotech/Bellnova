import { NextResponse } from 'next/server';
import type { components } from '@/api/schema';
import { callBackend } from '@/server/backend';
import { writeRefreshToken } from '@/server/refresh-cookie';
import { isSameOriginJson } from '@/server/same-origin';

type TokenResponse = components['schemas']['TokenResponse'];

/**
 * Verifies the code with the backend. The refresh token goes into an HTTP-only cookie; only the
 * short-lived access token is returned to the browser.
 *
 * Second factor (OQ-007): when the backend adds a challenge step, it will be returned here as
 * `{ status: 'second_factor_required', ... }` without setting a cookie (see src/auth/login-flow.ts).
 */
export async function POST(request: Request) {
  if (!isSameOriginJson(request)) {
    return NextResponse.json({ error: 'BAD_REQUEST' }, { status: 400 });
  }
  const { phone, code } = (await request.json().catch(() => ({}))) as {
    phone?: unknown;
    code?: unknown;
  };
  const result = await callBackend('/api/v1/auth/otp/verify', {
    body: { phone, code, deviceName: 'Command Centre (web)' },
  });
  if (result.status !== 200) return NextResponse.json(result.body, { status: result.status });

  const tokens = result.body as TokenResponse;
  await writeRefreshToken(tokens.refreshToken);
  return NextResponse.json({
    status: 'authenticated',
    accessToken: tokens.accessToken,
    expiresInSeconds: tokens.accessTokenExpiresInSeconds,
  });
}
