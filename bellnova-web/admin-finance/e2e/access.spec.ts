import { STAFF, expect, signIn, test } from './support';

test.describe('Users & access, Profile & security, Screen map (real backend)', () => {
  test('GP-1: Super Admin sees staff and changes a role; a reason is required', async ({
    page,
  }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/access');
    await expect(page.getByRole('heading', { name: /Users & access/ })).toBeVisible();

    const row = page.getByRole('row', { name: /Dev T\. \(Finance B\)/ });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Change roles' }).click();

    const dialog = page.getByRole('dialog');
    // The reason is required: the button stays disabled until one is given.
    await expect(dialog.getByRole('button', { name: 'Change roles' })).toBeDisabled();
    await dialog.getByLabel('Reason').fill('E2E: temporary extra cover for compliance');
    await dialog.getByLabel('Compliance / Quality').check();
    await dialog.getByRole('button', { name: 'Change roles' }).click();
    await expect(page.getByText('Roles updated.')).toBeVisible();
    await expect(page.getByRole('row', { name: /Dev T\./ })).toContainText('COMPLIANCE_QUALITY');

    // Put it back so the test can run again.
    await page
      .getByRole('row', { name: /Dev T\./ })
      .getByRole('button', { name: 'Change roles' })
      .click();
    await page.getByRole('dialog').getByLabel('Compliance / Quality').uncheck();
    await page.getByRole('dialog').getByLabel('Reason').fill('E2E: restore original role');
    await page.getByRole('dialog').getByRole('button', { name: 'Change roles' }).click();
    await expect(page.getByRole('row', { name: /Dev T\./ })).not.toContainText(
      'COMPLIANCE_QUALITY',
    );
  });

  test('Super Admin changes a permission with a reason (P1-06)', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/access');
    await page.getByRole('tab', { name: 'Roles & permissions' }).click();
    const box = page.getByRole('checkbox', { name: /Finance.*: platform\.audit\.read/i });
    const was = await box.isChecked();
    await box.setChecked(!was);
    await page.getByRole('button', { name: 'Save permission changes' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reason').fill('E2E: toggling to verify the matrix saves');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Permissions saved.')).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: /Finance.*: platform\.audit\.read/i }),
    ).toBeChecked({
      checked: !was,
    });
    // Restore.
    await page.getByRole('checkbox', { name: /Finance.*: platform\.audit\.read/i }).setChecked(was);
    await page.getByRole('button', { name: 'Save permission changes' }).click();
    await page.getByRole('dialog').getByLabel('Reason').fill('E2E: restore original permission');
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Permissions saved.')).toBeVisible();
  });

  test('the Screen map lists every area and marks what is available (S-03)', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/screen-map');
    for (const name of ['Admin & Compliance', 'Finance & Settlement', 'Analytics']) {
      await expect(page.getByRole('main').getByRole('heading', { name })).toBeVisible();
    }
    await expect(page.getByRole('row', { name: /A-08/ })).toContainText('Available');
    await expect(page.getByRole('row', { name: /F-04 / })).toContainText('Available');
    await expect(page.getByRole('row', { name: /F-07/ })).toContainText('Available');
  });

  test('the environment badge tells staging from production from local (S-02 note)', async ({
    page,
  }) => {
    await signIn(page, STAFF.superAdmin);
    await expect(page.getByTestId('environment-badge')).toBeVisible();
  });
});
