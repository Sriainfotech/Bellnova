import { STAFF, expect, signIn, test } from './support';

test.describe('session', () => {
  test('signing out ends the session (the next page load asks for sign-in)', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.goto('/admin/access');
    await expect(page).toHaveURL(/\/login/);
  });

  test('an idle screen signs out and shows Session expired (AU-11)', async ({ page }) => {
    await page.clock.install();
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/access');
    await expect(page.getByRole('heading', { name: /Users & access/ })).toBeVisible();
    // The idle limit comes from the backend: wait until the shell has it before moving time.
    await expect(page.getByTestId('environment-badge')).toBeVisible();
    await page.clock.fastForward('45:00');
    await page.clock.runFor('00:03');
    await expect(page).toHaveURL(/\/session-expired/);
    await page.getByRole('button', { name: 'Sign in again' }).click();
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fadmin%2Faccess/);
  });
});
