import { test as base, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const backendDir =
  process.env.E2E_BACKEND_DIR ?? path.resolve(__dirname, '../../../bellnova-backend');

/**
 * Clears the per-number sign-in counters (cooldown and hourly cap) in the LOCAL test Redis before every
 * test, so the backend keeps its real limits while tests sign in as often as they need. The backend
 * script refuses to run outside development/test or against a non-local Redis.
 */
export function resetSignInCounters(): void {
  execFileSync(process.execPath, ['scripts/reset-otp-counters.mjs'], {
    cwd: backendDir,
    stdio: 'pipe',
  });
}

export const test = base.extend<{ freshSignInLimits: void }>({
  freshSignInLimits: [
    async ({}, use) => {
      resetSignInCounters();
      await use();
    },
    { auto: true },
  ],
});

export { expect };
