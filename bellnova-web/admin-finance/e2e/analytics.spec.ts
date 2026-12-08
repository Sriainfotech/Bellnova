import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { DEV_OTP, STAFF, expect, signIn, test } from './support';

/**
 * GP-10 (Phase 6): the analytics screens against the real backend, on the fictitious demo history that
 * `seed:admin-demo` writes. Who sees which screen follows the role table; a person opens an overview, changes the
 * period, reads a screen of each kind, saves a view, finds it again under Reports & exports, and downloads a CSV
 * that the audit log records.
 */
test.describe.configure({ mode: 'serial' });

const MENU = 'Analytics screens';
const stamp = Date.now().toString(36);
const privateName = `GP10 private ${stamp}`;
const sharedName = `GP10 shared ${stamp}`;

async function menuOf(page: Page): Promise<string[]> {
  const nav = page.getByRole('navigation', { name: MENU });
  await expect(nav).toBeVisible();
  return nav.getByRole('link').allTextContents();
}

test.describe('who sees which analytics screen', () => {
  test('Super Admin sees all eight', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/analytics');
    await expect(page.locator('[data-screen-id="N-01"]')).toBeVisible();
    expect(await menuOf(page)).toEqual([
      'Overview',
      'Operations',
      'Supply & fleet',
      'Partner performance',
      'Channel & hospitals',
      'Finance analytics',
      'Quality',
      'Reports & exports',
    ]);
  });

  test('Compliance sees six: no channels and no finance analytics, and a direct address is refused', async ({
    page,
  }) => {
    await signIn(page, STAFF.compliance);
    await page.goto('/analytics');
    expect(await menuOf(page)).toEqual([
      'Overview',
      'Operations',
      'Supply & fleet',
      'Partner performance',
      'Quality',
      'Reports & exports',
    ]);
    for (const path of ['/analytics/finance', '/analytics/channels']) {
      await page.goto(path);
      await expect(page.locator('[data-screen-id="AU-12"]')).toBeVisible();
      await expect(
        page.getByRole('heading', { name: /You don’t have access to this page/ }),
      ).toBeVisible();
    }
  });

  test('Finance sees four: overview, partners, finance analytics and reports; no operations', async ({
    page,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/analytics');
    expect(await menuOf(page)).toEqual([
      'Overview',
      'Partner performance',
      'Finance analytics',
      'Reports & exports',
    ]);
    await page.goto('/analytics/operations');
    await expect(page.locator('[data-screen-id="AU-12"]')).toBeVisible();
  });

  test('a dispatcher is turned away from every analytics screen', async ({ page }) => {
    // The demo dispatcher has no two-step, so the plain steps are used (see golden-path.spec.ts).
    await page.goto('/login');
    await page.getByLabel('Mobile number').fill(STAFF.dispatcher);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('One-time code').fill(DEV_OTP);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }),
    ).toBeVisible();
    for (const path of ['/analytics', '/analytics/operations', '/analytics/reports']) {
      await page.goto(path);
      await expect(page.locator('[data-screen-id="AU-12"]')).toBeVisible();
    }
  });
});

test.describe('money is left out for roles that may not read finance', () => {
  test('the partner table shows what is owed to a partner to Finance, and not to Compliance', async ({
    page,
    browser,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/analytics/partners');
    const table = page.getByRole('region', { name: 'Partner performance figures' });
    await expect(table.getByText('ABC Ambulance Services')).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Owed to partner' })).toBeVisible();

    const other = await browser.newContext();
    const second = await other.newPage();
    await signIn(second, STAFF.compliance);
    await second.goto('/analytics/partners');
    const mine = second.getByRole('region', { name: 'Partner performance figures' });
    await expect(mine.getByText('ABC Ambulance Services')).toBeVisible();
    await expect(mine.getByRole('columnheader', { name: 'Owed to partner' })).toHaveCount(0);
    await expect(second.getByText(/not shown for your role/)).toBeVisible();
    await other.close();
  });
});

test.describe('GP-10 golden path', () => {
  test('Super Admin reads each kind of screen on the demo history and changes the period', async ({
    page,
  }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/analytics');
    await expect(page.locator('[data-screen-id="N-01"]')).toBeVisible();
    await expect(page.getByText(/^Loading/)).toHaveCount(0);

    // Headline figures and what they mean, in IST, with today marked as still in progress.
    const bookings = page.locator('.stat-tile').filter({ hasText: 'Bookings' }).first();
    await expect(bookings).toBeVisible();
    await expect(page.getByText(/in Indian Standard Time \(IST\)/)).toBeVisible();
    await expect(page.getByText(/is still in progress/)).toBeVisible();
    await page.getByText('How these figures are defined').click();
    await expect(page.getByText(/median/i).first()).toBeVisible();

    // The chart says what it shows and has the same figures as a table.
    await expect(page.getByRole('img', { name: /Bookings per day, .* Highest/ })).toBeVisible();
    await page.getByText('Show “Bookings per day” as a table').click();
    await expect(
      page.getByRole('table', { name: /Bookings per day, table of figures/ }),
    ).toBeVisible();

    // A shorter period changes the address and the figures.
    const before = await bookings.innerText();
    await page.getByLabel('Period').selectOption('7d');
    await expect(page).toHaveURL(/range=7d/);
    await expect(page.getByText(/^Loading the figures/)).toHaveCount(0);
    await expect(bookings).not.toHaveText(before);

    // One screen of each other kind.
    await page
      .getByRole('navigation', { name: MENU })
      .getByRole('link', { name: 'Operations' })
      .click();
    await expect(page.locator('[data-screen-id="N-02"]')).toBeVisible();
    await expect(page.getByRole('img', { name: /Median time to accept, per day/ })).toBeVisible();
    await expect(page.getByText('Cancellations by reason')).toBeVisible();

    await page
      .getByRole('navigation', { name: MENU })
      .getByRole('link', { name: 'Supply & fleet' })
      .click();
    await expect(
      page.getByRole('region', { name: 'Fleet partners and their vehicles' }),
    ).toBeVisible();

    await page
      .getByRole('navigation', { name: MENU })
      .getByRole('link', { name: 'Finance analytics' })
      .click();
    await expect(page.getByText('Placeholder values.')).toBeVisible();
    await expect(page.getByText(/₹[\d,]+\.\d{2}/).first()).toBeVisible();

    await page
      .getByRole('navigation', { name: MENU })
      .getByRole('link', { name: 'Channel & hospitals' })
      .click();
    await expect(page.getByText('Not measured').first()).toBeVisible();

    await page
      .getByRole('navigation', { name: MENU })
      .getByRole('link', { name: 'Quality' })
      .click();
    await expect(page.getByRole('region', { name: 'Complaint figures by category' })).toBeVisible();
    // Counts only: complaint text is never on the screen.
    await expect(page.getByText('Demo complaint (fictitious)')).toHaveCount(0);
  });

  test('a view is saved with its period, found under Reports & exports and reopened as it was', async ({
    page,
  }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/analytics/operations?range=7d');
    await expect(page.locator('[data-screen-id="N-02"]')).toBeVisible();
    await page.getByText('Save this view').click();
    await page.getByLabel('Name for this view').fill(privateName);
    await page.getByRole('button', { name: 'Save view' }).click();
    await expect(page.getByText(`Saved “${privateName}”`)).toBeVisible();

    // A shared one, from the overview.
    await page.goto('/analytics?range=90d');
    await page.getByText('Save this view').click();
    await page.getByLabel('Name for this view').fill(sharedName);
    await page.getByLabel(/Let others who may open this screen see it/).check();
    await page.getByRole('button', { name: 'Save view' }).click();
    await expect(page.getByText(`Saved “${sharedName}”`)).toBeVisible();

    await page
      .getByRole('navigation', { name: MENU })
      .getByRole('link', { name: 'Reports & exports' })
      .click();
    await expect(page.locator('[data-screen-id="N-08"]')).toBeVisible();
    await page.getByRole('link', { name: `Open ${privateName}` }).click();
    await expect(page.locator('[data-screen-id="N-02"]')).toBeVisible();
    await expect(page).toHaveURL(/\/analytics\/operations\?range=7d/);
    await expect(page.getByLabel('Period')).toHaveValue('7d');
  });

  test('a shared view reaches Finance on a screen they may open, and a private one does not', async ({
    page,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/analytics/reports');
    await expect(page.locator('[data-screen-id="N-08"]')).toBeVisible();
    await expect(page.getByRole('link', { name: `Open ${sharedName}` })).toBeVisible();
    await expect(page.getByText(`${sharedName} (shared with you)`)).toBeVisible();
    await expect(page.getByText(privateName)).toHaveCount(0);
  });

  test('a CSV is downloaded from a screen and from Reports & exports, and the audit log records it', async ({
    page,
  }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/analytics');
    await expect(page.getByText(/^Loading/)).toHaveCount(0);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download CSV' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('analytics-overview-30d.csv');
    const text = readFileSync(await download.path(), 'utf8');
    expect(text.split('\r\n')[0]).toBe('section,name,unit_or_day,value,extra');
    expect(text).not.toMatch(/\+\d{10,}|[\w.]+@[\w-]+\.\w+/); // no phone number or email

    await page.goto('/analytics/reports');
    await page.getByLabel('Period', { exact: true }).selectOption('90d');
    const [second] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download Quality' }).click(),
    ]);
    expect(second.suggestedFilename()).toBe('analytics-quality-90d.csv');

    await page.goto('/admin/audit');
    await page.getByLabel('Search the audit log').fill('analytics.exported');
    const log = page.getByRole('table', { name: 'Audit log' });
    await expect(
      log.getByRole('row').filter({ hasText: 'analytics.exported' }).first(),
    ).toBeVisible();
  });
});
