import type { APIRequestContext } from '@playwright/test';
import { API_URL, login } from './backend-api';
import { DEMO } from './helpers';

/**
 * The seeded Demo Fleet (backend `npm run seed:demo-staff`): DEMO0001 and DEMO0002 are eligible BLS
 * ambulances, DEMO0003 is an ALS ambulance (wrong category for a BLS booking), and DEMO0004 is placed far
 * away by default (outside the search radius). Tests put them on shift and move them through the real
 * driver API, then take them off shift again.
 */
const DRIVERS = [
  { registration: 'DEMO0001', phone: '+919999900011', lat: 17.387, lng: 78.4867 },
  { registration: 'DEMO0002', phone: '+919999900012', lat: 17.403, lng: 78.4867 },
  { registration: 'DEMO0003', phone: '+919999900013', lat: 17.388, lng: 78.4867 },
  { registration: 'DEMO0004', phone: '+919999900014', lat: 19.5, lng: 78.4867 },
] as const;

export type FleetVehicle = { registration: string; vehicleId: string };

export function createFleet(api: APIRequestContext) {
  const onShift: { token: string; orgId: string }[] = [];

  /** Puts the whole demo fleet on shift with a fresh location. Returns the vehicle ids. */
  async function online(): Promise<{ orgId: string; vehicles: FleetVehicle[] }> {
    const ownerToken = await login(api, DEMO.fleetOwner);
    const owner = { Authorization: `Bearer ${ownerToken}` };
    const me = await api.get(`${API_URL}/api/v1/users/me`, { headers: owner });
    const orgId = ((await me.json()) as { memberships: { organizationId: string }[] })
      .memberships[0]?.organizationId;
    if (!orgId) throw new Error('The demo fleet owner has no fleet: run seed:demo-staff');
    const listed = await api.get(`${API_URL}/api/v1/organizations/${orgId}/vehicles`, {
      headers: owner,
    });
    const vehicles = (await listed.json()) as { id: string; registrationNumber: string }[];

    const result: FleetVehicle[] = [];
    for (const driver of DRIVERS) {
      const vehicle = vehicles.find((v) => v.registrationNumber === driver.registration);
      if (!vehicle)
        throw new Error(`Demo vehicle ${driver.registration} missing: run seed:demo-staff`);
      const token = await login(api, driver.phone);
      const headers = { Authorization: `Bearer ${token}` };
      // A previous failed run may have left this vehicle on shift.
      await api.delete(`${API_URL}/api/v1/organizations/${orgId}/driver/shift`, { headers });
      const shift = await api.post(`${API_URL}/api/v1/organizations/${orgId}/driver/shift`, {
        headers,
        data: { vehicleId: vehicle.id },
      });
      if (shift.status() !== 201)
        throw new Error(`${driver.registration} cannot go on shift: ${shift.status()}`);
      onShift.push({ token, orgId });
      await report(api, orgId, token, driver.lat, driver.lng);
      result.push({ registration: driver.registration, vehicleId: vehicle.id });
    }
    return { orgId, vehicles: result };
  }

  /** Takes everyone off shift. Always call this, even when the test failed. */
  async function offline(): Promise<void> {
    for (const { token, orgId } of onShift.splice(0)) {
      await api
        .delete(`${API_URL}/api/v1/organizations/${orgId}/driver/shift`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        .catch(() => undefined);
    }
  }

  return { online, offline };
}

async function report(
  api: APIRequestContext,
  orgId: string,
  token: string,
  lat: number,
  lng: number,
): Promise<void> {
  const res = await api.post(`${API_URL}/api/v1/organizations/${orgId}/driver/location`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      lat,
      lng,
      accuracyM: 10,
      batteryPercent: 80,
      networkType: '4G',
      recordedAt: new Date().toISOString(),
    },
  });
  if (!res.ok()) throw new Error(`Location report failed: ${res.status()}`);
}
