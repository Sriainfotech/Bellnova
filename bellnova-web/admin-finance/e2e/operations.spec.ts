import { randomInt } from 'node:crypto';
import { STAFF, expect, signIn, test } from './support';

/**
 * Phase 3 screens, against the real backend (two-step enforced, maker-checker on, demo data seeded):
 * A-03 and A-03.2 hospitals, A-06 expiry and renewals, A-09 master configuration, A-10 quality and audit,
 * A-11 notification templates. GP-5 (the audit trail across GP-2 to GP-4, and a change approved by a second
 * person) is in golden-path.spec.ts.
 *
 * Super Admin 2 is not used here: golden-path.spec.ts re-enrols that person's authenticator.
 */
test.describe.configure({ mode: 'serial', timeout: 90_000 });

const unique = () => `${Date.now().toString(36)}${randomInt(100, 999)}`;

test.describe('A-03 hospitals', () => {
  test('the list shows the demo hospitals and filters by status', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/hospitals');
    await expect(page.locator('[data-screen-id="A-03"]')).toBeVisible();
    await expect(page.getByRole('link', { name: 'City General Hospital' })).toBeVisible();

    await page
      .getByRole('group', { name: 'Show hospitals that are' })
      .getByRole('button', { name: 'Being set up' })
      .click();
    await expect(page.getByRole('link', { name: 'Lakeside Medical Centre' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'City General Hospital' })).toHaveCount(0);

    await page
      .getByRole('group', { name: 'Show hospitals that are' })
      .getByRole('button', { name: 'All' })
      .click();
    await page.getByLabel('Search hospitals').fill('riverside');
    await expect(page.getByRole('link', { name: 'Riverside Care Hospital' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'City General Hospital' })).toHaveCount(0);
  });

  test('a hospital is added, set up, refused without an admin, activated and suspended, each with a reason', async ({
    page,
  }) => {
    const name = `E2E Hospital ${unique()}`;
    const adminPhone = `+91 99999 3${randomInt(1000, 9999)}`;
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/hospitals');

    await page.getByRole('button', { name: 'Add hospital' }).click();
    const add = page.getByRole('dialog');
    await add.getByLabel('Hospital name').fill(name);
    await add.getByLabel('Reason').fill('E2E: new hospital being set up');
    await add.getByRole('button', { name: 'Add hospital' }).click();

    // A-03.2: the new hospital is being set up and cannot go live without an admin.
    await expect(page.locator('[data-screen-id="A-03.2"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: new RegExp(name) })).toContainText(
      'Being set up',
    );
    await expect(page.getByText(/needs an active hospital admin/)).toBeVisible();

    await page.getByRole('button', { name: 'Activate hospital' }).click();
    const refused = page.getByRole('dialog');
    await refused.getByLabel('Reason').fill('E2E: trying to go live too early');
    await refused.getByRole('button', { name: 'Activate hospital' }).click();
    await expect(refused.getByText(/Add at least one active hospital admin/)).toBeVisible();
    await refused.getByRole('button', { name: 'Cancel' }).click();

    // Departments and an admin.
    await page.getByRole('button', { name: 'Add department' }).click();
    await page.getByRole('dialog').getByLabel('Department name').fill('Emergency');
    await page.getByRole('dialog').getByRole('button', { name: 'Add department' }).click();
    await expect(page.getByRole('list', { name: 'Departments' })).toContainText('Emergency');

    await page.getByRole('button', { name: 'Add hospital admin' }).click();
    const admin = page.getByRole('dialog');
    await admin.getByLabel('Mobile number').fill(adminPhone);
    await admin.getByLabel('Reason').fill('E2E: first portal admin of the new hospital');
    await admin.getByRole('button', { name: 'Add admin' }).click();
    await expect(page.getByText(/Hospital admin added/)).toBeVisible();
    // The number is masked on screen.
    const admins = page.getByRole('table', { name: 'Portal admin accounts of this hospital' });
    await expect(admins).toContainText(/\+91\*+\d{4}/);
    await expect(admins).not.toContainText(adminPhone.replace(/\s/g, ''));

    // Now it can go live.
    await page.getByRole('button', { name: 'Activate hospital' }).click();
    const activate = page.getByRole('dialog');
    await activate.getByLabel('Reason').fill('E2E: contract signed and admin added');
    await activate.getByRole('button', { name: 'Activate hospital' }).click();
    await expect(page.getByRole('heading', { level: 2, name: new RegExp(name) })).toContainText(
      'Active',
    );

    await page.getByRole('button', { name: 'Suspend hospital' }).click();
    const suspend = page.getByRole('dialog');
    await expect(suspend.getByRole('button', { name: 'Suspend hospital' })).toBeDisabled();
    await suspend.getByLabel('Reason').fill('E2E: suspended while contract is reviewed');
    await suspend.getByRole('button', { name: 'Suspend hospital' }).click();
    await expect(page.getByRole('heading', { level: 2, name: new RegExp(name) })).toContainText(
      'Suspended',
    );
  });

  test('a compliance officer can read hospitals but not change them', async ({ page }) => {
    await signIn(page, STAFF.compliance);
    await page.goto('/admin/hospitals');
    await expect(page.locator('[data-screen-id="A-03"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add hospital' })).toHaveCount(0);
    await page.getByRole('link', { name: 'City General Hospital' }).click();
    await expect(page.locator('[data-screen-id="A-03.2"]')).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Suspend hospital|Activate hospital/ }),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add department' })).toHaveCount(0);
  });
});

test.describe('A-06 expiry and renewals', () => {
  test('shows the groups, runs the nightly check and records the run', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/expiry');
    await expect(page.locator('[data-screen-id="A-06"]')).toBeVisible();
    for (const label of ['Expired', 'Within 7 days', 'Within 15 days', 'Within 30 days']) {
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
    }
    await expect(page.getByText('Renewals to review')).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Renewal documents with the dates they would extend' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Run nightly expiry check' }).click();
    await expect(page.getByText(/^Checked .*\./)).toBeVisible();
    const runs = page.getByRole('table', { name: 'Recent expiry checks' });
    await expect(runs.getByText('Completed').first()).toBeVisible();
    await expect(runs.getByText('A person').first()).toBeVisible();
  });
});

test.describe('A-09 master configuration', () => {
  test('settings are placeholders that are stored only; categories and zones are listed', async ({
    page,
  }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/configuration');
    await expect(page.locator('[data-screen-id="A-09"]')).toBeVisible();

    await expect(page.getByRole('table', { name: 'Service zones' })).toBeVisible();

    await page.getByRole('tab', { name: 'Service categories' }).click();
    await expect(page.getByRole('table', { name: 'Service categories' })).toContainText('BLS');

    await page.getByRole('tab', { name: 'Platform settings' }).click();
    await expect(page.getByText(/Stored only/)).toBeVisible();
    const settings = page.getByRole('table', { name: 'Platform settings' });
    await expect(settings).toContainText('OFFER_RESPONSE_TIMEOUT_SECONDS');
    await expect(settings).toContainText('Not in effect yet');
    await expect(settings).toContainText('OQ-020');
  });

  test('a change is proposed with a reason and a sign-off reference, and its own proposer cannot approve it', async ({
    page,
  }) => {
    const zone = `E2E Zone ${unique()}`;
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/configuration');
    await page.getByRole('button', { name: 'Propose new zone' }).click();
    const dialog = page.getByRole('dialog');
    const send = dialog.getByRole('button', { name: 'Send for approval' });
    await dialog.getByLabel('Zone name').fill(zone);
    await expect(send).toBeDisabled(); // reason and sign-off are required
    await dialog.getByLabel('Reason').fill('E2E: a new service area');
    await dialog.getByLabel('Sign-off reference').fill('E2E-TICKET-1');
    await send.click();

    await expect(page.getByText(/Change sent for approval/)).toBeVisible();
    const row = page.getByRole('row', { name: new RegExp(zone) });
    await expect(row).toContainText('Waiting for approval');
    await expect(row).toContainText('E2E-TICKET-1');

    // Maker-checker: the person who proposed it is told why they cannot decide it.
    await row.getByRole('button', { name: /^Approve/ }).click();
    const decision = page.getByRole('dialog');
    await decision.getByLabel('Reason').fill('E2E: approving my own change');
    await decision.getByRole('button', { name: 'Approve change' }).click();
    await expect(decision.getByText(/someone other than the person who proposed it/)).toBeVisible();
    await decision.getByRole('button', { name: 'Cancel' }).click();
    await expect(row).toContainText('Waiting for approval');

    // The zone is not published until someone else approves.
    await page.getByRole('tab', { name: 'Service zones' }).click();
    await expect(page.getByRole('table', { name: 'Service zones' })).not.toContainText(zone);
  });

  test('a compliance officer can look but not propose', async ({ page }) => {
    await signIn(page, STAFF.compliance);
    await page.goto('/admin/configuration');
    await expect(page.locator('[data-screen-id="A-09"]')).toBeVisible();
    await expect(page.getByText(/Only a Super Admin can propose changes/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Propose new zone' })).toHaveCount(0);
  });

  test('a dispatcher sees Access denied', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Mobile number').fill(STAFF.dispatcher);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('One-time code').fill(process.env.E2E_DEV_OTP ?? '246810');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('banner').getByRole('button', { name: 'Sign out' })).toBeVisible();
    for (const path of [
      '/admin/configuration',
      '/admin/hospitals',
      '/admin/audit',
      '/admin/notifications',
      '/admin/expiry',
    ]) {
      await page.goto(path);
      await expect(page.locator('[data-screen-id="AU-12"]')).toBeVisible();
    }
  });
});

test.describe('A-10 quality and audit', () => {
  test('searches the audit log by words and action, and shows who, their role and the reason', async ({
    page,
  }) => {
    const hospital = `E2E Audit Hospital ${unique()}`;
    await signIn(page, STAFF.superAdmin);

    // Make an entry to look for: a hospital added by this Super Admin.
    await page.goto('/admin/hospitals');
    await page.getByRole('button', { name: 'Add hospital' }).click();
    await page.getByRole('dialog').getByLabel('Hospital name').fill(hospital);
    await page.getByRole('dialog').getByLabel('Reason').fill('E2E: hospital for the audit search');
    await page.getByRole('dialog').getByRole('button', { name: 'Add hospital' }).click();
    await expect(page.locator('[data-screen-id="A-03.2"]')).toBeVisible();
    await page.getByRole('button', { name: 'Add department' }).click();
    await page.getByRole('dialog').getByLabel('Department name').fill('Audit trail ward');
    await page.getByRole('dialog').getByRole('button', { name: 'Add department' }).click();
    await expect(page.getByRole('list', { name: 'Departments' })).toContainText('Audit trail ward');

    await page.goto('/admin/audit');
    await expect(page.locator('[data-screen-id="A-10"]')).toBeVisible();
    const log = page.getByRole('table', { name: 'Audit log' });
    await expect(log).toBeVisible();

    await page.getByLabel('Action starts with').fill('hospital.');
    const row = log
      .getByRole('row')
      .filter({ hasText: 'Department added in the Admin Console' })
      .first();
    await expect(row).toBeVisible();
    await expect(row).toContainText('Priya S. (Super Admin)');
    await expect(row).toContainText('Super admin');
    await expect(row).toContainText('hospital.department_added');

    // Nothing matches a nonsense search, and the page says so.
    await page.getByLabel('Action starts with').fill('');
    await page.getByLabel('Search the audit log').fill('zzz-no-such-words-zzz');
    await expect(page.getByText('No entries match.')).toBeVisible();

    // A date range in the future is empty too.
    await page.getByLabel('Search the audit log').fill('');
    await page.getByLabel('From date').fill('2999-01-01');
    await expect(page.getByText('No entries match.')).toBeVisible();
  });

  test('older entries are added below the first page', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/audit');
    const log = page.getByRole('table', { name: 'Audit log' });
    await expect(log).toBeVisible();
    const more = page.getByRole('button', { name: 'Show older entries' });
    await expect(more).toBeVisible(); // far more than one page of history by now
    const before = await log.getByRole('row').count();
    await more.click();
    await expect.poll(async () => log.getByRole('row').count()).toBeGreaterThan(before);
  });

  test('the integrity check says how many entries it checked', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/audit');
    await page.getByRole('button', { name: 'Check that the log is intact' }).click();
    await expect(page.getByText(/The audit log is intact: \d+ entries checked/)).toBeVisible();
  });

  test('incidents and complaints are listed read-only', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/audit');
    await page.getByRole('tab', { name: 'Incidents' }).click();
    await expect(page.getByText(/shown here read-only/)).toBeVisible();
    await expect(page.getByRole('table', { name: 'Incidents' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Resolve|Close|Acknowledge/ })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Complaints' }).click();
    await expect(page.getByRole('table', { name: 'Complaints' })).toBeVisible();
  });
});

test.describe('A-11 notification templates', () => {
  test('a new version is saved as a draft, tested, labelled as a mock, made active and logged as a test', async ({
    page,
  }) => {
    const marker = unique();
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/notifications');
    await expect(page.locator('[data-screen-id="A-11"]')).toBeVisible();
    const templates = page.getByRole('table', { name: 'Notification templates' });
    await expect(templates).toBeVisible();

    // Start from the first template and write an SMS version of it.
    await templates
      .getByRole('button', { name: /^Open / })
      .first()
      .click();
    const editor = page.locator('#notif-editor').locator('xpath=..');
    await expect(editor).toBeVisible();
    await editor.getByLabel('Channel').selectOption('SMS');
    await editor.getByLabel('Message text').fill(`E2E sms {{reference}} ${marker}`);
    await editor.getByLabel('Why this version is saved').fill('E2E: wording for a text message');
    await editor.getByRole('button', { name: 'Save as new draft version' }).click();
    await expect(page.getByText(/Saved as a new draft version/)).toBeVisible();
    await expect(editor.getByText('Draft', { exact: true }).first()).toBeVisible();

    // A test goes through the development SMS adapter, and the screen says it is a mock.
    await editor.getByRole('button', { name: 'Send a test to me' }).click();
    await expect(page.getByText(/Mock: a development stand-in/)).toBeVisible();
    await expect(page.getByText(/BN-SAMPLE-0001/)).toBeVisible();

    // The message log marks it as a test, sent through a mock.
    const log = page.getByRole('table', { name: 'Recent messages, newest first' });
    await expect(log.getByRole('row').filter({ hasText: 'Test' }).first()).toContainText('Mock');

    await editor.getByRole('button', { name: 'Make this version active' }).click();
    const activation = page.getByRole('dialog');
    await activation.getByLabel('Reason').fill('E2E: approved by the support lead');
    await activation.getByRole('button', { name: 'Make active' }).click();
    await expect(page.getByText(/is now the active one/)).toBeVisible();
  });

  test('a compliance officer cannot open the templates', async ({ page }) => {
    await signIn(page, STAFF.compliance);
    await page.goto('/admin/notifications');
    await expect(page.locator('[data-screen-id="AU-12"]')).toBeVisible();
  });
});
