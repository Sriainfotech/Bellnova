import type { VerifyOutcome } from './login-flow';

/**
 * Browser calls to the app's own /session routes (ADR-002). Nothing here decides anything: it moves
 * the person's input to the route and returns what the backend answered.
 */
export type SessionResult<T = unknown> = { ok: boolean; status: number; body: T };

export async function postJson<T = unknown>(url: string, body: unknown): Promise<SessionResult<T>> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
  const parsed = (await response.json().catch(() => null)) as T;
  return { ok: response.ok, status: response.status, body: parsed };
}

export type OtpRequestBody = { resendAvailableInSeconds: number; expiresInSeconds: number };

export const requestCode = (phone: string) =>
  postJson<OtpRequestBody>('/session/otp-request', { phone });

export const verifyOtp = (phone: string, code: string) =>
  postJson<VerifyOutcome>('/session/verify', { step: 'otp', phone, code });

/** Second step of sign-in with an authenticator code or one of the saved backup codes. */
export const verifyTwoStep = (
  challengeId: string,
  input: { code: string } | { backupCode: string },
) =>
  postJson<Extract<VerifyOutcome, { status: 'authenticated' }>>('/session/verify', {
    step: 'mfa',
    mfaChallengeId: challengeId,
    ...input,
  });

/** Confirms authenticator set-up with the first code; the answer includes the backup codes (shown once). */
export const confirmTwoStep = (challengeId: string, code: string) =>
  postJson<Extract<VerifyOutcome, { status: 'authenticated' }> & { backupCodes: string[] }>(
    '/session/verify',
    { step: 'mfa-confirm', mfaChallengeId: challengeId, code },
  );

export const endSession = (accessToken: string | null) =>
  fetch('/session/logout', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: '{}',
    credentials: 'same-origin',
  });
