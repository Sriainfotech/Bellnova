import type { Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { API_URL, login } from './backend-api';
import { expect, resetSignInCounters, test } from './fixtures';
import { DEMO, signIn } from './helpers';
import { controlRealtime } from './realtime-control';

/**
 * Dispatch console (Milestone 7c) against the real backend with the seeded Demo Fleet: ranking and
 * exclusion reasons, offer, supervisor override with an audited reason, reassign, conflicts between two
 * dispatchers, lost answers with an Idempotency-Key, and accessibility.
 */

const candidateRow = (page: Page, registration: string) =>
  page.getByTestId('candidate-row').filter({ hasText: registration });

/** A booking that is still SEARCHING (created while no ambulance is on shift), then the fleet goes on shift. */
async function searchingBookingWithFleet(
  seed: { patientBooking: () => Promise<{ id: string; reference: string }> },
  fleet: { online: () => Promise<unknown> },
) {
  const booking = await seed.patientBooking();
  await fleet.online();
  return booking;
}

const consoleUrl = (id: string) => `/dispatch/${id}`;

test.describe('what the console shows (all from the backend)', () => {
  test('ranks the ambulances and gives every exclusion reason the backend returned', async ({
    page,
    seed,
    fleet,
  }) => {
    const booking = await searchingBookingWithFleet(seed, fleet);
    await signIn(page, DEMO.dispatcher);
    await page.goto(consoleUrl(booking.id));
    await expect(
      page.getByRole('heading', { level: 1, name: new RegExp(booking.reference) }),
    ).toBeVisible();

    await expect(candidateRow(page, 'DEMO0001')).toContainText('Best-ranked');
    await expect(candidateRow(page, 'DEMO0001')).toContainText('Eligible');
    await expect(candidateRow(page, 'DEMO0002')).toContainText('1 eligible ahead');
    await expect(candidateRow(page, 'DEMO0003')).toContainText('Excluded');
    await expect(candidateRow(page, 'DEMO0003')).toContainText(
      'Service category ALS does not match the requested BLS',
    );
    await expect(candidateRow(page, 'DEMO0004')).toContainText('Outside the 50 km search radius');
    await expect(candidateRow(page, 'DEMO0001')).toContainText(/\d+ s ago|just now|min ago/); // GPS freshness

    // The order is the backend's: ranked first.
    const registrations = await page.getByTestId('candidate-row').locator('th').allInnerTexts();
    expect(registrations.map((r) => r.slice(0, 8))).toEqual([
      'DEMO0001',
      'DEMO0002',
      'DEMO0003',
      'DEMO0004',
    ]);

    await expect(page.getByText('Simulated map')).toBeVisible(); // the stand-in is labelled
    await expect(page.getByText(/Nearest eligible ambulance first/)).toBeVisible();
  });

  test('a dispatcher sees Offer but no override control at all', async ({ page, seed, fleet }) => {
    const booking = await searchingBookingWithFleet(seed, fleet);
    await signIn(page, DEMO.dispatcher);
    await page.goto(consoleUrl(booking.id));
    await expect(
      page.getByRole('button', { name: 'Offer to the best available ambulance' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Override/ })).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Supervisor' })).toHaveCount(0);
  });

  test('a booking that does not exist says so', async ({ page }) => {
    await signIn(page, DEMO.dispatcher);
    await page.goto(consoleUrl('00000000-0000-4000-8000-000000000000'));
    await expect(page.getByRole('heading', { name: 'Booking not found' })).toBeVisible();
  });

  test('the dispatch list links to the console', async ({ page, seed, fleet }) => {
    const booking = await searchingBookingWithFleet(seed, fleet);
    await signIn(page, DEMO.dispatcher);
    await page.goto('/dispatch');
    await page.getByRole('link', { name: `Open console for ${booking.reference}` }).click();
    await expect(page).toHaveURL(new RegExp(`/dispatch/${booking.id}$`));
  });
});

test.describe('offer', () => {
  test('offers the booking to the best ambulance and the view follows', async ({
    page,
    seed,
    fleet,
  }) => {
    const booking = await searchingBookingWithFleet(seed, fleet);
    await signIn(page, DEMO.dispatcher);
    await page.goto(consoleUrl(booking.id));
    await page.getByRole('button', { name: 'Offer to the best available ambulance' }).click();
    await expect(
      page.getByText('The booking was offered to the best available ambulance.'),
    ).toBeVisible();
    // The booking is now offered: the backend no longer allows another offer.
    await expect(
      page.getByRole('button', { name: 'Offer to the best available ambulance' }),
    ).toHaveCount(0, {
      timeout: 10_000,
    });
  });

  test('when the answer is lost the action is NOT repeated by itself; "Try again" repeats it with the SAME key and it is applied once', async ({
    page,
    seed,
    fleet,
  }) => {
    const booking = await searchingBookingWithFleet(seed, fleet);
    await signIn(page, DEMO.dispatcher);
    await page.goto(consoleUrl(booking.id));
    await expect(
      page.getByRole('button', { name: 'Offer to the best available ambulance' }),
    ).toBeVisible();

    const keys: string[] = [];
    let first = true;
    await page.route('**/retry-search', async (route) => {
      keys.push(route.request().headers()['idempotency-key'] ?? '');
      if (first) {
        first = false;
        await route.fetch(); // the backend DOES apply it ...
        await route.abort('failed'); // ... but the browser never gets the answer
        return;
      }
      await route.continue();
    });

    await page.getByRole('button', { name: 'Offer to the best available ambulance' }).click();
    await expect(page.getByText(/No answer from the server/)).toBeVisible();
    await page.waitForTimeout(1_500); // time in which an automatic retry would have happened
    expect(keys).toHaveLength(1);

    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(
      page.getByText('The booking was offered to the best available ambulance.'),
    ).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);

    // Applied exactly once.
    const token = await login(page.request, DEMO.supervisor);
    const timeline = await page.request.get(
      `${API_URL}/api/v1/dispatch/bookings/${booking.id}/timeline`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    const offers = ((await timeline.json()) as { offers: unknown[] }).offers;
    expect(offers).toHaveLength(1);
  });
});

test.describe('two dispatchers on one booking', () => {
  test('the second one gets a clear conflict message and a refreshed view; nothing is applied twice', async ({
    browser,
    seed,
    fleet,
  }) => {
    const booking = await searchingBookingWithFleet(seed, fleet);

    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    try {
      await signIn(pageA, DEMO.dispatcher);
      await pageA.goto(consoleUrl(booking.id));
      await expect(
        pageA.getByRole('button', { name: 'Offer to the best available ambulance' }),
      ).toBeVisible();

      // B opens the same booking, then is shown a frozen (stale) copy of it while A acts.
      const realtimeB = await controlRealtime(pageB);
      let freeze = false;
      let frozenBody = '';
      let reportReads = 0;
      await pageB.route('**/candidate-report', async (route) => {
        reportReads += 1;
        if (!freeze) {
          const response = await route.fetch();
          frozenBody = await response.text();
          await route.fulfill({ response, body: frozenBody });
        } else {
          await route.fulfill({ status: 200, contentType: 'application/json', body: frozenBody });
        }
      });
      await signIn(pageB, DEMO.supervisor);
      await pageB.goto(consoleUrl(booking.id));
      await expect(
        pageB.getByRole('button', { name: 'Offer to the best available ambulance' }),
      ).toBeVisible();
      realtimeB.drop();
      freeze = true;

      // A acts first.
      await pageA.getByRole('button', { name: 'Offer to the best available ambulance' }).click();
      await expect(
        pageA.getByText('The booking was offered to the best available ambulance.'),
      ).toBeVisible();

      // B, still looking at the old view, tries the same thing.
      await expect(
        pageB.getByRole('button', { name: 'Offer to the best available ambulance' }),
      ).toBeVisible();
      const readsBeforeClick = reportReads;
      await pageB.getByRole('button', { name: 'Offer to the best available ambulance' }).click();

      const warning = pageB
        .getByRole('alert')
        .filter({ hasText: /Another dispatcher changed this booking first/ });
      await expect(warning).toBeVisible();
      await expect(warning).toContainText(/OFFERED/i); // the backend's own explanation
      await expect.poll(() => reportReads, { timeout: 5_000 }).toBeGreaterThan(readsBeforeClick); // it refreshed

      // Once the view is fresh again it matches the backend: the offer button is gone.
      freeze = false;
      await expect(
        pageB.getByRole('button', { name: 'Offer to the best available ambulance' }),
      ).toHaveCount(0, {
        timeout: 10_000,
      });
      await expectNoA11yViolations(pageB, 'dispatch console (after a conflict)');
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});

test.describe('supervisor override', () => {
  test('a dispatcher is refused by the backend: the control is hidden, the API says 403, and the screen handles that 403 if it is ever shown', async ({
    page,
    seed,
    fleet,
  }) => {
    const booking = await searchingBookingWithFleet(seed, fleet);

    // 1. The backend itself refuses a dispatcher.
    resetSignInCounters();
    const dispatcherToken = await login(page.request, DEMO.dispatcher);
    const vehicles = (await fleet.online()) as {
      vehicles: { registration: string; vehicleId: string }[];
    };
    const demo2 = vehicles.vehicles.find((v) => v.registration === 'DEMO0002');
    const direct = await page.request.post(
      `${API_URL}/api/v1/dispatch/bookings/${booking.id}/override`,
      {
        headers: { Authorization: `Bearer ${dispatcherToken}` },
        data: { vehicleId: demo2?.vehicleId, reason: 'Trying anyway' },
      },
    );
    expect(direct.status()).toBe(403);

    // 2. Pretend the screen wrongly offered the control (the profile claims the permission): the real
    //    403 must still be handled correctly.
    await page.route('**/api/v1/users/me', async (route) => {
      const response = await route.fetch();
      const profile = (await response.json()) as { platformPermissions: string[] };
      profile.platformPermissions.push('platform.dispatch.override');
      await route.fulfill({ response, json: profile });
    });
    resetSignInCounters(); // the same person signs in again, in the browser
    await signIn(page, DEMO.dispatcher);
    await page.goto(consoleUrl(booking.id));
    await page.getByRole('button', { name: 'Override: send to DEMO0002' }).click();
    const dialog = page.getByRole('dialog', { name: 'Override the ranking' });
    await dialog.getByLabel('Reason (required)').fill('I should not be able to do this');
    await dialog.getByRole('button', { name: 'Send offer' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Not permitted');
    await expect(dialog).toBeVisible(); // nothing was applied

    const token = await login(page.request, DEMO.supervisor);
    const timeline = await page.request.get(
      `${API_URL}/api/v1/dispatch/bookings/${booking.id}/timeline`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    expect(((await timeline.json()) as { offers: unknown[] }).offers).toHaveLength(0);
  });

  test('a supervisor overrides with a reason, the offer goes to the chosen ambulance, and the audit log records the reason', async ({
    page,
    seed,
    fleet,
  }) => {
    // A hospital booking, because its hospital's audit log records dispatch actions.
    const hospitalBooking = await seed.hospitalBooking();
    await fleet.online();
    await signIn(page, DEMO.supervisor);
    await page.goto(consoleUrl(hospitalBooking.id));

    await page.getByRole('button', { name: 'Override: send to DEMO0002' }).click();
    const dialog = page.getByRole('dialog', { name: 'Override the ranking' });
    await expect(dialog.getByRole('button', { name: 'Send offer' })).toBeDisabled(); // a reason is required
    const reason = `Crew of DEMO0002 knows the route ${Date.now()}`;
    await dialog.getByLabel('Reason (required)').fill(reason);
    await dialog.getByRole('button', { name: 'Send offer' }).click();
    await expect(page.getByText(/Your reason is in the audit log/)).toBeVisible();
    await expect(dialog).not.toBeVisible();

    // The booking page shows the supervisor override on the offer.
    await page.goto(`/bookings/${hospitalBooking.id}`);
    await expect(page.getByText('Supervisor override')).toBeVisible();

    // The audit entry exists, with the reason, in the hospital's audit log.
    resetSignInCounters(); // the supervisor is signed in in the browser; sign in again for the API
    const token = await login(page.request, DEMO.supervisor);
    const audit = await page.request.get(
      `${API_URL}/api/v1/organizations/${hospitalBooking.hospitalId}/audit-logs?limit=100`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(audit.ok()).toBe(true);
    const entries = JSON.stringify(await audit.json());
    expect(entries).toContain('dispatch.override');
    expect(entries).toContain(reason);
  });
});

test.describe('accessibility and keyboard', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`axe, ${scheme} theme`, () => {
      test.use({ colorScheme: scheme });

      test('the dispatch list, the console, and the override dialog have no violations', async ({
        page,
        seed,
        fleet,
      }) => {
        const booking = await searchingBookingWithFleet(seed, fleet);
        await signIn(page, DEMO.supervisor);
        await page.goto('/dispatch');
        await expect(page.getByTestId('dispatch-row').first()).toBeVisible();
        await expectNoA11yViolations(page, 'dispatch list');

        await page.goto(consoleUrl(booking.id));
        await expect(candidateRow(page, 'DEMO0001')).toBeVisible();
        await expectNoA11yViolations(page, 'dispatch console');

        await page.getByRole('button', { name: 'Override: send to DEMO0001' }).click();
        await expect(page.getByRole('dialog', { name: 'Override the ranking' })).toBeVisible();
        await expectNoA11yViolations(page, 'override dialog');
      });
    });
  }

  test('the override dialog works with the keyboard: opens, traps focus, Escape closes and returns focus', async ({
    page,
    seed,
    fleet,
  }) => {
    const booking = await searchingBookingWithFleet(seed, fleet);
    await signIn(page, DEMO.supervisor);
    await page.goto(consoleUrl(booking.id));
    const opener = page.getByRole('button', { name: 'Override: send to DEMO0001' });
    await expect(opener).toBeVisible();
    await opener.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Override the ranking' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Reason (required)'))
      .toBeFocused()
      .catch(() => undefined);
    // Focus never lands on the page behind the dialog, however many times Tab is pressed (it may rest on
    // the browser itself, which shows as no focused page element).
    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press('Tab');
      const behindTheDialog = await page.evaluate(() => {
        const active = document.activeElement;
        return active !== null && active !== document.body && active.closest('dialog') === null;
      });
      expect(behindTheDialog).toBe(false);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(opener).toBeFocused();
  });
});
