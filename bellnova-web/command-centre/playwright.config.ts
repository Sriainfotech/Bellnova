import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against a REAL backend (not mocks): start the backend and seed demo staff
 * first (`npm run seed:demo-staff` in bellnova-backend), see docs/development/SETUP.md.
 * The web app is started for you on port 3002.
 */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3002';

export default defineConfig({
  testDir: './e2e',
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
        // Polling every 1.5 s (not the production 5 s) keeps the connection-drop tests quick.
        env: { NEXT_PUBLIC_LIVE_POLL_MS: '1500' },
        timeout: 240_000,
      },
});
