import { test as base, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createSeeder } from './backend-api';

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

export const test = base.extend<{
  freshSignInLimits: void;
  /** Creates bookings through the real backend and cancels them after the test. */
  seed: ReturnType<typeof createSeeder>;
}>({
  seed: async ({ playwright }, provide) => {
    const api = await playwright.request.newContext();
    const seeder = createSeeder(api);
    await provide(seeder);
    await seeder.cleanUp();
    await api.dispose();
  },
  freshSignInLimits: [
    async ({}, provide) => {
      resetSignInCounters();
      await provide();
    },
    { auto: true },
  ],
});

export { expect };
