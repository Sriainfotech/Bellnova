import { expect, test } from './fixtures';
import { DEMO, signIn } from './helpers';
import { controlRealtime } from './realtime-control';

/**
 * Runs PAST one access-token lifetime. The backend must be started with a short lifetime
 * (AUTH_ACCESS_TOKEN_TTL_SECONDS=60, the minimum; web-verify.ps1 and CI do this). With the normal 15
 * minutes this test is skipped, because waiting that long is not practical.
 */
test.describe('the live connection and access-token renewal', () => {
  test('stays live past one token lifetime and re-authenticates with the RENEWED token on reconnect', async ({
    page,
    seed,
  }) => {
    test.setTimeout(240_000);
    let lifetimeSeconds = 900;
    let refreshes = 0;
    const socketFrames: string[] = [];
    page.on('websocket', (ws) => {
      ws.on('framereceived', (frame) => socketFrames.push(String(frame.payload)));
    });
    page.on('response', async (response) => {
      if (response.url().endsWith('/session/verify') && response.ok()) {
        lifetimeSeconds = ((await response.json()) as { expiresInSeconds: number })
          .expiresInSeconds;
      }
      if (response.url().endsWith('/session/refresh') && response.ok()) refreshes += 1;
    });

    const realtime = await controlRealtime(page);
    await signIn(page, DEMO.dispatcher);
    test.skip(
      lifetimeSeconds > 120,
      `Access tokens last ${lifetimeSeconds}s here; start the backend with AUTH_ACCESS_TOKEN_TTL_SECONDS=60 to run this test`,
    );
    const live = page.getByRole('status').filter({ hasText: /Live$/ });
    await expect(live).toBeVisible();
    const refreshesAtStart = refreshes;

    // 1. Idle for longer than the access token lives. The connection must stay up and the token must
    //    have been renewed in the background.
    await page.waitForTimeout((lifetimeSeconds + 10) * 1000);
    expect(refreshes).toBeGreaterThan(refreshesAtStart);
    await expect(live).toBeVisible();
    await expect(page.getByText(/Live connection lost/)).toHaveCount(0);

    // 2. The connection drops and comes back AFTER the original token expired: it must present the
    //    renewed token. (If it presented the old one the backend would refuse it and the screen
    //    would never go live again.)
    realtime.drop();
    await expect(page.getByText(/Live connection lost/)).toBeVisible({ timeout: 10_000 });
    realtime.restore();
    await expect(live).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(/Live connection lost/)).toHaveCount(0);
    expect(socketFrames.filter((f) => f.includes('Authentication required'))).toEqual([]);

    // 3. And live updates still work.
    const booking = await seed.patientBooking();
    await expect(
      page
        .getByRole('region', { name: /booking queue/i })
        .getByRole('row')
        .filter({ hasText: booking.reference }),
    ).toBeVisible({ timeout: 4_000 });
  });
});
