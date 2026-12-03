import { expect, test as base, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Fictional demo staff created by `npm run seed:admin-demo` in the backend. */
export const STAFF = {
  superAdmin: '+919999910001',
  superAdmin2: '+919999910002',
  compliance: '+919999910003',
  financeA: '+919999910004',
  financeB: '+919999910005',
  dispatcher: '+919999910006',
  /** Enrols its authenticator through the screens, in the test itself. */
  enrols: '+919999910009',
} as const;

export const DEV_OTP = process.env.E2E_DEV_OTP ?? '246810';
export const API_URL = process.env.E2E_API_URL ?? 'http://localhost:3000';

export const backendDir =
  process.env.E2E_BACKEND_DIR ?? path.resolve(__dirname, '../../../bellnova-backend');
export const secretsFile = path.resolve(__dirname, '../test-results/e2e-secrets.json');

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Decode(input: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of input.replace(/[\s=-]/g, '').toUpperCase()) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('Invalid base32 character');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** RFC 6238: the code an authenticator app shows now (HMAC-SHA1, 30 s, 6 digits). */
export function totp(secretBase32: string, nowMs: number = Date.now()): string {
  const counter = Math.floor(nowMs / 1000 / 30);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', base32Decode(secretBase32)).update(message).digest();
  const offset = digest.readUInt8(digest.length - 1) & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, '0');
}

/** Runs `node <args>` inside the backend folder (local test support scripts only). */
export function runBackendNode(args: string[]): void {
  execFileSync(process.execPath, args, { cwd: backendDir, stdio: 'pipe' });
}

/**
 * Local test databases only (the scripts refuse anything else): clears sign-in limits and lets the same
 * authenticator code be used again, so tests sign in as often as they need while the real rules stay on.
 */
export function freshSignInState(): void {
  runBackendNode(['scripts/reset-otp-counters.mjs']);
  runBackendNode(['scripts/rewind-mfa-steps.mjs']);
}

export function secretFor(phone: string): string {
  const all = JSON.parse(readFileSync(secretsFile, 'utf8')) as Record<string, string>;
  const secret = all[phone];
  if (!secret) throw new Error(`No authenticator secret recorded for ${phone}`);
  return secret;
}

export const test = base.extend<{ freshState: void }>({
  freshState: [
    async ({}, provide) => {
      freshSignInState();
      await provide();
    },
    { auto: true },
  ],
});
export { expect };

/** Signs in through the screens: mobile code, then the authenticator code. Ends on the console. */
export async function signIn(page: Page, phone: string, returnTo?: string): Promise<void> {
  await page.goto(returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : '/login');
  await page.getByLabel('Mobile number').fill(phone);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('One-time code').fill(DEV_OTP);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Verification code').fill(totp(secretFor(phone)));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
}
