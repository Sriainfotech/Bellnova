import { expect, test } from './fixtures';
import { DEMO, signIn } from './helpers';

test.describe('several tabs share one session (single-use refresh tokens)', () => {
  test('simultaneous reloads in two tabs never log either tab out', async ({ context, page }) => {
    await signIn(page, DEMO.dispatcher);
    const second = await context.newPage();
    await second.goto('/');
    await expect(second.getByRole('heading', { name: 'Live operations' })).toBeVisible();

    // Each reload has no token in memory and must renew from the SAME cookie, at the same moment.
    for (let round = 0; round < 6; round++) {
      await Promise.all([page.reload(), second.reload()]);
      await expect(page.getByRole('heading', { name: 'Live operations' })).toBeVisible();
      await expect(second.getByRole('heading', { name: 'Live operations' })).toBeVisible();
    }
    await expect(page).not.toHaveURL(/\/login/);
    await expect(second).not.toHaveURL(/\/login/);
  });

  test('three tabs opened at once all end up signed in', async ({ context, page }) => {
    await signIn(page, DEMO.supervisor);
    const tabs = [await context.newPage(), await context.newPage(), await context.newPage()];
    await Promise.all(tabs.map((tab) => tab.goto('/')));
    for (const tab of tabs) {
      await expect(tab.getByRole('heading', { name: 'Live operations' })).toBeVisible();
    }
  });

  test('signing out in one tab signs out the other tab at once', async ({ context, page }) => {
    await signIn(page, DEMO.dispatcher);
    const second = await context.newPage();
    await second.goto('/');
    await expect(second.getByRole('heading', { name: 'Live operations' })).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(second).toHaveURL(/\/login/);

    // And the cookie really is gone: a fresh visit still needs signing in.
    await second.goto('/dispatch');
    await expect(second).toHaveURL(/\/login/);
  });
});
