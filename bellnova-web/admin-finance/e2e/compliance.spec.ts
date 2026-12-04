import type { Page } from '@playwright/test';
import { STAFF, expect, signIn, test } from './support';

/**
 * GP-2, GP-3 and GP-4 (Phase 2), against the real backend with two-step enforced and the compliance demo
 * scenario seeded (ABC Ambulance Services, its vehicle TS09AB1234, the crew member Ravi K.).
 *
 *   GP-2  the Compliance & Quality officer reviews ABC Ambulance Services and approves it.
 *   GP-3  its vehicle becomes ELIGIBLE once approved (eligibility is not availability).
 *   GP-4  a crew member's government ID stays hidden until it is revealed with a reason; its file is
 *         locked (423) until then; the reveal is time-limited and is recorded.
 *
 * The seed (run in global setup) puts every golden-path subject back to its starting state.
 */
// Documents are decided one at a time against a real backend, so allow more than the 30 s default.
test.describe.configure({ mode: 'serial', timeout: 90_000 });

async function verifyEveryWaitingDocument(page: Page, table: string): Promise<void> {
  const documents = page.getByRole('table', { name: table });
  await expect(documents).toBeVisible();
  // Verify them one at a time: the list reloads after each decision.
  for (let guard = 0; guard < 12; guard += 1) {
    const waiting = documents.getByRole('button', { name: /^Verify / });
    const before = await waiting.count();
    if (before === 0) break;
    await waiting.first().click();
    await expect(page.getByText(/verified\.$/).first()).toBeVisible();
    // Wait for the reload to take that document off the list before looking for the next one;
    // otherwise the next click can land on the row that is about to disappear.
    await expect(waiting).toHaveCount(before - 1);
  }
  await expect(documents.getByRole('button', { name: /^Verify / })).toHaveCount(0);
}

async function decide(page: Page, button: string, reason: string): Promise<void> {
  await page
    .getByRole('group', { name: /^Decisions for/ })
    .getByRole('button', { name: button })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reason').fill(reason);
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.describe('Phase 2 golden paths', () => {
  test('A-01 shows what needs attention and links to the queues', async ({ page }) => {
    await signIn(page, STAFF.compliance);
    await page.goto('/admin');
    await expect(page.locator('[data-screen-id="A-01"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('GP-2: review starts, documents are verified, the organisation is approved with a reason', async ({
    page,
  }) => {
    await signIn(page, STAFF.compliance);
    await page.goto('/admin/partners');
    await expect(page.locator('[data-screen-id="A-02"]')).toBeVisible();
    await page
      .getByRole('group', { name: 'Show organisations that are' })
      .getByRole('button', { name: 'Submitted or under review' })
      .click();
    await page.getByRole('link', { name: 'ABC Ambulance Services' }).click();
    await expect(page.locator('[data-screen-id="A-02.2"]')).toBeVisible();

    // Starting the review is recorded, so others can see someone is working on it.
    await page.getByRole('button', { name: 'Start review' }).click();
    await expect(page.getByText('Review started.')).toBeVisible();

    // Approval waits on the unverified documents, and says so in plain words.
    await expect(page.getByText('Approval waits on:')).toBeVisible();
    await verifyEveryWaitingDocument(page, 'Organisation documents');

    await decide(page, 'Approve', 'E2E: every document verified');
    await expect(
      page.getByRole('heading', { level: 2, name: /ABC Ambulance Services/ }),
    ).toContainText('Approved');
    // The decision is in the history with its reason.
    await expect(page.getByText('E2E: every document verified').first()).toBeVisible();
  });

  test('GP-3: the vehicle is Eligible only after its own review, and the reasons are plain', async ({
    page,
  }) => {
    await signIn(page, STAFF.compliance);
    await page.goto('/admin/vehicles');
    await expect(page.locator('[data-screen-id="A-04"]')).toBeVisible();
    await page.getByLabel('Search vehicles').fill('TS09AB1234');
    await page.getByRole('link', { name: 'TS09AB1234' }).click();
    await expect(page.locator('[data-screen-id="A-04.2"]')).toBeVisible();

    // Before the review: not eligible, with reasons a person can act on.
    const eligibility = page.getByRole('heading', { level: 2, name: 'Eligibility' });
    await expect(eligibility).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Why this vehicle is not eligible' }),
    ).toBeVisible();
    await expect(page.getByText(/does not say whether it is online/)).toBeVisible();

    await verifyEveryWaitingDocument(page, 'Vehicle documents');
    await decide(page, 'Approve', 'E2E: documents and equipment checked');

    await expect(page.getByText('Nothing is holding this vehicle back.')).toBeVisible();
    await expect(page.getByText('Eligible', { exact: true }).first()).toBeVisible();

    // And it is listed as eligible.
    await page.goto('/admin/vehicles');
    await page
      .getByRole('group', { name: 'Show vehicles that are' })
      .getByRole('button', { name: 'Eligible', exact: true })
      .click();
    await expect(page.getByRole('link', { name: 'TS09AB1234' })).toBeVisible();
  });

  test('GP-4: a government ID is hidden, its file is locked, then a reasoned reveal opens both for a few minutes', async ({
    page,
  }) => {
    await signIn(page, STAFF.compliance);
    await page.goto('/admin/crew');
    await expect(page.locator('[data-screen-id="A-05"]')).toBeVisible();
    await page.getByLabel('Search crew').fill('Ravi');
    await page.getByRole('link', { name: 'Ravi K.' }).click();
    await expect(page.locator('[data-screen-id="A-05.2"]')).toBeVisible();

    // Hidden: only the last four characters are shown.
    const number = page.getByTestId('number-GOVERNMENT_ID');
    await expect(number).toHaveText(/^••••9021$/);

    // The file is locked until the number is revealed.
    await page.getByRole('button', { name: 'View file 1 of Government ID' }).click();
    await expect(page.getByText(/Reveal this document/)).toBeVisible();

    // Reveal needs a reason; the full number then shows with a countdown.
    await page.getByRole('button', { name: 'Reveal Government ID' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Reveal number' })).toBeDisabled();
    await dialog.getByLabel('Reason').fill('E2E: matching the ID to the licence');
    await dialog.getByRole('button', { name: 'Reveal number' }).click();
    await expect(number).toHaveText('XXXX-XXXX-9021');
    await expect(page.getByText(/Visible for \d+:\d{2}/)).toBeVisible();

    // The file opens now.
    const popup = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'View file 1 of Government ID' }).click();
    await (await popup).close();
  });

  test('A-07: the policy shows its published version and what is sensitive', async ({ page }) => {
    await signIn(page, STAFF.superAdmin);
    await page.goto('/admin/policy');
    await expect(page.locator('[data-screen-id="A-07"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Published version' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Documents for crew' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Published versions' })).toBeVisible();
  });
});
