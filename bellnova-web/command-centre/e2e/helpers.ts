import { expect, type Page } from '@playwright/test';

/** Obviously fictional demo staff created by `npm run seed:demo-staff` in the backend. */
export const DEMO = {
  dispatcher: '+919999900001',
  supervisor: '+919999900002',
  quality: '+919999900003',
  /** Desk agent of the Demo Hospital: creates hospital bookings in tests. */
  hospitalDesk: '+919999900004',
  /** Owner of the Demo Fleet: can list its vehicles through the API. */
  fleetOwner: '+919999900015',
  /** Has no membership at all: signs in successfully but has no console role. */
  outsider: '+919999900099',
} as const;

/** The development OTP adapter accepts this fixed code (DEV_OTP_CODE in the backend .env). */
export const DEV_OTP = process.env.E2E_DEV_OTP ?? '246810';

export async function signIn(page: Page, phone: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Mobile number').fill(phone);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('One-time code').fill(DEV_OTP);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    page
      .getByRole('button', { name: 'Sign out' })
      .or(page.getByRole('heading', { name: /no access/i }))
      .first(),
  ).toBeVisible();
}
