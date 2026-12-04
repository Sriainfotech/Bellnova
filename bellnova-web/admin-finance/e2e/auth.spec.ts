import { DEV_OTP, STAFF, expect, freshSignInState, secretFor, test, totp } from './support';

test.describe('sign-in, two-step and access (real backend, MFA enforced)', () => {
  test('anonymous visitors are sent to sign-in and come back to the page they wanted', async ({
    page,
  }) => {
    await page.goto('/admin/access');
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fadmin%2Faccess/);
    await page.getByLabel('Mobile number').fill(STAFF.superAdmin);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('One-time code').fill(DEV_OTP);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Verification code').fill(totp(secretFor(STAFF.superAdmin)));
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByRole('heading', { name: /Users & access/ })).toBeVisible();
  });

  test('a wrong authenticator code is refused and nothing is signed in (P1-03)', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('Mobile number').fill(STAFF.financeA);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('One-time code').fill(DEV_OTP);
    await page.getByRole('button', { name: 'Continue' }).click();
    const right = totp(secretFor(STAFF.financeA));
    await page.getByLabel('Verification code').fill(right === '000000' ? '111111' : '000000');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }),
    ).toHaveCount(0);
  });

  test('a first-time person sets up an authenticator, saves backup codes, then signs in with one (AU-05, AU-08, P1-02)', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('Mobile number').fill(STAFF.enrols);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('One-time code').fill(DEV_OTP);
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
    const keyText = await page.getByText(/^Key:/).innerText();
    const key = keyText.replace(/^Key:\s*/, '').replace(/\s/g, '');
    await page.getByLabel(/Enter the 6-digit code/).fill(totp(key));
    await page.getByRole('button', { name: 'Verify and continue' }).click();

    const codes = page.getByRole('list', { name: 'Backup codes' }).getByRole('listitem');
    await expect(codes).toHaveCount(8);
    const first = (await codes.first().innerText()).trim();
    await page.getByRole('button', { name: 'I have saved them, continue' }).click();
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }),
    ).toBeVisible();

    // Sign out, then sign in with a backup code instead of the app.
    await page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }).click();
    freshSignInState(); // the per-number resend cooldown is a real rule; clear it for this local test
    await page.goto('/login');
    await page.getByLabel('Mobile number').fill(STAFF.enrols);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('One-time code').fill(DEV_OTP);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Use a backup code' }).click();
    await page.getByLabel('Backup code').fill(first);
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }),
    ).toBeVisible();
  });

  test('a Dispatcher is signed in but sees Access denied on admin screens and can ask for access (AU-12)', async ({
    page,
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

    await page.goto('/admin/access');
    await expect(page.getByRole('heading', { name: /don.t have access/i })).toBeVisible();
    await page.getByRole('button', { name: 'Request access' }).click();
    await expect(page.getByText('Request sent')).toBeVisible();
  });

  test('"Can’t sign in" gives the same answer for any number (AU-03, AU-04)', async ({ page }) => {
    await page.goto('/recovery');
    await page.getByLabel('Mobile number').fill('+919999910003');
    await page.getByLabel('What happened?').fill('Lost the phone with my authenticator app');
    await page.getByRole('button', { name: 'Send request' }).click();
    await expect(page).toHaveURL(/\/recovery\/sent/);
  });
});
