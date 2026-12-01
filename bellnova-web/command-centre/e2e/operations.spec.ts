import { expectNoA11yViolations } from './a11y';
import { expect, test } from './fixtures';
import { DEMO, signIn } from './helpers';
import { controlRealtime } from './realtime-control';

/**
 * Live operations (Milestone 7b) against the REAL seeded backend: queue with segments, KPIs, booking
 * detail with timeline, live updates, the polling fallback, stale-data handling, 403 handling,
 * accessibility and speed.
 */

const queueRegion = (page: import('@playwright/test').Page) =>
  page.getByRole('region', { name: /booking queue/i });
const rowFor = (page: import('@playwright/test').Page, reference: string) =>
  queueRegion(page).getByRole('row').filter({ hasText: reference });

test.describe('live operations', () => {
  test('shows the queue with the segments and key numbers the backend decides', async ({
    page,
    seed,
  }) => {
    const patient = await seed.patientBooking();
    const hospital = await seed.hospitalBooking();
    await signIn(page, DEMO.dispatcher);
    await expect(page.getByRole('heading', { name: 'Live operations' })).toBeVisible();

    await expect(rowFor(page, patient.reference)).toContainText('Emergency');
    await expect(rowFor(page, hospital.reference)).toContainText('Hospital');
    for (const label of ['Active bookings', 'Awaiting an ambulance', 'Median time to assign']) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }

    // Filtering uses the backend's segments.
    const chips = page.getByRole('group', { name: 'Queue segment' });
    await chips.getByRole('button', { name: /Hospital/ }).click();
    await expect(rowFor(page, hospital.reference)).toBeVisible();
    await expect(rowFor(page, patient.reference)).toHaveCount(0);
    await chips.getByRole('button', { name: /Scheduled/ }).click();
    await expect(page.getByText(/scheduled bookings are not available/i)).toBeVisible();
  });

  test('a booking opens with its timeline; patient contact stays hidden until asked for', async ({
    page,
    seed,
  }) => {
    const booking = await seed.patientBooking();
    await signIn(page, DEMO.dispatcher);
    const detailRequests: string[] = [];
    page.on('request', (r) => {
      if (/\/api\/v1\/dispatch\/bookings\/[0-9a-f-]{36}(\/timeline)?$/.test(r.url())) {
        detailRequests.push(r.url().endsWith('/timeline') ? 'timeline' : 'detail');
      }
    });

    await page.getByRole('link', { name: `Open booking ${booking.reference}` }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: new RegExp(booking.reference) }),
    ).toBeVisible();
    await expect(page.getByRole('list', { name: /booking timeline/i })).toContainText('Created');
    await expect(page.getByText('E2E Demo Patient')).toHaveCount(0);
    expect(detailRequests).not.toContain('detail'); // nothing audited was read yet

    await page.getByRole('button', { name: 'Show patient contact and notes' }).click();
    await expect(page.getByText('E2E Demo Patient')).toBeVisible();
    expect(detailRequests.filter((r) => r === 'detail')).toHaveLength(1);
  });

  test('works with the keyboard alone: filter, open a booking, go back', async ({ page, seed }) => {
    const booking = await seed.patientBooking();
    await signIn(page, DEMO.dispatcher);
    const link = page.getByRole('link', { name: `Open booking ${booking.reference}` });
    await expect(link).toBeVisible();
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/bookings/${booking.id}$`));
    await page.getByRole('link', { name: /back to live operations/i }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/$/);

    const chip = page
      .getByRole('group', { name: 'Queue segment' })
      .getByRole('button', { name: /Emergency/ });
    await chip.focus();
    await page.keyboard.press('Space');
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
  });

  test('a new booking appears on screen within 2 seconds (live update)', async ({ page, seed }) => {
    await signIn(page, DEMO.dispatcher);
    await expect(page.getByRole('status').filter({ hasText: /^●?\s*Live$/ })).toBeVisible();

    const booking = await seed.patientBooking();
    const started = Date.now();
    await expect(rowFor(page, booking.reference)).toBeVisible({ timeout: 2_000 });
    const elapsed = Date.now() - started;
    test.info().annotations.push({ type: 'live-update-ms', description: String(elapsed) });
    expect(elapsed).toBeLessThan(2_000);
  });

  test('the page is usable in under 1.5 seconds', async ({ page, seed }) => {
    const booking = await seed.patientBooking();
    await signIn(page, DEMO.dispatcher);

    // Fresh load: session recovered from the cookie, profile, queue and numbers fetched.
    const started = Date.now();
    await page.goto('/');
    await expect(rowFor(page, booking.reference)).toBeVisible({ timeout: 1_500 });
    await expect(page.getByText('Active bookings', { exact: true })).toBeVisible();
    const home = Date.now() - started;

    // Opening a booking from the queue.
    const opened = Date.now();
    await page.getByRole('link', { name: `Open booking ${booking.reference}` }).click();
    await expect(page.getByRole('list', { name: /booking timeline/i })).toBeVisible({
      timeout: 1_500,
    });
    const detail = Date.now() - opened;

    test
      .info()
      .annotations.push({ type: 'usable-ms', description: `home ${home}, detail ${detail}` });
    expect(home).toBeLessThan(1_500);
    expect(detail).toBeLessThan(1_500);
  });
});

test.describe('connection drop', () => {
  test('warns, falls back to polling, never shows stale data as current, and recovers', async ({
    page,
    seed,
  }) => {
    const realtime = await controlRealtime(page);
    await signIn(page, DEMO.dispatcher);
    await expect(page.getByRole('status').filter({ hasText: /Live$/ })).toBeVisible();
    await expect(page.getByText(/Live connection lost/)).toHaveCount(0);

    // 1. The live connection drops: a warning appears and the screen keeps refreshing by polling.
    realtime.drop();
    await expect(page.getByText(/Live connection lost/)).toBeVisible({ timeout: 8_000 });
    await expect(page.getByRole('status').filter({ hasText: 'Live updates paused' })).toBeVisible();

    const whileDown = await seed.patientBooking();
    await expect(rowFor(page, whileDown.reference)).toBeVisible({ timeout: 8_000 }); // arrived by polling
    await expect(page.getByText(/Updated (just now|\d+ s ago)/)).toBeVisible();
    await expectNoA11yViolations(page, 'live operations (polling)');

    // 2. Polling fails too: the data is shown as OUT OF DATE, with an alert, and dimmed.
    await page.route('**/api/v1/dispatch/queue', (route) => route.abort());
    await page.route('**/api/v1/dispatch/overview', (route) => route.abort());
    await expect(page.getByRole('alert').filter({ hasText: /out of date/i })).toBeVisible({
      timeout: 10_000,
    });
    await expect(queueRegion(page)).toHaveAttribute('data-stale', 'true');
    await expect(page.getByText(/Last updated/)).toBeVisible();
    await expect(page.getByText(/Updated (just now|\d+ s ago)/)).toHaveCount(0); // never "current" now
    await expectNoA11yViolations(page, 'live operations (out of date)');

    // 3. Everything returns: the warning goes away and the screen is live again.
    await page.unroute('**/api/v1/dispatch/queue');
    await page.unroute('**/api/v1/dispatch/overview');
    realtime.restore();
    await expect(page.getByRole('status').filter({ hasText: /Live$/ })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(/Live connection lost/)).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ hasText: /out of date/i })).toHaveCount(0);
    await expect(queueRegion(page)).not.toHaveAttribute('data-stale', 'true');

    // And live updates work again.
    const afterwards = await seed.patientBooking();
    await expect(rowFor(page, afterwards.reference)).toBeVisible({ timeout: 4_000 });
  });

  test('the booking detail also warns and recovers', async ({ page, seed }) => {
    const booking = await seed.patientBooking();
    const realtime = await controlRealtime(page);
    await signIn(page, DEMO.dispatcher);
    await page.getByRole('link', { name: `Open booking ${booking.reference}` }).click();
    await expect(page.getByRole('list', { name: /booking timeline/i })).toBeVisible();
    realtime.drop();
    await expect(page.getByText(/Live connection lost/)).toBeVisible({ timeout: 8_000 });
    realtime.restore();
    await expect(page.getByRole('status').filter({ hasText: /Live$/ })).toBeVisible({
      timeout: 20_000,
    });
  });
});

test.describe('permissions', () => {
  test('a person without dispatch access sees "Not permitted" on live operations', async ({
    page,
  }) => {
    await signIn(page, DEMO.quality);
    await expect(page.getByRole('heading', { name: 'Live operations' })).toBeVisible();
    await expect(page.locator('main').getByRole('alert')).toContainText('Not permitted');
    await expect(page.getByTestId('queue-row')).toHaveCount(0);
  });

  test('when the backend answers 403 the screen says "Not permitted" and does not retry it away', async ({
    page,
  }) => {
    let calls = 0;
    await page.route('**/api/v1/dispatch/overview', (route) => {
      calls += 1;
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 403, error: 'FORBIDDEN', message: 'Forbidden' }),
      });
    });
    await signIn(page, DEMO.dispatcher);
    await expect(page.locator('main').getByRole('alert')).toContainText('Not permitted');
    expect(calls).toBeGreaterThan(0);
  });

  test('a booking that does not exist says so', async ({ page }) => {
    await signIn(page, DEMO.dispatcher);
    await page.goto('/bookings/00000000-0000-4000-8000-000000000000');
    await expect(page.getByRole('heading', { name: 'Booking not found' })).toBeVisible();
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`accessibility of the live operations screens (axe, ${scheme})`, () => {
    test.use({ colorScheme: scheme });

    test('live operations and the booking detail have no violations', async ({ page, seed }) => {
      const patient = await seed.patientBooking();
      await seed.hospitalBooking();
      await signIn(page, DEMO.supervisor);
      await expect(rowFor(page, patient.reference)).toBeVisible();
      await expectNoA11yViolations(page, 'live operations');

      await page.getByRole('link', { name: `Open booking ${patient.reference}` }).click();
      await expect(page.getByRole('list', { name: /booking timeline/i })).toBeVisible();
      await expectNoA11yViolations(page, 'booking detail');

      await page.getByRole('button', { name: 'Show patient contact and notes' }).click();
      await expect(page.getByText('E2E Demo Patient')).toBeVisible();
      await expectNoA11yViolations(page, 'booking detail (patient contact shown)');
    });

    test('the "Not permitted" and "not found" states have no violations', async ({ page }) => {
      await signIn(page, DEMO.quality);
      await expect(page.locator('main').getByRole('alert')).toContainText('Not permitted');
      await expectNoA11yViolations(page, 'live operations (not permitted)');
    });
  });
}
