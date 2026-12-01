import 'server-only';
import { cookies } from 'next/headers';

/**
 * The refresh token lives only in this HTTP-only cookie, so browser scripts can never read it
 * (a script-injection bug cannot steal a long-lived credential). The short-lived access token
 * is kept in browser memory by the client.
 */
// In production the browser also enforces the __Secure- prefix: the cookie is only accepted over HTTPS.
// (__Host- would be stricter but needs Path=/, and this cookie is deliberately limited to /session.)
export const REFRESH_COOKIE = process.env.NODE_ENV === 'production' ? '__Secure-bn_rt' : 'bn_rt';

const PATH = '/session';

function options(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: PATH,
    maxAge,
  };
}

export async function readRefreshToken(): Promise<string | undefined> {
  return (await cookies()).get(REFRESH_COOKIE)?.value;
}

export async function writeRefreshToken(token: string): Promise<void> {
  // The max age is an upper bound only: the backend decides when a refresh token really expires.
  (await cookies()).set(REFRESH_COOKIE, token, options(60 * 60 * 24 * 30));
}

export async function clearRefreshToken(): Promise<void> {
  (await cookies()).set(REFRESH_COOKIE, '', options(0));
}
