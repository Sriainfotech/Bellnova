import { DEV_OTP, STAFF, expect, signIn, test } from './support';

/**
 * Phase 4 screens against the real backend (two-step enforced, maker-checker on, demo data seeded):
 * F-01 dashboard, F-02 tariffs, F-03 tax and fees, F-04 and F-04.2 payments, F-05 invoices, F-06 ledger.
 * GP-6 (a tariff published by a second finance person) and GP-7 (a capture whose invoice and ledger entries
 * all point at the booking) are here too. Everything money-related in the demo seed is a PLACEHOLDER and the
 * payment gateway is a mock; the screens must say so.
 *
 * Needs a fresh *_test database per full run: the demo seed creates each scenario once, and these tests
 * consume it (a capture, an issued hospital invoice, an approved adjustment, an approved rule).
 * Finance A (Meera) is the maker and Finance B (Dev) the checker throughout.
 */
test.describe.configure({ mode: 'serial', timeout: 120_000 });

const unique = () => Date.now().toString(36);
const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

test.describe('who sees Finance', () => {
  test('a Dispatcher and a Compliance officer get the access-denied screen, not the data', async ({
    page,
    browser,
  }) => {
    // The dispatcher holds no privileged role, so only the mobile code is needed.
    await page.goto('/login');
    await page.getByLabel('Mobile number').fill(STAFF.dispatcher);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('One-time code').fill(DEV_OTP);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }),
    ).toBeVisible();
    await page.goto('/finance/payments');
    await expect(page.locator('[data-screen-id="AU-12"]')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Payments by booking' })).toHaveCount(0);

    const other = await browser.newContext();
    const compliance = await other.newPage();
    await signIn(compliance, STAFF.compliance);
    await compliance.goto('/finance/ledger');
    await expect(compliance.locator('[data-screen-id="AU-12"]')).toBeVisible();
    await other.close();
  });
});

test.describe('F-01 dashboard', () => {
  test('shows the figures, what needs action and that the gateway and values are stand-ins', async ({
    page,
  }) => {
    await signIn(page, STAFF.financeA);
    await expect(page).toHaveURL(/\/finance$/);
    await expect(page.locator('[data-screen-id="F-01"]')).toBeVisible();
    await expect(page.getByText('Placeholder values.')).toBeVisible();
    await expect(page.getByText(/Mock payment gateway \(development\)/)).toBeVisible();
    await expect(page.getByText('Collected (captured)')).toBeVisible();
    await expect(page.getByText('Awaiting capture', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Needs action' })).toBeVisible();
    await expect(page.getByText('Capture payment').first()).toBeVisible();
    await expect(page.getByText('Tariff version waiting').first()).toBeVisible();
  });
});

test.describe('F-02 tariffs and GP-6', () => {
  test('the demo rate card is published and marked as a placeholder, and a trip can be previewed', async ({
    page,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/tariffs');
    await expect(page.locator('[data-screen-id="F-02"]')).toBeVisible();
    await expect(page.getByText('Placeholder values.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Version DEMO-V1' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Version DEMO-V2' })).toBeVisible();

    await page.getByLabel('Distance (km)').fill('10');
    await page.getByRole('button', { name: 'Calculate' }).click();
    const preview = page.getByRole('region', { name: 'Preview of the fare' });
    await expect(preview).toBeVisible();
    await expect(preview.getByRole('row', { name: /^Total/ })).toContainText('₹');
  });

  test('GP-6: Finance A prepares and signs off a version; only Finance B can publish it', async ({
    page,
    browser,
  }) => {
    const marker = unique();
    const label = `GP6-${marker}`;
    const reference = `GP6-SIGNOFF-${marker}`;

    // Finance A drafts a new version from the published rates, submits it and records the sign-off.
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/tariffs');
    await page.getByRole('button', { name: 'Start new draft' }).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('Plan name').fill(`GP-6 plan ${marker}`);
    await form.getByLabel('Version label').fill(label);
    await form.getByLabel('Service category').selectOption('PATIENT_TRANSPORT');
    await form.getByLabel('Base fare (₹)').fill('333');
    await form.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByText(/Draft created/)).toBeVisible();

    const version = page.getByRole('region', { name: `Rates in version ${label}` });
    await expect(version).toBeVisible();
    await expect(version.getByText('₹333.00')).toBeVisible();
    await version.getByRole('button', { name: /^Submit for sign-off/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Submit for sign-off' }).click();
    await expect(page.getByText(/Submitted\. The values are frozen/)).toBeVisible();

    await version.getByRole('button', { name: /^Record sign-off/ }).click();
    const signoff = page.getByRole('dialog');
    await signoff.getByLabel(/Sign-off reference/).fill(reference);
    await signoff.getByLabel('Effective from').fill(yesterday());
    await signoff.getByRole('button', { name: 'Record sign-off' }).click();
    await expect(page.getByText(/Sign-off recorded/)).toBeVisible();

    // The maker cannot publish what they prepared: the API refuses and the screen says why.
    await version.getByRole('button', { name: /^Publish/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByRole('dialog').getByText(/second finance user/)).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    // Finance B publishes it.
    const checkerContext = await browser.newContext();
    const checker = await checkerContext.newPage();
    await signIn(checker, STAFF.financeB);
    await checker.goto('/finance/tariffs');
    const theirs = checker.getByRole('region', { name: `Rates in version ${label}` });
    await theirs.getByRole('button', { name: /^Publish/ }).click();
    await checker.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
    await expect(checker.getByText(/Published\. New estimates use these rates/)).toBeVisible();
    await checkerContext.close();

    // It is now listed as published, and the audit log names both people and the sign-off reference.
    await page.reload();
    const published = page.getByRole('heading', { name: `Version ${label}` });
    await expect(published).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Every tariff plan and its status' }).getByRole('row', {
        name: new RegExp(`${label}.*Published`),
      }),
    ).toBeVisible();

    const auditContext = await browser.newContext();
    const admin = await auditContext.newPage();
    await signIn(admin, STAFF.superAdmin);
    await admin.goto('/admin/audit');
    const log = admin.getByRole('table', { name: 'Audit log' });
    await admin.getByLabel('Search the audit log').fill(reference);
    const published2 = log.getByRole('row').filter({ hasText: 'tariff.activated' }).first();
    await expect(published2).toContainText('Dev T. (Finance B)');
    await auditContext.close();
  });
});

test.describe('F-03 tax and fees', () => {
  test('shows the tax, platform fee and an unset cancellation rule; a rule is proposed by one and approved by another', async ({
    page,
    browser,
  }) => {
    const marker = unique();
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/tax-and-fees');
    await expect(page.locator('[data-screen-id="F-03"]')).toBeVisible();
    await expect(page.getByText(/not signed off by the client/)).toBeVisible();
    await expect(
      page.getByText(/Pending sign-off: no cancellation charge can be made yet/),
    ).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Tax percentage of each tariff plan' }),
    ).toBeVisible();
    await expect(
      page.getByRole('table', { name: "Platform fee in each partner's agreement" }),
    ).toContainText('ABC Ambulance Services');

    await page.getByRole('button', { name: 'Propose change' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Percent of the estimated fare (%)').fill('20');
    await dialog.getByLabel('Fixed charge (₹)').fill('100');
    await dialog.getByLabel('Tax on the charge (%)').fill('5');
    await dialog.getByLabel(/Sign-off reference/).fill(`E2E-RULE-${marker}`);
    await dialog.getByLabel('Reason').fill(`E2E rule proposal ${marker}`);
    await dialog.getByRole('button', { name: 'Send for approval' }).click();
    await expect(page.getByText(/Change sent for approval/)).toBeVisible();
    const waiting = page.getByRole('table', {
      name: 'Finance setting changes waiting for a second person',
    });
    await expect(waiting).toContainText(`E2E-RULE-${marker}`);

    // The proposer cannot approve their own proposal.
    await waiting.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').getByLabel('Reason').fill('E2E: trying to approve my own');
    await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByRole('dialog').getByText(/Not permitted/)).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    // Finance B approves it.
    const context = await browser.newContext();
    const checker = await context.newPage();
    await signIn(checker, STAFF.financeB);
    await checker.goto('/finance/tax-and-fees');
    await checker
      .getByRole('table', { name: 'Finance setting changes waiting for a second person' })
      .getByRole('button', { name: 'Approve' })
      .click();
    await checker
      .getByRole('dialog')
      .getByLabel('Reason')
      .fill('E2E: checked against the sign-off');
    await checker.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(checker.getByText(/The cancellation rule is now in effect/)).toBeVisible();
    await expect(checker.getByText(/20% of the estimated fare and ₹100\.00 fixed/)).toBeVisible();
    await context.close();
  });
});

test.describe('F-04, F-04.2, F-05 and F-06: GP-7', () => {
  let bookingReference = '';
  let invoiceNumber = '';

  test('F-04 lists payments and filters to what needs action', async ({ page }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/payments');
    await expect(page.locator('[data-screen-id="F-04"]')).toBeVisible();
    await expect(page.getByText(/Mock payment gateway \(development\)/)).toBeVisible();
    const table = page.getByRole('table', { name: 'Payments by booking' });
    await expect(table.getByRole('row').filter({ hasText: 'Failed' }).first()).toBeVisible();

    await page
      .getByRole('group', { name: 'Show payments that are' })
      .getByRole('button', { name: 'Needs action' })
      .click();
    await expect(
      table.getByRole('row').filter({ hasText: 'Awaiting capture' }).first(),
    ).toBeVisible();
    await expect(table.getByRole('row').filter({ hasText: /^Captured/ })).toHaveCount(0);
    await page.getByLabel('Search payments').fill('no-such-booking');
    await expect(page.getByText('No payments match.')).toBeVisible();
  });

  test('GP-7: capture a booking; the invoice is issued and the ledger balances, all pointing at the booking', async ({
    page,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/payments');
    await page
      .getByRole('group', { name: 'Show payments that are' })
      .getByRole('button', { name: 'Needs action' })
      .click();
    const row = page
      .getByRole('table', { name: 'Payments by booking' })
      .getByRole('row')
      .filter({ hasText: 'Awaiting capture' })
      .first();
    await expect(row).toBeVisible();
    bookingReference = (await row.getByRole('link').innerText()).trim();
    await row.getByRole('link').click();

    await expect(page.locator('[data-screen-id="F-04.2"]')).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: new RegExp(bookingReference) }),
    ).toContainText(bookingReference);
    await expect(page.getByText(/Mock payment gateway \(development\)/)).toBeVisible();
    await page.getByRole('button', { name: 'Capture payment' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Note (optional)').fill('E2E GP-7 capture');
    await dialog.getByRole('button', { name: 'Capture payment' }).click();

    const done = page.getByText(/Payment of .* captured\. Invoice .* issued/);
    await expect(done).toBeVisible();
    invoiceNumber = ((await done.innerText()).match(/Invoice (\S+) issued/) ?? [])[1] ?? '';
    expect(invoiceNumber).toMatch(/^BN\//);
    await expect(
      page.getByRole('heading', { level: 2, name: new RegExp(bookingReference) }),
    ).toContainText('Captured');
    await expect(page.getByRole('button', { name: 'Capture payment' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Refund' })).toBeVisible();

    // F-06: the booking's entries balance and point at the booking.
    await page.getByRole('link', { name: 'Open the ledger for this booking' }).click();
    await expect(page.locator('[data-screen-id="F-06"]')).toBeVisible();
    await expect(page.getByText('Debits equal credits for these entries.')).toBeVisible();
    const entries = page.getByRole('table', { name: 'Ledger entries, newest first' });
    await expect(entries.getByRole('link', { name: bookingReference }).first()).toBeVisible();
    await expect(entries).toContainText('Partner payable');
    await expect(entries).toContainText('Platform revenue');

    // F-05: the invoice is listed under the same booking.
    await page.goto('/finance/invoices');
    await page.getByLabel('Search invoices').fill(invoiceNumber);
    const invoices = page.getByRole('table', { name: 'Customer invoices' });
    await expect(invoices.getByRole('row').filter({ hasText: invoiceNumber })).toContainText(
      bookingReference,
    );
  });

  test('F-05: an invoice previews as a document and can be resent', async ({ page }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/invoices');
    await page.getByLabel('Search invoices').fill(invoiceNumber);
    const row = page
      .getByRole('table', { name: 'Customer invoices' })
      .getByRole('row')
      .filter({ hasText: invoiceNumber });
    await row.getByRole('button', { name: 'Preview' }).click();
    const dialog = page.getByRole('dialog');
    const frame = dialog.frameLocator('iframe');
    await expect(frame.getByText(invoiceNumber).first()).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();

    await row.getByRole('button', { name: 'Resend' }).click();
    await expect(
      page.getByText(new RegExp(`Invoice ${invoiceNumber.replace('/', '\\/')} queued`)),
    ).toBeVisible();
  });

  test('F-04.2: a refund needs an amount and a reason, issues a credit note and keeps the ledger balanced', async ({
    page,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/payments');
    await page.getByLabel('Search payments').fill(bookingReference);
    await page.getByRole('link', { name: bookingReference }).click();
    // Wait for the payment screen first: on the list, the "Refunds" filter chip also matches "Refund".
    await expect(page.locator('[data-screen-id="F-04.2"]')).toBeVisible();
    await page.getByRole('button', { name: 'Refund' }).click();
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', { name: 'Refund' });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Refund amount (₹)').fill('10');
    await dialog.getByLabel('Reason').fill('E2E GP-7 goodwill refund');
    await confirm.click();
    const issued = page.getByText(/Refunded ₹10\.00\. Credit note .* issued/);
    await expect(issued).toBeVisible();
    const creditNote =
      ((await issued.innerText()).match(/Credit note (\S+) issued/) ?? [])[1] ?? '';
    expect(creditNote).toMatch(/^CN\//);

    await page.goto('/finance/invoices');
    await page.getByRole('tab', { name: 'Credit notes' }).click();
    await page.getByLabel('Search credit notes').fill(creditNote);
    await expect(
      page
        .getByRole('table', { name: 'Credit notes' })
        .getByRole('row')
        .filter({ hasText: creditNote }),
    ).toContainText(bookingReference);

    await page.goto('/finance/ledger');
    await expect(page.getByText('Debits equal credits for these entries.')).toBeVisible();
  });

  test('F-04.2: a failed payment shows the gateway reason and a retry link can be sent', async ({
    page,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/payments');
    await page
      .getByRole('group', { name: 'Show payments that are' })
      .getByRole('button', { name: 'Failed' })
      .click();
    await page
      .getByRole('table', { name: 'Payments by booking' })
      .getByRole('row')
      .filter({ hasText: /^.*Failed/ })
      .first()
      .getByRole('link')
      .click();
    await expect(page.getByText(/Declined by the bank \(demo\)/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Send retry link' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Send retry link' }).click();
    await expect(page.getByText(/Retry link queued through/)).toBeVisible();
    await expect(
      page.getByText(/A retry link has been sent to the person who booked/),
    ).toBeVisible();
  });

  test('F-04.2: a cancelled booking is charged by the signed-off rule, all platform revenue', async ({
    page,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/payments');
    await page.getByLabel('Search payments').fill('FDM');
    const cancelled = page
      .getByRole('table', { name: 'Payments by booking' })
      .getByRole('row')
      .filter({ hasText: 'Cancelled' })
      .first();
    await cancelled.getByRole('link').click();
    await page.getByRole('button', { name: 'Charge cancellation' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reason').fill('E2E: cancelled after the crew was assigned');
    await dialog.getByRole('button', { name: 'Charge cancellation' }).click();
    await expect(page.getByText('Cancellation charge applied and invoiced.')).toBeVisible();
    await expect(page.getByText('Cancellation charge', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Charge cancellation' })).toHaveCount(0);
  });

  test('F-05: a hospital invoice is issued with a number and paid with one bank payment', async ({
    page,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/invoices');
    await page.getByRole('tab', { name: 'Hospital invoices' }).click();
    const table = page.getByRole('table', { name: 'Hospital invoices' });
    const draft = table.getByRole('row').filter({ hasText: 'Draft (no number yet)' }).first();
    await expect(draft).toContainText('City General Hospital');
    await draft.getByRole('button', { name: 'Finalize and issue' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice' }).click();
    const issued = page.getByText(/Hospital invoice HI\/\S+ issued\./);
    await expect(issued).toBeVisible();
    const number = ((await issued.innerText()).match(/(HI\/\S+) issued/) ?? [])[1] ?? '';

    const row = table.getByRole('row').filter({ hasText: number });
    await row.getByRole('button', { name: 'Record payment' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Bank reference').fill(`UTR${unique().toUpperCase()}`);
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByText(/Every trip on .* is now paid/)).toBeVisible();
    await expect(table.getByRole('row').filter({ hasText: number })).toContainText('Paid');
  });

  test('F-06: a second person approves an adjustment; the proposer cannot approve their own', async ({
    page,
    browser,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/ledger');
    const pending = page.getByRole('table', { name: 'Pending ledger adjustments' });
    await expect(pending).toBeVisible();
    await expect(pending).toContainText('Demo: a correction waiting for a second person');

    await pending.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').getByLabel('Reason').fill('E2E: approving my own proposal');
    await page.getByRole('dialog').getByRole('button', { name: 'Approve and post' }).click();
    await expect(page.getByRole('dialog').getByText(/Not permitted/)).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    const context = await browser.newContext();
    const checker = await context.newPage();
    await signIn(checker, STAFF.financeB);
    await checker.goto('/finance/ledger');
    await checker
      .getByRole('table', { name: 'Pending ledger adjustments' })
      .getByRole('button', { name: 'Approve' })
      .click();
    await checker.getByRole('dialog').getByLabel('Reason').fill('E2E: checked against the booking');
    await checker.getByRole('dialog').getByRole('button', { name: 'Approve and post' }).click();
    await expect(checker.getByText(/Adjustment approved\. New entries were added/)).toBeVisible();
    await expect(checker.getByRole('table', { name: 'Pending ledger adjustments' })).toHaveCount(0);
    await expect(checker.getByText('Debits equal credits for these entries.')).toBeVisible();
    await expect(
      checker.getByRole('table', { name: 'Ledger entries, newest first' }),
    ).toContainText('Adjustment');
    await context.close();
  });
});
