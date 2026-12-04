import { randomInt } from 'node:crypto';
import { DEV_OTP, STAFF, expect, signIn, test, totp } from './support';

/**
 * GP-1 (Phase 1): the whole way in, against the real backend with two-step enforced.
 * Super Admin signs in with a mobile code and an authenticator code and lands on the Admin dashboard;
 * a Finance Officer lands on the Finance dashboard; access and recovery requests reach Users & access and
 * are decided there with a reason; a new person can be added and removed.
 */
test.describe.configure({ mode: 'serial' });

/**
 * GP-5 (Phase 3): the audit explorer shows what GP-2 to GP-4 did, with who did it, their role and why; and a
 * configuration change is proposed by one Super Admin and approved (another one rejected) by a second.
 * It needs compliance.spec.ts to have run first on the same database (GP-2 to GP-4 write the entries), and it
 * comes before GP-1's recovery test, which re-enrols Super Admin 2's authenticator.
 */
test.describe('GP-5 golden path', () => {
  test('the audit explorer shows GP-2 to GP-4 with the actor, their role and the reason', async ({
    page,
  }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/audit');
    await expect(page.locator('[data-screen-id="A-10"]')).toBeVisible();
    const log = page.getByRole('table', { name: 'Audit log' });
    await expect(log).toBeVisible();

    for (const [reason, step] of [
      ['E2E: every document verified', 'GP-2 partner approval'],
      ['E2E: documents and equipment checked', 'GP-3 vehicle approval'],
      ['E2E: matching the ID to the licence', 'GP-4 reveal'],
    ] as const) {
      await page.getByLabel('Search the audit log').fill(reason);
      const row = log.getByRole('row').filter({ hasText: reason }).first();
      await expect(row, step).toBeVisible();
      await expect(row, step).toContainText('Anil M. (Compliance)');
      await expect(row, step).toContainText('Compliance quality');
    }
  });

  test('a change proposed by one Super Admin is approved by another, and another is rejected', async ({
    page,
    browser,
  }) => {
    const marker = Date.now().toString(36);
    const approved = `GP5 Zone ${marker}`;
    const rejected = `GP5 Rejected ${marker}`;
    const proposeReason = `E2E GP-5 proposal ${marker}`;
    const approveReason = `E2E GP-5 approval ${marker}`;
    const rejectReason = `E2E GP-5 rejection ${marker}`;

    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/configuration');
    for (const [zone, ticket] of [
      [approved, 'GP5-1'],
      [rejected, 'GP5-2'],
    ] as const) {
      await page.getByRole('tab', { name: 'Service zones' }).click();
      await page.getByRole('button', { name: 'Propose new zone' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Zone name').fill(zone);
      await dialog.getByLabel('Reason').fill(proposeReason);
      await dialog.getByLabel('Sign-off reference').fill(ticket);
      await dialog.getByRole('button', { name: 'Send for approval' }).click();
      await expect(page.getByRole('row', { name: new RegExp(zone) })).toContainText(
        'Waiting for approval',
      );
    }

    // The second Super Admin decides both, each with a reason.
    const otherContext = await browser.newContext();
    const other = await otherContext.newPage();
    await signIn(other, STAFF.superAdmin2);
    await other.goto('/admin/configuration');
    await other.getByRole('tab', { name: 'Change requests' }).click();
    const approveRow = other.getByRole('row', { name: new RegExp(approved) });
    await approveRow.getByRole('button', { name: /^Approve/ }).click();
    await other.getByRole('dialog').getByLabel('Reason').fill(approveReason);
    await other.getByRole('dialog').getByRole('button', { name: 'Approve change' }).click();
    await expect(other.getByText('Change approved and applied.')).toBeVisible();

    const rejectRow = other.getByRole('row', { name: new RegExp(rejected) });
    await rejectRow.getByRole('button', { name: /^Reject/ }).click();
    await other.getByRole('dialog').getByLabel('Reason').fill(rejectReason);
    await other.getByRole('dialog').getByRole('button', { name: 'Reject change' }).click();
    await expect(other.getByText('Change rejected. Nothing was changed.')).toBeVisible();
    await otherContext.close();

    // The approved zone is published; the rejected one never appears.
    await page.getByRole('tab', { name: 'Service zones' }).click();
    const zones = page.getByRole('table', { name: 'Service zones' });
    await expect(zones.getByRole('row', { name: new RegExp(approved) })).toContainText('Published');
    await expect(zones).not.toContainText(rejected);

    // Who proposed, who decided and why are all in the audit explorer.
    await page.goto('/admin/audit');
    const log = page.getByRole('table', { name: 'Audit log' });
    for (const [reason, who, action] of [
      [proposeReason, 'Priya S. (Super Admin)', 'config.change_proposed'],
      [approveReason, 'Kiran R. (Super Admin 2)', 'config.change_approved'],
      [rejectReason, 'Kiran R. (Super Admin 2)', 'config.change_rejected'],
    ] as const) {
      await page.getByLabel('Search the audit log').fill(reason);
      const row = log.getByRole('row').filter({ hasText: reason }).first();
      await expect(row).toBeVisible();
      await expect(row).toContainText(who);
      await expect(row).toContainText('Super admin');
      await expect(row).toContainText(action);
    }
  });
});

test.describe('GP-1 golden path', () => {
  test('Super Admin lands on A-01 and the Finance Officer on F-01', async ({ page, browser }) => {
    await signIn(page, STAFF.superAdmin);
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.locator('[data-screen-id="A-01"]')).toBeVisible();

    const financeContext = await browser.newContext();
    const financePage = await financeContext.newPage();
    await signIn(financePage, STAFF.financeA);
    await expect(financePage).toHaveURL(/\/finance$/);
    await expect(financePage.locator('[data-screen-id="F-01"]')).toBeVisible();
    await financeContext.close();
  });

  test('an access request from the Access denied page appears on A-08 and is decided with a reason', async ({
    page,
    browser,
  }) => {
    const dispatcherContext = await browser.newContext();
    const dispatcher = await dispatcherContext.newPage();
    await dispatcher.goto('/login');
    await dispatcher.getByLabel('Mobile number').fill(STAFF.dispatcher);
    await dispatcher.getByRole('button', { name: 'Send code' }).click();
    await dispatcher.getByLabel('One-time code').fill(DEV_OTP);
    await dispatcher.getByRole('button', { name: 'Continue' }).click();
    await expect(
      dispatcher.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }),
    ).toBeVisible();
    await dispatcher.goto('/admin/access');
    await dispatcher.getByRole('button', { name: 'Request access' }).click();
    await expect(dispatcher.getByText('Request sent')).toBeVisible();
    await dispatcherContext.close();

    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/access');
    await page.getByRole('tab', { name: 'Access requests' }).click();
    const row = page.getByRole('row', { name: /Access.*Screen A-08.*PENDING/ }).first();
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Reject' }).click();
    await page.getByRole('dialog').getByLabel('Reason').fill('E2E: not needed for this role');
    await page.getByRole('dialog').getByRole('button', { name: 'Reject' }).click();
    await expect(page.getByText('Decision saved.')).toBeVisible();
  });

  test('lost authenticator: recovery request, Super Admin approval, set up again (AU-03 to AU-06)', async ({
    page,
    browser,
  }) => {
    // Kiran R. (Super Admin 2) cannot sign in and asks for help from the public page.
    const staffContext = await browser.newContext();
    const staff = await staffContext.newPage();
    await staff.goto('/recovery');
    await staff.getByLabel('Mobile number').fill(STAFF.superAdmin2);
    await staff.getByLabel('What happened?').fill('Lost the phone with my authenticator app');
    await staff.getByRole('button', { name: 'Send request' }).click();
    await expect(staff).toHaveURL(/\/recovery\/sent/);

    // Priya S. (Super Admin) approves it on A-08.
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/access');
    await page.getByRole('tab', { name: 'Access requests' }).click();
    const row = page.getByRole('row', { name: /Recovery.*0002.*PENDING/ }).first();
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Approve' }).click();
    await page
      .getByRole('dialog')
      .getByLabel('Reason')
      .fill('E2E: identity confirmed by phone call');
    await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText(/Approved\. Their two-step was reset/)).toBeVisible();

    // Kiran signs in with the mobile code and is asked to set up again (AU-05), then sees AU-06.
    await staff.goto('/login');
    await staff.getByLabel('Mobile number').fill(STAFF.superAdmin2);
    await staff.getByRole('button', { name: 'Send code' }).click();
    await staff.getByLabel('One-time code').fill(DEV_OTP);
    await staff.getByRole('button', { name: 'Continue' }).click();
    await expect(staff.locator('[data-screen-id="AU-05"]')).toBeVisible();
    const keyText = await staff.getByText(/^Key:/).innerText();
    const key = keyText.replace(/^Key:\s*/, '').replace(/\s/g, '');
    await staff.getByLabel(/Enter the 6-digit code/).fill(totp(key));
    await staff.getByRole('button', { name: 'Verify and continue' }).click();
    await expect(staff.locator('[data-screen-id="AU-06"]')).toBeVisible();
    await expect(
      staff.getByRole('list', { name: 'Backup codes' }).getByRole('listitem'),
    ).toHaveCount(8);
    await staff.getByRole('button', { name: 'I have saved them, continue' }).click();
    await expect(staff.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await staffContext.close();
  });

  test('a Super Admin adds a person by mobile number and can revoke them with a reason', async ({
    page,
  }) => {
    const phone = `+91999992${randomInt(1000, 9999)}`;
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/access');
    await page.getByRole('button', { name: 'Add person' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Mobile number').fill(phone);
    await dialog.getByRole('button', { name: 'Add person' }).click();
    await expect(page.getByText(/Person added/)).toBeVisible();

    await page.getByLabel('Search staff').fill(phone.slice(-4));
    const last4 = phone.slice(-4);
    const row = page.getByRole('row', { name: new RegExp(`${last4}.*INVITED`) });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Revoke' }).click();
    await page.getByRole('dialog').getByLabel('Reason').fill('E2E: clean-up of the test person');
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByRole('row', { name: new RegExp(`${last4}.*REVOKED`) })).toBeVisible();
  });

  test('a Super Admin can open every Phase 1 screen', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    for (const [path, id] of [
      ['/admin/access', 'A-08'],
      ['/account/security', 'S-01'],
      ['/screen-map', 'S-03'],
    ] as const) {
      await page.goto(path);
      await expect(page.locator(`[data-screen-id="${id}"]`)).toBeVisible();
    }
  });
});
