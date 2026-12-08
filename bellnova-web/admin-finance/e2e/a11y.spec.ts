import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { SCREENS } from '../src/screens/registry';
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

    test('operations screens have no violations (Phase 3)', async ({ page }) => {
      test.setTimeout(180_000); // six screens, two tabs and a dialog, each scanned by axe
      await signIn(page, STAFF.superAdmin);
      for (const [path, name] of [
        ['/admin/hospitals', 'A-03 Hospital organisations'],
        ['/admin/expiry', 'A-06 Expiry and renewals'],
        ['/admin/configuration', 'A-09 Master configuration'],
        ['/admin/audit', 'A-10 Quality and audit'],
        ['/admin/notifications', 'A-11 Notification templates'],
      ] as const) {
        await page.goto(path);
        await page.getByRole('heading', { level: 1 }).waitFor();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await expectNoViolations(page, `${name} (${scheme})`);
      }

      // The other tabs of the configuration and audit screens.
      await page.goto('/admin/configuration');
      for (const tab of ['Service categories', 'Platform settings', 'Change requests']) {
        await page.getByRole('tab', { name: tab }).click();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await expectNoViolations(page, `A-09 ${tab} (${scheme})`);
      }
      await page.getByRole('tab', { name: 'Service zones' }).click();
      await page.getByRole('button', { name: 'Propose new zone' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoViolations(page, `A-09 proposal dialog (${scheme})`);

      await page.goto('/admin/audit');
      for (const tab of ['Incidents', 'Complaints']) {
        await page.getByRole('tab', { name: tab }).click();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await expectNoViolations(page, `A-10 ${tab} (${scheme})`);
      }

      // The hospital detail screen and a template with its editor, reached the way a person would.
      await page.goto('/admin/hospitals');
      await page.getByRole('link', { name: 'City General Hospital' }).click();
      await page.getByRole('heading', { level: 2 }).first().waitFor();
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
      await expectNoViolations(page, `A-03.2 Hospital detail (${scheme})`);

      await page.goto('/admin/notifications');
      await page
        .getByRole('button', { name: /^Open / })
        .first()
        .click();
      await expect(page.getByRole('heading', { name: /version \d+/ })).toBeVisible();
      await expectNoViolations(page, `A-11 template editor (${scheme})`);
    });

    test('finance screens have no violations (Phase 4)', async ({ page }) => {
      test.setTimeout(240_000); // seven screens, tabs and dialogs, each scanned by axe
      await signIn(page, STAFF.financeA);
      for (const [path, name] of [
        ['/finance', 'F-01 Finance dashboard'],
        ['/finance/tariffs', 'F-02 Tariffs'],
        ['/finance/tax-and-fees', 'F-03 Tax and fees'],
        ['/finance/payments', 'F-04 Payments'],
        ['/finance/invoices', 'F-05 Invoices'],
        ['/finance/ledger', 'F-06 Ledger'],
      ] as const) {
        await page.goto(path);
        await page.getByRole('heading', { level: 1 }).waitFor();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await expectNoViolations(page, `${name} (${scheme})`);
      }

      // The other tabs of the invoices screen.
      await page.goto('/finance/invoices');
      for (const tab of ['Credit notes', 'Hospital invoices']) {
        await page.getByRole('tab', { name: tab }).click();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await expectNoViolations(page, `F-05 ${tab} (${scheme})`);
      }

      // The tariff draft dialog.
      await page.goto('/finance/tariffs');
      await page.getByRole('button', { name: 'Start new draft' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoViolations(page, `F-02 draft dialog (${scheme})`);

      // The cancellation-rule dialog.
      await page.goto('/finance/tax-and-fees');
      await page.getByRole('button', { name: 'Propose change' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoViolations(page, `F-03 proposal dialog (${scheme})`);

      // A payment's detail screen and its capture dialog, reached through the list.
      await page.goto('/finance/payments');
      await page
        .getByRole('table', { name: 'Payments by booking' })
        .getByRole('row')
        .filter({ hasText: 'Awaiting capture' })
        .first()
        .getByRole('link')
        .click();
      await expect(page.locator('[data-screen-id="F-04.2"]')).toBeVisible();
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
      await expectNoViolations(page, `F-04.2 Payment detail (${scheme})`);
      await page.getByRole('button', { name: 'Capture payment' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoViolations(page, `F-04.2 capture dialog (${scheme})`);
    });

    test('analytics screens have no violations (Phase 6)', async ({ page }) => {
      test.setTimeout(240_000); // eight screens, their chart tables and the save form, each scanned by axe
      await signIn(page, STAFF.superAdmin);
      for (const [path, name] of [
        ['/analytics', 'N-01 Overview'],
        ['/analytics/operations', 'N-02 Operations'],
        ['/analytics/supply', 'N-03 Supply & fleet'],
        ['/analytics/partners', 'N-04 Partner performance'],
        ['/analytics/channels', 'N-05 Channel & hospitals'],
        ['/analytics/finance', 'N-06 Finance analytics'],
        ['/analytics/quality', 'N-07 Quality'],
        ['/analytics/reports', 'N-08 Reports & exports'],
      ] as const) {
        await page.goto(path);
        await page.getByRole('heading', { level: 1 }).waitFor();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await expectNoViolations(page, `${name} (${scheme})`);
      }

      // The parts that are closed until asked for: the chart's table, the definitions and the save form.
      await page.goto('/analytics');
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
      await page.getByText('How these figures are defined').click();
      await page.getByText('Show “Bookings per day” as a table').click();
      await page.getByText('Save this view').click();
      await expectNoViolations(page, `N-01 with its details open (${scheme})`);
    });

    // Release gate: every built screen that has a fixed address is scanned, whoever added it. A new screen cannot skip
    // axe by being left out of the lists above. Screens with an id in their address are scanned by their own tests.
    test('every built screen in the registry has no violations (release gate)', async ({
      page,
    }) => {
      test.setTimeout(480_000);
      await signIn(page, STAFF.superAdmin);
      const routes = new Map<string, string>();
      for (const s of SCREENS) {
        if (!s.built || s.area === 'auth' || s.route.includes('[')) continue;
        if (!routes.has(s.route)) routes.set(s.route, `${s.id} ${s.title}`);
      }
      expect(routes.size).toBeGreaterThanOrEqual(25);
      const refused: string[] = [];
      for (const [path, name] of routes) {
        await page.goto(path);
        await page.getByRole('heading', { level: 1 }).first().waitFor();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        if (await page.locator('[data-screen-id="AU-12"]').isVisible()) refused.push(name);
        await expectNoViolations(page, `${name} (${scheme})`);
      }
      // Super Admin holds every permission a screen asks for, so a refusal here means a screen was not really scanned.
      expect(
        refused,
        `Screens that showed "no access" to Super Admin: ${refused.join(', ')}`,
      ).toEqual([]);
    });

    test('compliance screens have no violations (Phase 2)', async ({ page }) => {
      test.setTimeout(180_000); // nine screens and a dialog, each scanned by axe
      await signIn(page, STAFF.superAdmin);
      for (const [path, name] of [
        ['/admin', 'A-01 Dashboard'],
        ['/admin/partners', 'A-02 Partner organisations'],
        ['/admin/vehicles', 'A-04 Vehicle compliance'],
        ['/admin/crew', 'A-05 Driver and crew compliance'],
        ['/admin/policy', 'A-07 Compliance policy'],
      ] as const) {
        await page.goto(path);
        await page.getByRole('heading', { level: 1 }).waitFor();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await expectNoViolations(page, `${name} (${scheme})`);
      }

      // The detail screens, reached through the lists the way a person would.
      for (const [path, link, name] of [
        ['/admin/partners', 'ABC Ambulance Services', 'A-02.2 Partner detail'],
        ['/admin/vehicles', 'TS09AB1234', 'A-04.2 Vehicle detail'],
        ['/admin/crew', 'Ravi K.', 'A-05.2 Crew detail'],
      ] as const) {
        await page.goto(path);
        await page.getByRole('link', { name: link }).click();
        await page.getByRole('heading', { level: 2 }).first().waitFor();
        await expect(page.getByText(/^Loading/)).toHaveCount(0);
        await expectNoViolations(page, `${name} (${scheme})`);
      }

      // And the dialog that asks for a reason before a number is revealed.
      await page.getByRole('button', { name: 'Reveal Government ID' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoViolations(page, `A-05.2 reveal dialog (${scheme})`);
    });
  });
}
