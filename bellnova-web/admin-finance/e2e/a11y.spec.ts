import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { STAFF, signIn, test } from './support';

async function expectNoViolations(page: Page, screen: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n` +
      v.nodes
        .slice(0, 3)
        .map((n) => `   ${n.target.join(' ')}`)
        .join('\n'),
  );
  expect(summary, `Accessibility violations on "${screen}":\n${summary.join('\n')}`).toEqual([]);
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`accessibility, ${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test('public screens have no violations', async ({ page }) => {
      for (const [path, name] of [
        ['/login', 'AU-01 sign in'],
        ['/recovery', 'AU-03 can’t sign in'],
        ['/recovery/sent', 'AU-04 request sent'],
        ['/locked', 'AU-10 locked'],
        ['/session-expired', 'AU-11 session expired'],
      ] as const) {
        await page.goto(path);
        await page.locator('main, [data-screen-id]').first().waitFor();
        await expectNoViolations(page, `${name} (${scheme})`);
      }
    });

    test('console screens have no violations', async ({ page }) => {
      await signIn(page, STAFF.superAdmin);
      for (const [path, name] of [
        ['/admin/access', 'A-08 Users & access'],
        ['/account/security', 'S-01 Profile & security'],
        ['/screen-map', 'S-03 Screen map'],
      ] as const) {
        await page.goto(path);
        await page.getByRole('heading', { level: 1 }).waitFor();
        await expectNoViolations(page, `${name} (${scheme})`);
      }
      await page.goto('/admin/access');
      await page.getByRole('tab', { name: 'Roles & permissions' }).click();
      await page.getByRole('table').first().waitFor();
      await expectNoViolations(page, `A-08 permission matrix (${scheme})`);
    });
  });
}
