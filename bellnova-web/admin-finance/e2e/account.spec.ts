import { STAFF, expect, freshSignInState, signIn, test } from './support';

test.describe('Profile & security (S-01, real backend)', () => {
  test('Compliance cannot open Users & access but can read their own security page', async ({
    page,
  }) => {
    await signIn(page, STAFF.compliance);
    await page.goto('/admin/access');
    await expect(page.getByRole('heading', { name: /don.t have access/i })).toBeVisible();
    await page.goto('/account/security');
    await expect(page.getByRole('heading', { name: /Profile & security/ })).toBeVisible();
    await expect(page.getByText('Enabled', { exact: true })).toBeVisible();
  });

  test('regenerating backup codes needs a current authenticator code', async ({ page }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/account/security');
    await page.getByLabel('Authenticator code').fill('000000');
    await page.getByRole('button', { name: 'Get new backup codes' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  });

  test('a second browser shows under "Where you are signed in" and can be signed out from the first', async ({
    page,
    browser,
  }) => {
    await signIn(page, STAFF.financeB);
    await page.goto('/account/security');
    const table = page.getByRole('table', { name: 'Your active sessions' });
    await expect(table).toBeVisible();
    // Wait for the rows to load (this device is one of them) before counting.
    await expect(table.getByRole('row').nth(1)).toBeVisible();
    const before = await table.getByRole('row').count();

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    freshSignInState(); // the per-number resend cooldown and code reuse rules stay on; clear them locally
    await signIn(otherPage, STAFF.financeB);

    await page.reload();
    await expect(table.getByRole('row')).toHaveCount(before + 1);
    await table.getByRole('button', { name: 'Sign out' }).first().click();
    await expect(table.getByRole('row')).toHaveCount(before);
    await other.close();
  });
});
