/**
 * Creates a realistic LOAD for development and automated performance tests: about 500 active bookings
 * and 100 vehicles on shift. Refuses to run outside development/test.
 *
 *   npm run seed:volume            create (replaces a previous volume seed)
 *   npm run seed:volume -- --remove   cancel the seeded bookings and put the seeded vehicles offline
 *
 * Everything is fictional. Bookings are written directly (not through the booking API) so thousands of
 * rows take seconds; they carry references starting with "VL" and idempotency keys starting with
 * "volume-". Status history is append-only by design, so removal cancels bookings rather than deleting.
 */
// This command must not run the background schedulers (notifications, offer timeouts, sweeps).
process.env.NOTIFICATIONS_PROCESS_INTERVAL_MS = '0';
process.env.DISPATCH_TIMEOUT_CHECK_INTERVAL_SECONDS = '0';
process.env.COMPLIANCE_EXPIRY_SWEEP_INTERVAL_MINUTES = '0';
process.env.ANALYTICS_ROLLUP_INTERVAL_MINUTES = '0';
process.env.INCIDENT_ESCALATION_CHECK_SECONDS = '0';

import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { MembershipsService } from '../modules/organizations/memberships.service';
import { Organization } from '../modules/organizations/organization.entity';
import { OrganizationsService } from '../modules/organizations/organizations.service';

export const VOLUME_VEHICLES = 100;
export const VOLUME_BOOKINGS = 500;
const FLEET = 'Volume Test Fleet';
const HOSPITAL = 'Volume Test Hospital';
const phone = (i: number) => `+91999100${String(i).padStart(4, '0')}`;

async function ensureOrganization(
  app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>>,
  name: string,
  type: 'HOSPITAL' | 'FLEET_PARTNER',
  actorUserId: string,
): Promise<string> {
  const db = app.get(DataSource);
  const existing = await db.getRepository(Organization).findOne({ where: { name, type } });
  if (existing) return existing.id;
  return (
    await app
      .get(OrganizationsService)
      .create(name, type, actorUserId, 'Volume seed (development only)')
  ).id;
}

async function main(): Promise<void> {
  const env = process.env.NODE_ENV ?? 'development';
  if (!['development', 'test'].includes(env)) {
    throw new Error(`Refusing to seed volume data when NODE_ENV=${env}`);
  }
  const remove = process.argv.includes('--remove');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const db = app.get(DataSource);

    // Always start from a clean slate: cancel earlier volume bookings, put volume vehicles offline.
    await db.query(
      `UPDATE bookings SET status = 'CANCELLED', status_reason = 'volume seed removed', updated_at = now()
        WHERE idempotency_key LIKE 'volume-%' AND status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED')`,
    );
    await db.query(
      `UPDATE vehicle_availability SET status = 'OFFLINE', updated_at = now()
        WHERE vehicle_id IN (SELECT id FROM vehicles WHERE registration_number LIKE 'VOL%')`,
    );
    if (remove) {
      process.stdout.write('Volume seed removed.\n');
      return;
    }

    const [actor] = await db.query<{ id: string }[]>(
      `SELECT id FROM users ORDER BY created_at LIMIT 1`,
    );
    if (!actor) throw new Error('No users yet: run seed:demo-staff first');
    const fleetId = await ensureOrganization(app, FLEET, 'FLEET_PARTNER', actor.id);
    const hospitalId = await ensureOrganization(app, HOSPITAL, 'HOSPITAL', actor.id);
    await db.query(
      `INSERT INTO partner_profiles (organization_id, legal_name, registered_address, operating_city, compliance_status)
       VALUES ($1, 'Volume Test Fleet Pvt Ltd', 'Hyderabad', 'Hyderabad', 'APPROVED')
       ON CONFLICT (organization_id) DO NOTHING`,
      [fleetId],
    );

    // 100 drivers (fictional numbers), one per vehicle.
    const memberships = app.get(MembershipsService);
    for (let i = 1; i <= VOLUME_VEHICLES; i += 1) {
      try {
        await memberships.addMember(fleetId, phone(i), ['DRIVER_EMT'], null, {
          reason: 'Volume seed (development only)',
        });
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
      }
    }

    // Vehicles on shift: 85 available, 15 on a trip; 10% with an out-of-date location.
    await db.query(
      `INSERT INTO vehicles (organization_id, registration_number, service_category_code, compliance_status)
       SELECT $1, 'VOL' || lpad(g::text, 4, '0'), 'BLS', 'APPROVED' FROM generate_series(1, $2) g
       ON CONFLICT (registration_number) DO NOTHING`,
      [fleetId, VOLUME_VEHICLES],
    );
    await db.query(
      `INSERT INTO vehicle_availability
         (vehicle_id, organization_id, driver_membership_id, status, last_location, last_location_at, battery_percent, network_type)
       SELECT v.id, $1, m.id,
              CASE WHEN n <= 15 THEN 'BUSY' ELSE 'ONLINE' END,
              ST_SetSRID(ST_MakePoint(78.30 + random() * 0.35, 17.20 + random() * 0.40), 4326)::geography,
              now() - CASE WHEN n % 10 = 0 THEN interval '10 minutes'
                           ELSE (random() * 60) * interval '1 second' END,
              30 + (random() * 70)::int, '4G'
         FROM (SELECT v.*, row_number() OVER (ORDER BY registration_number) AS n
                 FROM vehicles v WHERE registration_number LIKE 'VOL%') v
         JOIN (SELECT m.id, u.phone_e164 FROM organization_memberships m
                 JOIN users u ON u.id = m.user_id WHERE m.organization_id = $1) m
           ON m.phone_e164 = '+91999100' || lpad(v.n::text, 4, '0')
       ON CONFLICT (vehicle_id) DO UPDATE
         SET status = EXCLUDED.status, last_location = EXCLUDED.last_location,
             last_location_at = EXCLUDED.last_location_at, updated_at = now()`,
      [fleetId],
    );

    // 500 active bookings in realistic proportions (30% hospital).
    // Each run gets its own reference prefix: earlier runs are cancelled, not deleted (history is append-only).
    const runId = randomBytes(2).toString('hex').toUpperCase();
    await db.query(
      `INSERT INTO bookings
         (reference, channel, requested_by_user_id, hospital_organization_id, service_category_code,
          pickup_location, pickup_address, destination_location, destination_address, status,
          search_exhausted_at, idempotency_key, request_hash, created_at, updated_at)
       SELECT 'VL' || $4::text || lpad(g::text, 4, '0'),
              CASE WHEN g % 10 < 3 THEN 'HOSPITAL' ELSE 'PATIENT' END,
              $1,
              CASE WHEN g % 10 < 3 THEN $2::uuid ELSE NULL END,
              'BLS',
              ST_SetSRID(ST_MakePoint(78.30 + random() * 0.35, 17.20 + random() * 0.40), 4326)::geography,
              'Volume pickup ' || g || ', Example Road',
              ST_SetSRID(ST_MakePoint(78.30 + random() * 0.35, 17.20 + random() * 0.40), 4326)::geography,
              'Volume destination, Example Hospital',
              s.status,
              CASE WHEN s.status = 'SEARCHING' AND g % 5 = 0 THEN now() - interval '3 minutes' END,
              'volume-' || $4::text || '-' || g, repeat('0', 64),
              now() - (g * interval '4 seconds') - interval '5 minutes',
              now() - (g * interval '2 seconds')
         FROM generate_series(1, $3) g
         CROSS JOIN LATERAL (SELECT CASE
              WHEN g % 20 < 8 THEN 'SEARCHING' WHEN g % 20 < 10 THEN 'OFFERED'
              WHEN g % 20 < 14 THEN 'ACCEPTED' WHEN g % 20 < 17 THEN 'EN_ROUTE'
              WHEN g % 20 < 18 THEN 'ARRIVED' ELSE 'ON_TRIP' END AS status) s`,
      [actor.id, hospitalId, VOLUME_BOOKINGS, runId],
    );
    await db.query(
      `INSERT INTO booking_patient_details (booking_id, patient_name, contact_phone)
       SELECT id, 'Volume Patient', '+919900011122' FROM bookings WHERE idempotency_key LIKE 'volume-%'
       ON CONFLICT (booking_id) DO NOTHING`,
    );
    // A believable status history for each booking (oldest first).
    await db.query(
      `INSERT INTO booking_status_history (booking_id, from_status, to_status, occurred_at)
       SELECT b.id, h.from_status, h.to_status, b.created_at + h.offset_s * interval '1 second'
         FROM bookings b
         JOIN LATERAL (VALUES
               (NULL, 'CREATED', 0, 0), ('CREATED', 'VALIDATED', 1, 1), ('VALIDATED', 'SEARCHING', 2, 2),
               ('SEARCHING', 'OFFERED', 20, 3), ('OFFERED', 'ACCEPTED', 40, 4),
               ('ACCEPTED', 'EN_ROUTE', 60, 5), ('EN_ROUTE', 'ARRIVED', 600, 6), ('ARRIVED', 'ON_TRIP', 660, 7)
              ) AS h(from_status, to_status, offset_s, ord)
           ON h.ord <= (CASE b.status WHEN 'SEARCHING' THEN 2 WHEN 'OFFERED' THEN 3 WHEN 'ACCEPTED' THEN 4
                                       WHEN 'EN_ROUTE' THEN 5 WHEN 'ARRIVED' THEN 6 ELSE 7 END)
        WHERE b.idempotency_key LIKE 'volume-%'`,
    );
    // The seeded history is background load, not news: skip it for notifications and live events, so a
    // running backend does not send 1,500 status events and notifications for fictional bookings.
    await db.query(
      `UPDATE event_cursors SET last_id = (SELECT COALESCE(max(id), 0) FROM booking_status_history), updated_at = now()
        WHERE name = 'booking_status_history'`,
    );
    process.stdout.write(
      `Volume seed created: ${VOLUME_BOOKINGS} active bookings and ${VOLUME_VEHICLES} vehicles on shift.\n`,
    );
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Seed failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
