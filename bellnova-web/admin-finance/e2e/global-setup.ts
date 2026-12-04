import { request, type APIRequestContext } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  API_URL,
  DEV_OTP,
  STAFF,
  freshSignInState,
  runBackendNode,
  secretsFile,
  totp,
} from './support';

/**
 * Signs the person out everywhere, including sessions left by earlier runs. Setup only needs a session
 * to enrol, and a growing list of "e2e-setup" devices would crowd the sessions table that tests count.
 */
async function endAllSessions(
  api: APIRequestContext,
  accessToken: string | undefined,
): Promise<void> {
  if (!accessToken) return;
  const headers = { Authorization: `Bearer ${accessToken}` };
  const listed = await api.get(`${API_URL}/api/v1/auth/sessions`, { headers });
  if (listed.ok()) {
    const sessions = (await listed.json()) as { id: string; current: boolean }[];
    for (const session of sessions.filter((item) => !item.current)) {
      await api.delete(`${API_URL}/api/v1/auth/sessions/${session.id}`, { headers });
    }
  }
  await api.post(`${API_URL}/api/v1/auth/logout`, { headers });
}

/**
 * Runs once before the browser tests, against the LOCAL backend (started with MFA_ENFORCED=true):
 * 1. re-runs the admin demo seed, which resets every demo person's two-step so enrolment starts afresh;
 * 2. enrols an authenticator for each demo person through the real API and keeps the secrets in
 *    test-results/ (git-ignored), so the browser tests can compute one-time codes.
 */
export default async function globalSetup(): Promise<void> {
  // The seed boots the application once; it refuses to run outside development/test.
  runBackendNode(['-r', 'ts-node/register/transpile-only', 'src/cli/seed-admin-demo.ts']);
  freshSignInState();

  const api = await request.newContext();
  const secrets: Record<string, string> = {};
  const enrolWithApi = Object.entries(STAFF).filter(([name]) => name !== 'enrols');

  for (const [, phone] of enrolWithApi) {
    await api.post(`${API_URL}/api/v1/auth/otp/request`, { data: { phone } });
    const verified = await api.post(`${API_URL}/api/v1/auth/otp/verify`, {
      data: { phone, code: DEV_OTP, deviceName: 'e2e-setup' },
    });
    const body = (await verified.json()) as {
      mfaChallengeId?: string;
      enrolmentRequired?: boolean;
      accessToken?: string;
    };
    if (!body.mfaChallengeId) {
      // Not privileged (for example the dispatcher): no second factor, nothing to record.
      await endAllSessions(api, body.accessToken);
      continue;
    }
    const enrol = await api.post(`${API_URL}/api/v1/auth/mfa/enrol`, {
      data: { mfaChallengeId: body.mfaChallengeId },
    });
    const { manualKey } = (await enrol.json()) as { manualKey: string };
    const secret = manualKey.replace(/\s/g, '');
    const confirm = await api.post(`${API_URL}/api/v1/auth/mfa/confirm`, {
      data: { mfaChallengeId: body.mfaChallengeId, code: totp(secret) },
    });
    if (!confirm.ok()) throw new Error(`Enrolment failed for ${phone}: ${confirm.status()}`);
    secrets[phone] = secret;
    await endAllSessions(api, ((await confirm.json()) as { accessToken?: string }).accessToken);
  }

  mkdirSync(path.dirname(secretsFile), { recursive: true });
  writeFileSync(secretsFile, JSON.stringify(secrets, null, 2));
  await api.dispose();
}
