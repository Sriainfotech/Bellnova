import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expectNoA11yViolations } from './a11y';
import { expect, test } from './fixtures';
import { DEMO, signIn } from './helpers';

/**
 * Performance under load: about 500 active bookings and 100 vehicles on shift (backend `seed:volume`,
 * development/test only). Runs last (file name order) and always removes the load afterwards.
 */
const backendDir =
  process.env.E2E_BACKEND_DIR ?? path.resolve(__dirname, '../../../bellnova-backend');
const seedVolume = (...args: string[]) =>
  execFileSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['run', 'seed:volume', '--silent', '--', ...args],
    {
      cwd: backendDir,
      stdio: 'pipe',
      shell: process.platform === 'win32',
    },
  );

test.describe('with about 500 active bookings and 100 vehicles', () => {
  test.beforeAll(() => {
    test.setTimeout(180_000);
    seedVolume();
  });
  test.afterAll(() => {
    seedVolume('--remove');
  });

  test('live operations is usable in under 1.5 s, and the booking detail too', async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page, DEMO.dispatcher);

    const started = Date.now();
    await page.goto('/');
    await expect(page.getByTestId('queue-row').first()).toBeVisible({ timeout: 1_500 });
    await expect(page.getByText('Active bookings', { exact: true })).toBeVisible();
    const home = Date.now() - started;

    const opened = Date.now();
    await page.getByTestId('queue-row').first().getByRole('link').click();
    await expect(page.getByRole('list', { name: /booking timeline/i })).toBeVisible({
      timeout: 1_500,
    });
    const detail = Date.now() - opened;

    test
      .info()
      .annotations.push({
        type: 'volume-usable-ms',
        description: `home ${home}, detail ${detail}`,
      });
    expect(home).toBeLessThan(1_500);
    expect(detail).toBeLessThan(1_500);
  });

  test('pages the queue: one page on screen, the rest on request, and the counts cover everything', async ({
    page,
  }) => {
    await signIn(page, DEMO.dispatcher);
    await expect(page.getByTestId('queue-row')).toHaveCount(100);
    const total = await page.getByText(/^Showing 100 of \d+\.$/).innerText();
    expect(Number(/of (\d+)\./.exec(total)?.[1])).toBeGreaterThanOrEqual(500); // not capped at 500
    await page.getByRole('button', { name: /Show \d+ more/ }).click();
    await expect(page.getByTestId('queue-row')).toHaveCount(200);
  });

  test('a new booking is on screen within 2 s (the active count and the list follow the backend)', async ({
    page,
    seed,
  }) => {
    test.setTimeout(120_000);
    await signIn(page, DEMO.dispatcher);
    const activeTile = page
      .locator('.stat-tile', { hasText: 'Active bookings' })
      .locator('.stat-value');
    await expect(page.getByRole('status').filter({ hasText: /Live$/ })).toBeVisible();
    const before = Number(await activeTile.innerText());

    await seed.patientBooking();
    const started = Date.now();
    await expect(activeTile).toHaveText(String(before + 1), { timeout: 2_000 });
    const elapsed = Date.now() - started;
    test.info().annotations.push({ type: 'volume-live-update-ms', description: String(elapsed) });
    expect(elapsed).toBeLessThan(2_000);
  });

  test('has no accessibility violations with a full page of rows', async ({ page }) => {
    await signIn(page, DEMO.supervisor);
    await expect(page.getByTestId('queue-row')).toHaveCount(100);
    await expectNoA11yViolations(page, 'live operations (100 rows)');
  });
});
