import { NextResponse } from 'next/server';
import { callBackend } from '@/server/backend';
import { clearRefreshToken } from '@/server/refresh-cookie';
import { isSameOriginJson } from '@/server/same-origin';

/** Ends the session on the backend (best effort) and always clears the cookie. */
export async function POST(request: Request) {
  if (!isSameOriginJson(request)) {
    return NextResponse.json({ error: 'BAD_REQUEST' }, { status: 400 });
  }
  const authorization = request.headers.get('authorization');
  if (authorization) {
    await callBackend('/api/v1/auth/logout', { headers: { authorization } }).catch(() => undefined);
  }
  await clearRefreshToken();
  return new NextResponse(null, { status: 204 });
}
