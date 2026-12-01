import type { APIRequestContext } from '@playwright/test';
import { randomInt, randomUUID } from 'node:crypto';
import { DEMO, DEV_OTP } from './helpers';

/**
 * Talks to the real backend directly (not through the UI) to create the bookings a test needs, and to
 * clean them up again. Requesters sign in with the development one-time code like everyone else.
 */
export const API_URL = process.env.E2E_API_URL ?? 'http://localhost:3000';

export async function login(api: APIRequestContext, phone: string): Promise<string> {
  const requested = await api.post(`${API_URL}/api/v1/auth/otp/request`, { data: { phone } });
  if (requested.status() !== 202) throw new Error(`OTP request failed: ${requested.status()}`);
  const verified = await api.post(`${API_URL}/api/v1/auth/otp/verify`, {
    data: { phone, code: DEV_OTP },
  });
  if (!verified.ok()) throw new Error(`OTP verify failed: ${verified.status()}`);
  return ((await verified.json()) as { accessToken: string }).accessToken;
}

const bookingBody = (label: string) => ({
  serviceCategory: 'BLS',
  pickup: { lat: 17.385, lng: 78.4867, address: `E2E pickup ${label}, Example Road` },
  destination: { lat: 17.44, lng: 78.3489, address: 'E2E destination, Example Hospital' },
  contactPhone: '+919900011122',
  patientName: 'E2E Demo Patient',
  mobilityNeeds: 'Needs a stretcher',
});

export type SeededBooking = {
  id: string;
  reference: string;
  /** Set for hospital bookings: the hospital organisation (its audit log records dispatch actions). */
  hospitalId?: string;
  cancel: () => Promise<void>;
};

export function createSeeder(api: APIRequestContext) {
  const created: SeededBooking[] = [];

  async function patientBooking(): Promise<SeededBooking> {
    // A fresh (fictional) patient per booking: sign-in limits are per number.
    const phone = `+9197${randomInt(10_000_000, 99_999_999)}`;
    const token = await login(api, phone);
    const headers = { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() };
    const res = await api.post(`${API_URL}/api/v1/bookings`, {
      headers,
      data: bookingBody(randomUUID().slice(0, 4)),
    });
    if (res.status() !== 201) throw new Error(`Patient booking failed: ${res.status()}`);
    const body = (await res.json()) as { id: string; reference: string };
    const booking: SeededBooking = {
      ...body,
      cancel: async () => {
        await api.post(`${API_URL}/api/v1/bookings/${body.id}/cancel`, {
          headers: { Authorization: `Bearer ${token}` },
          data: { reasonCode: 'OTHER', reason: 'E2E clean-up' },
        });
      },
    };
    created.push(booking);
    return booking;
  }

  async function hospitalBooking(): Promise<SeededBooking> {
    const token = await login(api, DEMO.hospitalDesk);
    const me = await api.get(`${API_URL}/api/v1/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const memberships = ((await me.json()) as { memberships: { organizationId: string }[] })
      .memberships;
    const hospitalId = memberships[0]?.organizationId;
    if (!hospitalId)
      throw new Error('The demo hospital desk agent has no hospital: run seed:demo-staff');
    const res = await api.post(`${API_URL}/api/v1/organizations/${hospitalId}/bookings`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { ...bookingBody(randomUUID().slice(0, 4)), hospitalReference: 'E2E-REF' },
    });
    if (res.status() !== 201) throw new Error(`Hospital booking failed: ${res.status()}`);
    const body = (await res.json()) as { id: string; reference: string };
    const booking: SeededBooking = {
      ...body,
      hospitalId,
      cancel: async () => {
        await api.post(`${API_URL}/api/v1/organizations/${hospitalId}/bookings/${body.id}/cancel`, {
          headers: { Authorization: `Bearer ${token}` },
          data: { reasonCode: 'OTHER', reason: 'E2E clean-up' },
        });
      },
    };
    created.push(booking);
    return booking;
  }

  /** Cancels everything this test created so the shared development database stays tidy. */
  async function cleanUp() {
    for (const booking of created.splice(0)) await booking.cancel().catch(() => undefined);
  }

  return { patientBooking, hospitalBooking, cleanUp };
}
