import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against a REAL backend (not mocks). Start it with MFA_ENFORCED=true and seed the
 * demo staff first (`npm run seed:admin-demo` in bellnova-backend); see docs/development/SETUP.md.
 * The web app is started for you on port 3003. globalSetup enrols each demo person's authenticator
 * through the API, so the browser tests can compute one-time codes.
 */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3003';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: BASE_URL, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'npm run build && npm run start',
        url: BASE_URL,
        reuseExistingServer: true,
        timeout: 240_000,
      },
});
