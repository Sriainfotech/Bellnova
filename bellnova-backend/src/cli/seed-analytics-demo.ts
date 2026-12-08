/**
 * Demo history for the Analytics screens (Phase 6). Called by `npm run seed:admin-demo`; development and test only.
 * Re-runnable: when demo bookings already exist it adds nothing.
 *
 * EVERYTHING HERE IS FICTITIOUS. About five weeks of bookings, offers, ratings, complaints and incidents are written for
 * the demo fleet partner and hospital, so every analytics screen has a trend to show. The money is illustrative only:
 * the client has signed off no fare, tax, commission or fee (docs/requirements/OPEN_QUESTIONS.md), so the amounts below
 * are invented, carry no tax, and split revenue and partner payable 10 / 90 as a PLACEHOLDER. Every money row is marked
 * (provider `analytics-demo`, invoice numbers starting `AD/`, booking idempotency keys starting `analytics-demo-`).
 * Logged in docs/decisions-log.md (P6-D13). The numbers repeat from run to run (a seeded generator, no clock noise in the
 * shape of the data).
 *
 * The past days are then rolled up, so the screens show both stored and live days.
 */
import type { INestApplicationContext } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { addDays, istDay } from '../modules/analytics/analytics-rules';
import { RollupService } from '../modules/analytics/rollup.service';

const DEMO_DAYS = 35;
/** Invented, per category, in paise. See the header: not a tariff. */
const DEMO_FARE_PAISE: Record<string, number> = {
  BLS: 150_000,
  ALS: 250_000,
  PATIENT_TRANSPORT: 90_000,
};
/** PLACEHOLDER platform share of a demo fare, in percent. */
const DEMO_PLATFORM_SHARE_PERCENT = 10;

/** A small seeded generator, so the demo history is the same every time. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function seedAnalyticsDemo(app: INestApplicationContext): Promise<void> {
  const db = app.get(DataSource);
  const say = (text: string) => process.stdout.write(`${text}\n`);

  const [existing] = await db.query<{ n: string }[]>(
    `SELECT count(*)::text AS n FROM bookings WHERE idempotency_key LIKE 'analytics-demo-%'`,
  );
  if (Number(existing.n) > 0) {
    say(`exists  analytics demo history (${existing.n} bookings)`);
    return;
  }

  const first = async <T>(sql: string, params: unknown[] = []): Promise<T | null> =>
    (await db.query<T[]>(sql, params))[0] ?? null;
  const partner = await first<{ id: string }>(
    `SELECT id FROM organizations WHERE type = 'FLEET_PARTNER' AND status = 'ACTIVE'
      ORDER BY (name = 'ABC Ambulance Services') DESC, created_at LIMIT 1`,
  );
  const hospital = await first<{ id: string }>(
    `SELECT id FROM organizations WHERE type = 'HOSPITAL' AND status = 'ACTIVE'
      ORDER BY (name = 'City General Hospital') DESC, created_at LIMIT 1`,
  );
  const requester = await first<{ id: string }>(
    `SELECT id FROM users WHERE phone_e164 = '+919999910001'`,
  );
  if (!partner || !hospital || !requester) {
    say(
      'skipped analytics demo history: the demo fleet partner, hospital or staff does not exist yet',
    );
    return;
  }
  const member = await first<{ id: string }>(
    `SELECT id FROM organization_memberships WHERE organization_id = $1 AND status = 'ACTIVE' ORDER BY created_at LIMIT 1`,
    [partner.id],
  );
  if (!member) {
    say('skipped analytics demo history: the demo fleet partner has no active member');
    return;
  }
  let vehicle = await first<{ id: string }>(
    `SELECT id FROM vehicles WHERE organization_id = $1 ORDER BY created_at LIMIT 1`,
    [partner.id],
  );
  if (!vehicle) {
    vehicle = await first<{ id: string }>(
      `INSERT INTO vehicles (organization_id, registration_number, service_category_code, compliance_status)
       VALUES ($1, 'DEMO0001', 'BLS', 'APPROVED') RETURNING id`,
      [partner.id],
    );
  }
  const reasons = (
    await db.query<{ code: string }[]>(
      `SELECT code FROM cancellation_reasons WHERE is_active ORDER BY sort_order`,
    )
  ).map((r) => r.code);
  const incidentCategories = (
    await db.query<{ code: string }[]>(
      `SELECT code FROM incident_categories WHERE is_active ORDER BY sort_order`,
    )
  ).map((r) => r.code);
  if (!vehicle || reasons.length === 0 || incidentCategories.length === 0) {
    say('skipped analytics demo history: reference data (reasons, incident categories) is missing');
    return;
  }

  const rand = generator(20_261_206);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)];
  const between = (low: number, high: number) => Math.round(low + rand() * (high - low));
  const today = istDay(new Date());
  const at = (day: string, seconds: number): Date =>
    new Date(Date.parse(`${day}T00:00:00+05:30`) + seconds * 1000);
  let counter = 0;
  let bookings = 0;

  // One transaction: a failure leaves nothing behind, so the seed can simply be run again.
  await db.transaction(async (manager) => {
    for (let back = DEMO_DAYS; back >= 1; back--) {
      const day = addDays(today, -back);
      // More trips on weekdays, a gentle rise over the weeks.
      const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
      const trips =
        between(6, 10) +
        (weekday === 0 || weekday === 6 ? -2 : 1) +
        Math.floor((DEMO_DAYS - back) / 12);
      for (let i = 0; i < trips; i++) {
        counter += 1;
        const channel = rand() < 0.35 ? 'HOSPITAL' : 'PATIENT';
        const category = rand() < 0.6 ? 'BLS' : rand() < 0.65 ? 'ALS' : 'PATIENT_TRANSPORT';
        const created = at(day, between(6 * 3600, 22 * 3600));
        const cancelled = rand() < 0.1;
        const [{ id }] = await manager.query<{ id: string }[]>(
          `INSERT INTO bookings (reference, channel, requested_by_user_id, hospital_organization_id, service_category_code,
           pickup_location, pickup_address, destination_location, destination_address, status,
           cancellation_reason_code, assigned_organization_id, assigned_vehicle_id,
           idempotency_key, request_hash, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, ST_GeogFromText('POINT(78.4867 17.385)'), 'Demo pickup',
           ST_GeogFromText('POINT(78.3489 17.44)'), 'Demo destination', $6, $7, $8, $9,
           $10, repeat('d', 64), $11, $11)
         RETURNING id`,
          [
            `AD${String(counter).padStart(5, '0')}`,
            channel,
            requester.id,
            channel === 'HOSPITAL' ? hospital.id : null,
            category,
            cancelled ? 'CANCELLED' : 'COMPLETED',
            cancelled ? pick(reasons) : null,
            cancelled ? null : partner.id,
            cancelled ? null : vehicle.id,
            `analytics-demo-${randomUUID()}`,
            created,
          ],
        );
        bookings += 1;
        const history = (to: string, when: Date, metadata: object = {}) =>
          manager.query(
            `INSERT INTO booking_status_history (booking_id, to_status, occurred_at, metadata) VALUES ($1, $2, $3, $4::jsonb)`,
            [id, to, when, JSON.stringify(metadata)],
          );
        const offer = (status: string, when: Date) =>
          manager.query(
            `INSERT INTO dispatch_offers (booking_id, vehicle_id, driver_membership_id, organization_id, status, offered_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '30 seconds')`,
            [id, vehicle.id, member.id, partner.id, status, when],
          );

        if (cancelled) {
          await history('CANCELLED', new Date(created.getTime() + between(120, 900) * 1000));
          continue;
        }
        // The first offer is answered 70 / 20 / 10 percent; otherwise a second offer is accepted.
        const answer = rand();
        const firstStatus = answer < 0.7 ? 'ACCEPTED' : answer < 0.9 ? 'EXPIRED' : 'DECLINED';
        const offered = new Date(created.getTime() + between(5, 25) * 1000);
        await offer(firstStatus, offered);
        let acceptedAt = new Date(offered.getTime() + between(20, 90) * 1000);
        if (firstStatus !== 'ACCEPTED') {
          const second = new Date(offered.getTime() + between(40, 90) * 1000);
          await offer('ACCEPTED', second);
          acceptedAt = new Date(second.getTime() + between(20, 80) * 1000);
        }
        await history('ACCEPTED', acceptedAt);
        if (rand() < 0.08) {
          await history('SEARCHING', new Date(acceptedAt.getTime() + 60_000), {
            reassignedFromVehicleId: vehicle.id,
          });
        }
        const arrivedAt = new Date(acceptedAt.getTime() + between(420, 1200) * 1000);
        await history('ARRIVED', arrivedAt);
        const completedAt = new Date(arrivedAt.getTime() + between(1800, 4200) * 1000);
        await history('COMPLETED', completedAt);

        // Money (illustrative, see the header).
        const fare = DEMO_FARE_PAISE[category];
        const platform = Math.round((fare * DEMO_PLATFORM_SHARE_PERCENT) / 100);
        const [{ id: quoteId }] = await manager.query<{ id: string }[]>(
          `INSERT INTO fare_quotes (booking_id, version, kind, inputs, lines, taxable_paise, tax_paise,
           pass_through_paise, rounding_paise, total_paise)
         VALUES ($1, 1, 'FINAL', '{"demo":true}'::jsonb, '[]'::jsonb, $2, 0, 0, 0, $2) RETURNING id`,
          [id, fare],
        );
        await manager.query(
          `INSERT INTO invoices (number, booking_id, quote_id, payer_type, partner_organization_id,
           taxable_paise, tax_paise, pass_through_paise, total_paise, issued_at)
         VALUES ($1, $2, $3, $4, $5, $6, 0, 0, $6, $7)`,
          [
            `AD/${String(counter).padStart(6, '0')}`,
            id,
            quoteId,
            channel === 'HOSPITAL' ? 'HOSPITAL' : 'PATIENT',
            partner.id,
            fare,
            completedAt,
          ],
        );
        if (rand() < 0.08) {
          await manager.query(
            `INSERT INTO payments (booking_id, method, provider, provider_reference, amount_paise, status, created_at)
           VALUES ($1, 'GATEWAY', 'analytics-demo', $2, $3, 'FAILED', $4)`,
            [id, `ad-${randomUUID()}`, fare, new Date(completedAt.getTime() + 60_000)],
          );
        }
        // A cash payment is collected by the crew (ck_payments_collected_by); a gateway payment has no collector.
        const method = rand() < 0.7 ? 'GATEWAY' : 'CASH';
        await manager.query(
          `INSERT INTO payments (booking_id, method, provider, provider_reference, amount_paise, status, collected_by, created_at)
         VALUES ($1, $2, 'analytics-demo', $3, $4, 'SUCCEEDED', $5, $6)`,
          [
            id,
            method,
            `ad-${randomUUID()}`,
            fare,
            method === 'CASH' ? 'CREW' : null,
            new Date(completedAt.getTime() + 120_000),
          ],
        );
        await manager.query(
          `INSERT INTO ledger_entries (booking_id, organization_id, account, amount_paise, entry_type, occurred_at)
         VALUES ($1, NULL, 'CUSTOMER_RECEIVABLE', $2, 'INVOICE', $3),
                ($1, NULL, 'PLATFORM_REVENUE', $4, 'INVOICE', $3),
                ($1, $5, 'PARTNER_PAYABLE', $6, 'INVOICE', $3)`,
          [id, fare, completedAt, platform, partner.id, fare - platform],
        );

        // Quality: most trips are rated, a few draw a complaint, fewer an incident.
        if (rand() < 0.7) {
          await manager.query(
            `INSERT INTO trip_feedback (booking_id, submitted_by_user_id, rating, created_at) VALUES ($1, $2, $3, $4)`,
            [
              id,
              requester.id,
              rand() < 0.6 ? 5 : between(3, 4),
              new Date(completedAt.getTime() + 600_000),
            ],
          );
        }
        if (rand() < 0.04) {
          const filed = new Date(completedAt.getTime() + 1800_000);
          await manager.query(
            `INSERT INTO complaints (reference, booking_id, submitted_by_user_id, category, description, status, resolved_at, created_at)
           VALUES ($1, $2, $3, 'SERVICE_DELAY', 'Demo complaint (fictitious)', 'RESOLVED', $4, $5)`,
            [
              `ADC${String(counter).padStart(5, '0')}`,
              id,
              requester.id,
              new Date(filed.getTime() + between(3600, 20_000) * 1000),
              filed,
            ],
          );
        }
        if (rand() < 0.03) {
          const reported = new Date(arrivedAt.getTime() + 900_000);
          const escalated = rand() < 0.4;
          await manager.query(
            `INSERT INTO incidents (reference, source, reported_by_user_id, organization_id, booking_id, category_code, severity,
             status, escalation_level, last_escalated_at, resolved_at, created_at)
           VALUES ($1, 'COMMAND', $2, $3, $4, $5, 'MEDIUM', 'RESOLVED', $6, $7, $8, $9)`,
            [
              `ADI${String(counter).padStart(5, '0')}`,
              requester.id,
              partner.id,
              id,
              pick(incidentCategories),
              escalated ? 2 : 1,
              escalated ? new Date(reported.getTime() + 600_000) : null,
              new Date(reported.getTime() + between(1200, 5400) * 1000),
              reported,
            ],
          );
        }
      }
    }
  });
  say(`created analytics demo history: ${bookings} bookings over ${DEMO_DAYS} days (fictitious)`);

  const rolled = await app
    .get(RollupService)
    .rollupDays(addDays(today, -DEMO_DAYS), addDays(today, -1));
  say(`rolled up ${rolled.days.length} demo days (${rolled.rows} metric rows)`);
}
