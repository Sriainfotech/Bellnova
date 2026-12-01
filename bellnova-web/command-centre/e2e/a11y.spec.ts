import { expectNoA11yViolations } from './a11y';
import { expect, test } from './fixtures';
import { DEMO, signIn } from './helpers';

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`accessibility (axe, ${scheme} theme)`, () => {
    test.use({ colorScheme: scheme });

    test('sign-in: phone step, validation error, code step and wrong code', async ({ page }) => {
      await page.goto('/login');
      await expect(page.getByLabel('Mobile number')).toBeVisible();
      await expectNoA11yViolations(page, 'sign-in (phone)');

      await page.getByLabel('Mobile number').fill('12345');
      await page.getByRole('button', { name: 'Send code' }).click();
      await expect(page.getByText(/country code/i)).toBeVisible();
      await expectNoA11yViolations(page, 'sign-in (invalid number)');

      await page.getByLabel('Mobile number').fill(DEMO.dispatcher);
      await page.getByRole('button', { name: 'Send code' }).click();
      await expect(page.getByLabel('One-time code')).toBeVisible();
      await expectNoA11yViolations(page, 'sign-in (code)');

      await page.getByLabel('One-time code').fill('000000');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.locator('main').getByRole('alert')).toContainText('Could not sign in');
      await expectNoA11yViolations(page, 'sign-in (wrong code)');
    });

    test('"No access" screen', async ({ page }) => {
      await signIn(page, DEMO.outsider);
      await expect(
        page.getByRole('heading', { name: /no access to the command centre/i }),
      ).toBeVisible();
      await expectNoA11yViolations(page, 'No access');
    });

    test('"Not permitted" screen', async ({ page }) => {
      await signIn(page, DEMO.dispatcher);
      await page.goto('/audit');
      await expect(page.locator('main').getByRole('alert')).toContainText('Not permitted');
      await expectNoA11yViolations(page, 'Not permitted');
    });

    test('the console shell and its placeholder screens', async ({ page }) => {
      await signIn(page, DEMO.supervisor);
      await expect(page.getByRole('heading', { name: 'Live operations' })).toBeVisible();
      await expectNoA11yViolations(page, 'shell: live operations');
      for (const name of ['Dispatch', 'Escalations', 'Audit']) {
        await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectNoA11yViolations(page, `shell: ${name}`);
      }
    });
  });
}

test('the shell can be used with the keyboard only', async ({ page }) => {
  await signIn(page, DEMO.supervisor);
  await expect(page.getByRole('heading', { name: 'Live operations' })).toBeVisible();
  // The first Tab stop is the skip link; activating it moves focus to the main region.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
  // Navigation is reachable and operable without a mouse.
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Dispatch' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/dispatch$/);
});
