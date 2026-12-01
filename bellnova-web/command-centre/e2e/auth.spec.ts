import { expect, test } from './fixtures';
import { DEMO, DEV_OTP, signIn } from './helpers';

test.describe('sign-in and access (real backend)', () => {
  test('a dispatcher signs in and sees only the screens the backend allows', async ({ page }) => {
    await signIn(page, DEMO.dispatcher);
    await expect(page.getByRole('heading', { name: 'Live operations' })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Dispatch' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Escalations' })).toBeVisible();
    // A dispatcher has no audit permission, so that screen is not offered.
    await expect(nav.getByRole('link', { name: 'Audit' })).toHaveCount(0);
  });

  test('a supervisor also sees the audit screen', async ({ page }) => {
    await signIn(page, DEMO.supervisor);
    await expect(
      page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Audit' }),
    ).toBeVisible();
  });

  test('a dispatcher opening the audit screen by URL is told it is not permitted', async ({
    page,
  }) => {
    await signIn(page, DEMO.dispatcher);
    await page.goto('/audit');
    await expect(page.locator('main').getByRole('alert')).toContainText('Not permitted');
  });

  test('a person with no console role is told they have no access', async ({ page }) => {
    await signIn(page, DEMO.outsider);
    await expect(
      page.getByRole('heading', { name: /no access to the command centre/i }),
    ).toBeVisible();
  });

  test('a wrong code is refused with the backend message', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Mobile number').fill(DEMO.dispatcher);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('One-time code').fill('000000');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('main').getByRole('alert')).toContainText('Could not sign in');
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  });

  test('visiting the console while signed out goes to the login page', async ({ page }) => {
    await page.goto('/dispatch');
    await expect(page).toHaveURL(/\/login/);
  });

  test('the session survives a page reload and the refresh token is never readable by scripts', async ({
    page,
    context,
  }) => {
    await signIn(page, DEMO.dispatcher);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Live operations' })).toBeVisible();

    const cookies = await context.cookies();
    const refresh = cookies.find((c) => c.name.endsWith('bn_rt'));
    expect(refresh?.httpOnly).toBe(true);
    expect(refresh?.sameSite).toBe('Strict');
    expect(await page.evaluate(() => document.cookie)).not.toContain('bn_rt');
    expect(
      await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage })),
    ).not.toMatch(/ey[A-Za-z0-9_-]{10,}/);
  });

  test('signing out ends the session', async ({ page }) => {
    await signIn(page, DEMO.dispatcher);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/dispatch');
    await expect(page).toHaveURL(/\/login/);
  });

  test('labels the development stand-ins on screen', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('region', { name: 'Environment notice' })).toContainText(
      'stand-ins',
    );
  });

  test('uncaught errors are reported by type and route only, never with their text', async ({
    page,
  }) => {
    await page.goto('/login?ref=BN-7F3K9');
    await page.evaluate(() => {
      void Promise.reject(new Error('lookup failed for BN-7F3K9 at 14 Park Street +919999900001'));
    });
    const reports = await page.evaluate(() => window.__bellnovaDevErrors ?? []);
    expect(reports.length).toBeGreaterThan(0);
    const wire = JSON.stringify(reports);
    for (const secret of ['BN-7F3K9', 'Park Street', '9999900001', 'lookup failed', 'ref=']) {
      expect(wire).not.toContain(secret);
    }
    expect(reports[0]).toMatchObject({ errorType: 'Error', route: '/login' });
  });

  test('the session routes refuse cross-site style requests', async ({ request }) => {
    const wrongType = await request.post('/session/refresh', {
      data: 'x',
      headers: { 'content-type': 'text/plain' },
    });
    expect(wrongType.status()).toBe(400);
    const foreign = await request.post('/session/otp-request', {
      data: { phone: DEMO.dispatcher },
      headers: { origin: 'https://evil.example' },
    });
    expect(foreign.status()).toBe(400);
    // Unused here, but keeps the dev code referenced so a changed code fails loudly in setup.
    expect(DEV_OTP).toMatch(/^\d{6}$/);
  });
});
