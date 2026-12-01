import { NextResponse } from 'next/server';
import { callBackend } from '@/server/backend';
import { isSameOriginJson } from '@/server/same-origin';

/** Asks the backend to send a sign-in code. The backend decides rate limits and delivery. */
export async function POST(request: Request) {
  if (!isSameOriginJson(request)) {
    return NextResponse.json({ error: 'BAD_REQUEST' }, { status: 400 });
  }
  const { phone } = (await request.json().catch(() => ({}))) as { phone?: unknown };
  const result = await callBackend('/api/v1/auth/otp/request', { body: { phone } });
  return NextResponse.json(result.body, { status: result.status });
}
