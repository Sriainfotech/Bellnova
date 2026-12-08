import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { backendDir, expect, runBackendNode, signIn, STAFF, test } from './support';
import type { Page } from '@playwright/test';

/**
 * Phase 5 against the real backend (two-step enforced, maker-checker on, the mock bank payout and the demo
 * data seeded): F-07 settlements, F-08 reconciliation, F-09 reports.
 *
 * GP-8: Finance A opens and calculates a cycle, cannot approve it, holds, releases and adjusts a batch;
 *       Finance B approves it and sends the payout through the mock bank; the partner statement shows the payout.
 * GP-9: a gateway settlement file is imported, its three exceptions are each resolved with a reason (one by a
 *       ledger adjustment that Finance B approves on F-06), and no exception is left open.
 *
 * Needs the backend started with PAYOUT_PROVIDER=test and a fresh *_test database per full run: one cycle
 * covers today, the demo gateway file can be imported once, and the demo partner's payable is paid here.
 * Finance A is the maker and Finance B the checker throughout.
 */
test.describe.configure({ mode: 'serial', timeout: 180_000 });

const PARTNER = 'ABC Ambulance Services';
/** The backend's own calendar day (COMPLIANCE_TIMEZONE), so the period always includes today's entries. */
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/** 30 days before today: a report covers at most 366 days, so a long-ago start would be refused. */
const monthAgo = () => {
  const d = new Date(today() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 30);
  return d.toISOString().slice(0, 10);
};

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

test.describe('GP-8 settlement cycle', () => {
  test('Finance A prepares the cycle and cannot approve it; Finance B approves and pays; the statement shows the payout', async ({
    page,
    browser,
  }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/settlements');
    await expect(page.locator('[data-screen-id="F-07"]')).toBeVisible();
    await expect(page.getByText('Loading the cycles…')).toHaveCount(0);

    // Open: finance chooses every date; nothing is filled in.
    await page.getByRole('button', { name: 'Open a cycle' }).click();
    const open = page.getByRole('dialog');
    await expect(open.getByLabel('Period starts')).toHaveValue('');
    await open.getByLabel('Period starts').fill(today());
    await open.getByLabel('Period ends').fill(today());
    await open.getByLabel('Payout date').fill(today());
    await open.getByRole('button', { name: 'Open cycle' }).click();
    await expect(page.getByText(/Cycle opened/)).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Cycle / })).toBeVisible();
    await expect(page.getByText(/Mock bank payout \(development\)/)).toBeVisible();

    // Calculate: one batch for the demo partner.
    await page.getByRole('button', { name: 'Calculate', exact: true }).click();
    await expect(page.getByText(/Calculated: \d+ batch/)).toBeVisible();
    const batches = page.getByRole('table', { name: 'Partner batches in this cycle' });
    const row = batches.getByRole('row', { name: new RegExp(PARTNER) });
    await expect(row).toContainText('Waiting for approval');

    // Hold and release, each with a reason.
    await row.getByRole('button', { name: `Hold ${PARTNER}` }).click();
    await page
      .getByRole('dialog')
      .getByLabel('Reason')
      .fill('GP-8: checking a trip with the partner');
    await page.getByRole('dialog').getByRole('button', { name: 'Put on hold' }).click();
    await expect(page.getByText(/is on hold and will be left out/)).toBeVisible();
    await expect(row).toContainText('On hold');
    await row.getByRole('button', { name: `Release ${PARTNER}` }).click();
    await page.getByRole('dialog').getByLabel('Reason').fill('GP-8: the trip is confirmed');
    await page.getByRole('dialog').getByRole('button', { name: 'Release' }).click();
    await expect(page.getByText(/is released and will be included/)).toBeVisible();
    await expect(row).toContainText('Waiting for approval');

    // A signed adjustment with a reason.
    await row.getByRole('button', { name: `Adjust ${PARTNER}` }).click();
    await page.getByRole('dialog').getByLabel('Amount (₹)').fill('-1');
    await page.getByRole('dialog').getByLabel('Reason').fill('GP-8: recovery of a ₹1 overpayment');
    await page.getByRole('dialog').getByRole('button', { name: 'Add adjustment' }).click();
    await expect(page.getByText(/Adjustment of −₹1\.00 added/)).toBeVisible();
    await expect(row).toContainText('−₹1.00');

    // Four-eyes: the person who calculated it cannot approve it.
    await page.getByRole('button', { name: 'Approve the cycle' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve the cycle' }).click();
    await expect(
      page.getByRole('dialog').getByText(/cannot approve it; ask a second finance person/),
    ).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    // Finance B approves and pays through the mock bank.
    const checkerContext = await browser.newContext();
    const checker = await checkerContext.newPage();
    await signIn(checker, STAFF.financeB);
    await checker.goto('/finance/settlements');
    await checker
      .getByRole('button', { name: /^View cycle/ })
      .first()
      .click();
    await expect(checker.getByRole('heading', { name: /^Cycle / })).toBeVisible();
    await checker.getByRole('button', { name: 'Approve the cycle' }).click();
    await checker.getByRole('dialog').getByRole('button', { name: 'Approve the cycle' }).click();
    await expect(checker.getByText('Cycle approved. The payout can now be sent.')).toBeVisible();

    await checker.getByRole('button', { name: 'Send the payout' }).click();
    const pay = checker.getByRole('dialog');
    await expect(pay.getByText(/This is a mock bank: no real money moves\./)).toBeVisible();
    await pay.getByRole('button', { name: 'Send the payout' }).click();
    await expect(
      checker.getByText(
        /Payout sent through Mock bank payout \(development\)\. Bank reference MOCKBANK-/,
      ),
    ).toBeVisible();
    const paidRow = checker
      .getByRole('table', { name: 'Partner batches in this cycle' })
      .getByRole('row', { name: new RegExp(PARTNER) });
    await expect(paidRow).toContainText('Paid');

    // The partner statement shows the payout, the adjustment and the bank reference.
    await paidRow.getByRole('button', { name: `Statement ${PARTNER}` }).click();
    await expect(
      checker.getByRole('heading', { name: `Partner statement: ${PARTNER}` }),
    ).toBeVisible();
    const statement = checker.getByRole('table', {
      name: `Settlement batches on the statement of ${PARTNER}`,
    });
    await expect(statement.getByRole('row').nth(1)).toContainText('Paid');
    await expect(statement.getByRole('row').nth(1)).toContainText('−₹1.00');
    await expect(statement.getByRole('row').nth(1)).toContainText('MOCKBANK-');
    await expect(checker.getByText(/Still owed to the partner by the ledger/)).toContainText(
      '₹0.00',
    );
    await checkerContext.close();

    // The audit log names who did each step, with the reasons.
    const auditContext = await browser.newContext();
    const admin = await auditContext.newPage();
    await signIn(admin, STAFF.superAdmin);
    await admin.goto('/admin/audit');
    const log = admin.getByRole('table', { name: 'Audit log' });
    await admin.getByLabel('Search the audit log').fill('GP-8: checking a trip with the partner');
    await expect(log.getByRole('row').filter({ hasText: 'settlement.held' }).first()).toContainText(
      'Meera',
    );
    await auditContext.close();
  });

  test('a cycle that already covers these days cannot be opened again', async ({ page }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/settlements');
    await page.getByRole('button', { name: 'Open a cycle' }).click();
    const open = page.getByRole('dialog');
    await open.getByLabel('Period starts').fill(today());
    await open.getByLabel('Period ends').fill(today());
    await open.getByLabel('Payout date').fill(today());
    await open.getByRole('button', { name: 'Open cycle' }).click();
    await expect(open.getByText(/Another settlement cycle already covers/)).toBeVisible();
  });
});

test.describe('GP-9 gateway reconciliation', () => {
  test('a gateway file is imported once and every exception is resolved with a reason', async ({
    page,
    browser,
  }, testInfo) => {
    // The sample file is built from the demo payments by a read-only backend script.
    const dir = testInfo.outputPath('files');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'gateway-demo.csv');
    runBackendNode(['scripts/demo-gateway-file.mjs', file]);
    const content = readFileSync(file, 'utf8');
    expect(content.split('\r\n')[0]).toBe('provider_reference,amount_paise,settled_on');
    expect(backendDir).toBeTruthy();

    await signIn(page, STAFF.financeA);
    await page.goto('/finance/reconciliation');
    await expect(page.locator('[data-screen-id="F-08"]')).toBeVisible();
    await expect(page.getByText('Debits equal credits across the whole ledger.')).toBeVisible();
    await expect(page.getByText('No open exceptions.')).toBeVisible();

    await page.getByLabel('Gateway settlement file (CSV)').setInputFiles(file);
    await page.getByRole('button', { name: 'Import file' }).click();
    await expect(
      page.getByText(/Imported gateway-demo\.csv: 4 rows, 1 matched, 3 to resolve\./),
    ).toBeVisible();
    await expect(page.getByText('3 open exceptions across every file.')).toBeVisible();
    const exceptions = page.getByRole('table', { name: 'Gateway exceptions, open first' });
    await expect(exceptions.getByRole('row').filter({ hasText: 'Amount differs' })).toHaveCount(1);
    await expect(exceptions.getByRole('row').filter({ hasText: 'Not captured here' })).toHaveCount(
      1,
    );
    await expect(exceptions.getByRole('row').filter({ hasText: 'Unknown payment' })).toHaveCount(1);

    // The same file again is refused, in words.
    await page.getByLabel('Gateway settlement file (CSV)').setInputFiles(file);
    await page.getByRole('button', { name: 'Import file' }).click();
    await expect(
      page.getByText(/This file was already imported as "gateway-demo\.csv"/),
    ).toBeVisible();

    // The resolve dialog is accessible in both themes.
    const mismatch = exceptions.getByRole('row').filter({ hasText: 'Amount differs' });
    await mismatch.getByRole('button', { name: /^Resolve / }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('What will you do').selectOption('ADJUST_LEDGER');
    await expectNoViolations(page, 'F-08 resolve dialog (light)');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectNoViolations(page, 'F-08 resolve dialog (dark)');
    await page.emulateMedia({ colorScheme: 'light' });

    // Resolve the mismatch by a ledger adjustment: new entries, which a second person approves.
    await dialog.getByLabel('Amount (₹)').nth(0).fill('-10');
    await dialog.getByLabel('Amount (₹)').nth(1).fill('-10');
    await dialog.getByLabel('Reason').fill('GP-9: the gateway kept a fee on this payment');
    await dialog.getByRole('button', { name: 'Resolve', exact: true }).click();
    await expect(page.getByText(/waits for a second person to approve it/)).toBeVisible();

    const dispute = exceptions.getByRole('row').filter({ hasText: 'Not captured here' });
    await dispute.getByRole('button', { name: /^Resolve / }).click();
    await page
      .getByRole('dialog')
      .getByLabel('What will you do')
      .selectOption('DISPUTE_WITH_GATEWAY');
    await page
      .getByRole('dialog')
      .getByLabel('Reason')
      .fill('GP-9: we never captured this payment');
    await page.getByRole('dialog').getByRole('button', { name: 'Resolve', exact: true }).click();
    await expect(
      page
        .getByText('2 open exceptions across every file.')
        .or(page.getByText('1 open exception across every file.')),
    ).toBeVisible();

    const unknown = exceptions.getByRole('row').filter({ hasText: 'Unknown payment' });
    await unknown.getByRole('button', { name: /^Resolve / }).click();
    await page
      .getByRole('dialog')
      .getByLabel('What will you do')
      .selectOption('ESCALATE_TO_GATEWAY');
    await page
      .getByRole('dialog')
      .getByLabel('Reason')
      .fill('GP-9: asked the gateway who paid this');
    await page.getByRole('dialog').getByRole('button', { name: 'Resolve', exact: true }).click();
    await expect(page.getByText('No open exceptions.')).toBeVisible();

    // Resolved ones stay listed with what was done and why.
    await page.getByRole('button', { name: 'Resolved' }).click();
    await expect(exceptions.getByRole('row').filter({ hasText: 'Unknown payment' })).toContainText(
      'Escalate to the gateway: GP-9: asked the gateway who paid this',
    );

    // Finance B approves the adjustment on the ledger; until then nothing was posted.
    const checkerContext = await browser.newContext();
    const checker = await checkerContext.newPage();
    await signIn(checker, STAFF.financeB);
    await checker.goto('/finance/ledger');
    const pending = checker.getByRole('table', { name: 'Pending ledger adjustments' });
    const mine = pending.getByRole('row').filter({ hasText: 'GP-9: the gateway kept a fee' });
    await expect(mine).toHaveCount(1);
    await mine.getByRole('button', { name: 'Approve' }).click();
    await checker
      .getByRole('dialog')
      .getByLabel('Reason')
      .fill('GP-9: checked against the gateway statement');
    await checker.getByRole('dialog').getByRole('button', { name: 'Approve and post' }).click();
    await expect(checker.getByText(/Adjustment approved\. New entries were added/)).toBeVisible();
    await expect(checker.getByText('Debits equal credits for these entries.')).toBeVisible();
    await checkerContext.close();
  });
});

test.describe('F-09 finance reports', () => {
  test('shows a report for a period and downloads the CSV file', async ({ page }) => {
    await signIn(page, STAFF.financeA);
    await page.goto('/finance/reports');
    await expect(page.locator('[data-screen-id="F-09"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show the report' })).toBeDisabled();

    await page.getByLabel('Report').selectOption('payment-failures');
    await expect(
      page.getByText('Gateway payments that failed in the period', { exact: false }),
    ).toBeVisible();
    await page.getByLabel('From').fill(monthAgo());
    await page.getByLabel('To').fill(today());
    await page.getByRole('button', { name: 'Show the report' }).click();
    const table = page.getByRole('table', { name: 'Payment failures figures' });
    await expect(table).toBeVisible();
    await expect(table).toContainText('Declined by the bank (demo)');
    await expect(page.getByRole('heading', { name: /^Payment failures, / })).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`finance-payment-failures-${monthAgo()}-${today()}.csv`);
    const text = readFileSync((await file.path())!, 'utf8');
    expect(text.split('\r\n')[0]).toBe(
      'failed_on,booking_reference,method,amount_paise,failure_reason',
    );
    expect(text).toContain('Declined by the bank (demo)');

    // A period of more than a year is refused in words.
    await page.getByLabel('From').fill('2019-01-01');
    await page.getByRole('button', { name: 'Show the report' }).click();
    // The same sentence is also the field's permanent hint, so look inside the alert: it is the refusal itself.
    await expect(
      page.getByRole('alert').getByText('A report covers at most 366 days'),
    ).toBeVisible();
  });
});

test.describe('accessibility of the populated Phase 5 screens', () => {
  test('F-07, F-08 and F-09 have no violations in light and dark', async ({ page }) => {
    test.setTimeout(240_000);
    await signIn(page, STAFF.financeA);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });

      await page.goto('/finance/settlements');
      // Wait for the screen itself: "no loading text" is also true before anything has rendered.
      await page.getByRole('heading', { level: 1 }).waitFor();
      await expect(page.getByText('Loading the cycles…')).toHaveCount(0);
      await expectNoViolations(page, `F-07 list (${scheme})`);
      await page
        .getByRole('button', { name: /^View cycle/ })
        .first()
        .click();
      await expect(page.getByRole('heading', { name: /^Cycle / })).toBeVisible();
      await page.getByRole('button', { name: `Statement ${PARTNER}` }).click();
      await expect(page.getByText('Loading the statement…')).toHaveCount(0);
      await expectNoViolations(page, `F-07 cycle and statement (${scheme})`);
      await page.getByRole('button', { name: 'Open a cycle' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoViolations(page, `F-07 open-cycle dialog (${scheme})`);
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

      await page.goto('/finance/reconciliation');
      await page.getByRole('heading', { level: 1 }).waitFor();
      await expect(page.getByText(/^(Loading|Checking)/)).toHaveCount(0);
      await expectNoViolations(page, `F-08 (${scheme})`);

      await page.goto('/finance/reports');
      await page.getByRole('heading', { level: 1 }).waitFor();
      await page.getByLabel('Report').selectOption('gst');
      await page.getByLabel('From').fill(monthAgo());
      await page.getByLabel('To').fill(today());
      await page.getByRole('button', { name: 'Show the report' }).click();
      await expect(page.getByRole('table', { name: 'GST summary figures' })).toBeVisible();
      await expectNoViolations(page, `F-09 (${scheme})`);
    }
  });
});
