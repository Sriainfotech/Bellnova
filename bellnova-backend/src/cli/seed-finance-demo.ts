/**
 * Demo finance data for the Admin / Finance Console (Phase 4). Called by `npm run seed:admin-demo`;
 * development and test only. Re-runnable: each part checks for what it added before.
 *
 * EVERYTHING HERE IS A PLACEHOLDER. The client has not signed off any fare, tax, fee or payout value
 * (docs/requirements/OPEN_QUESTIONS.md), so the numbers below are invented to make the screens
 * usable, and every record that carries one is flagged `is_placeholder` (the console shows a
 * "Placeholder values" banner for them). They are logged in docs/decisions-log.md (P4-D13).
 * The cancellation fee rule is NOT seeded: it stays unset, so the console shows why a cancelled
 * booking cannot be charged.
 *
 * Money is created by the same services the console uses (tariffs, invoices, capture, refunds,
 * ledger adjustments), so the ledger balances and the audit log has real history. Only the bookings
 * themselves are written directly (like seed-volume.ts), with `finance-demo-` idempotency keys.
 */
import type { INestApplicationContext } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { DomainEvents } from '../common/events/domain-events';
import { BillingService } from '../modules/billing/billing.service';
import { HospitalInvoicesService } from '../modules/billing/hospital-invoices.service';
import { LedgerService } from '../modules/billing/ledger.service';
import { PaymentsService } from '../modules/billing/payments.service';
import { TariffsService, type TariffInput } from '../modules/billing/tariffs.service';
import { addDays, todayIn } from '../modules/fleet/compliance-rules';

const MEERA = '+919999910004'; // Finance A
const DEV = '+919999910005'; // Finance B
const FLEET = 'ABC Ambulance Services';
const HOSPITAL = 'City General Hospital';

const PICKUP = { lng: 78.4867, lat: 17.385 };
const DESTINATION = { lng: 78.3489, lat: 17.44 };

/** Invented numbers: see the header. One rate card ("version") over three categories. */
const RATE_CARD: TariffInput[] = [
  {
    name: 'Demo BLS',
    versionLabel: 'DEMO-V1',
    serviceCategory: 'BLS',
    baseFarePaise: 50_000,
    includedKm: 5,
    perKmPaise: 2_000,
    waitingFreeMinutes: 10,
    waitingPerMinutePaise: 300,
    categoryMultiplier: 1,
    crewEquipmentChargePaise: 0,
    nightSurchargePercent: 0,
    taxPercent: 5,
    roadFactor: 1.3,
  },
  {
    name: 'Demo ALS',
    versionLabel: 'DEMO-V1',
    serviceCategory: 'ALS',
    baseFarePaise: 90_000,
    includedKm: 5,
    perKmPaise: 3_000,
    waitingFreeMinutes: 10,
    waitingPerMinutePaise: 500,
    categoryMultiplier: 1,
    crewEquipmentChargePaise: 20_000,
    nightSurchargePercent: 0,
    taxPercent: 5,
    roadFactor: 1.3,
  },
  {
    name: 'Demo patient transport',
    versionLabel: 'DEMO-V1',
    serviceCategory: 'PATIENT_TRANSPORT',
    baseFarePaise: 30_000,
    includedKm: 5,
    perKmPaise: 1_200,
    waitingFreeMinutes: 10,
    waitingPerMinutePaise: 200,
    categoryMultiplier: 1,
    crewEquipmentChargePaise: 0,
    nightSurchargePercent: 0,
    taxPercent: 5,
    roadFactor: 1.3,
  },
];

export async function seedFinanceDemo(app: INestApplicationContext): Promise<void> {
  const db = app.get(DataSource);
  const tariffs = app.get(TariffsService);
  const billing = app.get(BillingService);
  const payments = app.get(PaymentsService);
  const ledger = app.get(LedgerService);
  const hospitalInvoices = app.get(HospitalInvoicesService);
  const events = app.get(DomainEvents);
  const log = (line: string) => process.stdout.write(`${line}\n`);
  const timeZone = process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata';
  const today = todayIn(timeZone);

  const userId = async (phone: string): Promise<string> => {
    const [row] = await db.query<{ id: string }[]>('SELECT id FROM users WHERE phone_e164 = $1', [
      phone,
    ]);
    if (!row) throw new Error('Seed the demo staff first (finance staff are missing)');
    return row.id;
  };
  const orgId = async (name: string, type: string): Promise<string | null> =>
    (
      await db.query<{ id: string }[]>(
        'SELECT id FROM organizations WHERE name = $1 AND type = $2',
        [name, type],
      )
    )[0]?.id ?? null;

  const meera = await userId(MEERA);
  const dev = await userId(DEV);
  const fleet = await orgId(FLEET, 'FLEET_PARTNER');
  const hospital = await orgId(HOSPITAL, 'HOSPITAL');
  if (!fleet || !hospital) {
    log('finance demo skipped: the demo fleet or hospital is missing (run the other demo seeds)');
    return;
  }
  // A vehicle of the demo fleet carries the GPS trail, so the final bill uses a real distance.
  const [vehicle] = await db.query<{ id: string }[]>(
    'SELECT id FROM vehicles WHERE organization_id = $1 ORDER BY created_at LIMIT 1',
    [fleet],
  );
  const [{ id: requester }] = await db.query<{ id: string }[]>(
    `SELECT id FROM users WHERE phone_e164 = '+919999910001'`,
  );

  // --- Rate card: published by a second person (maker-checker), flagged as placeholder --------------
  for (const input of RATE_CARD) {
    const [active] = await db.query<{ id: string }[]>(
      `SELECT id FROM tariff_plans WHERE service_category_code = $1 AND status = 'ACTIVE'
          AND channel IS NULL AND hospital_organization_id IS NULL`,
      [input.serviceCategory],
    );
    const [mine] = await db.query<{ id: string }[]>(
      `SELECT id FROM tariff_plans WHERE version_label = 'DEMO-V1' AND service_category_code = $1`,
      [input.serviceCategory],
    );
    if (active || mine) continue; // never replace a rate card a person published
    const plan = await tariffs.createDraft(input, meera);
    await tariffs.submit(plan.id, meera, 'Demo seed: placeholder rate card');
    await tariffs.signOff(
      plan.id,
      { reference: 'DEMO-PLACEHOLDER-SIGNOFF', effectiveFrom: today },
      meera,
    );
    await tariffs.activate(plan.id, dev);
    await db.query('UPDATE tariff_plans SET is_placeholder = true WHERE id = $1', [plan.id]);
    log(`published placeholder tariff ${input.name}`);
  }
  // A draft waiting for review (F-02), by Finance A.
  const [draft] = await db.query<{ id: string }[]>(
    `SELECT id FROM tariff_plans WHERE version_label = 'DEMO-V2'`,
  );
  if (!draft) {
    const plan = await tariffs.createDraft(
      {
        ...RATE_CARD[0],
        name: 'Demo BLS (next version)',
        versionLabel: 'DEMO-V2',
        baseFarePaise: 55_000,
      },
      meera,
    );
    await db.query('UPDATE tariff_plans SET is_placeholder = true WHERE id = $1', [plan.id]);
    log('created draft tariff DEMO-V2');
  }

  // --- Demo bookings, written directly; the billing handlers then react as they do for real trips ------
  const [existing] = await db.query<{ n: string }[]>(
    `SELECT count(*)::text AS n FROM bookings WHERE idempotency_key LIKE 'finance-demo-%'`,
  );
  if (Number(existing.n) > 0) {
    log('finance demo bookings already exist; nothing more to add');
    return;
  }

  type Kind = 'COMPLETED' | 'CANCELLED';
  let counter = 0;
  const makeBooking = async (opts: {
    kind: Kind;
    channel: 'PATIENT' | 'HOSPITAL';
    category: string;
    minutesAgo: number;
  }): Promise<string> => {
    counter += 1;
    const n = counter;
    const [{ id }] = await db.query<{ id: string }[]>(
      `INSERT INTO bookings
         (reference, channel, requested_by_user_id, hospital_organization_id, service_category_code,
          pickup_location, pickup_address, destination_location, destination_address, status,
          assigned_organization_id, idempotency_key, request_hash, created_at, updated_at)
       VALUES ('FDM' || lpad($1::text, 5, '0'), $2, $3, $4, $5,
               ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography, 'Demo pickup, Example Road',
               ST_SetSRID(ST_MakePoint($8, $9), 4326)::geography, 'Demo destination, Example Hospital',
               $10, $11, $12, repeat('0', 64),
               now() - ($13::int * interval '1 minute'), now() - ($13::int * interval '1 minute'))
       RETURNING id`,
      [
        n,
        opts.channel,
        requester,
        opts.channel === 'HOSPITAL' ? hospital : null,
        opts.category,
        PICKUP.lng,
        PICKUP.lat,
        DESTINATION.lng,
        DESTINATION.lat,
        opts.kind,
        opts.kind === 'COMPLETED' ? fleet : null,
        `finance-demo-${n}`,
        opts.minutesAgo,
      ],
    );
    await db.query(
      `INSERT INTO booking_patient_details (booking_id, patient_name, contact_phone)
       VALUES ($1, 'Demo Patient', '+919999940001')`,
      [id],
    );
    const steps =
      opts.kind === 'COMPLETED'
        ? ([
            [null, 'CREATED', 0],
            ['CREATED', 'ACCEPTED', 2],
            ['ACCEPTED', 'ON_TRIP', 20],
            ['ON_TRIP', 'AT_DESTINATION', 45],
            ['AT_DESTINATION', 'COMPLETED', 48],
          ] as const)
        : ([
            [null, 'CREATED', 0],
            ['CREATED', 'CANCELLED', 3],
          ] as const);
    for (const [from, to, offset] of steps) {
      await db.query(
        `INSERT INTO booking_status_history (booking_id, from_status, to_status, occurred_at)
         VALUES ($1, $2, $3, now() - ($4::int * interval '1 minute') + ($5::int * interval '1 minute'))`,
        [id, from, to, opts.minutesAgo, offset],
      );
    }
    if (opts.kind === 'COMPLETED' && vehicle) {
      await db.query('UPDATE bookings SET assigned_vehicle_id = $2 WHERE id = $1', [
        id,
        vehicle.id,
      ]);
      // Three points along the way, between pickup and destination, during the trip.
      for (const [i, offset] of [21, 32, 44].entries()) {
        const t = (i + 1) / 4;
        await db.query(
          `INSERT INTO trip_locations (booking_id, vehicle_id, location, accuracy_m, recorded_at)
           VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, 5,
                   now() - ($5::int * interval '1 minute') + ($6::int * interval '1 minute'))`,
          [
            id,
            vehicle.id,
            PICKUP.lng + (DESTINATION.lng - PICKUP.lng) * t,
            PICKUP.lat + (DESTINATION.lat - PICKUP.lat) * t,
            opts.minutesAgo,
            offset,
          ],
        );
      }
    }
    await events.publish({ type: 'booking.created', bookingId: id });
    await events.publish(
      opts.kind === 'COMPLETED'
        ? { type: 'booking.completed', bookingId: id }
        : { type: 'booking.closed_without_trip', bookingId: id },
    );
    return id;
  };
  const totalOf = async (bookingId: string): Promise<number> => {
    const bill = await billing.bill(bookingId);
    const quote = bill.current ?? bill.estimate;
    if (!quote) throw new Error('No quote for the demo booking');
    return quote.totalPaise;
  };
  const bookingReference = async (bookingId: string): Promise<string> =>
    (
      await db.query<{ reference: string }[]>('SELECT reference FROM bookings WHERE id = $1', [
        bookingId,
      ])
    )[0].reference;
  const authorise = async (bookingId: string, status: 'AUTHORISED' | 'FAILED') => {
    await db.query(
      `INSERT INTO payments (booking_id, method, provider, provider_reference, amount_paise, status, failure_reason)
       VALUES ($1, 'GATEWAY', 'test', $2, $3, $4, $5)`,
      [
        bookingId,
        `pay_demo_${(await bookingReference(bookingId)).toLowerCase()}`,
        await totalOf(bookingId),
        status,
        status === 'FAILED' ? 'Declined by the bank (demo)' : null,
      ],
    );
  };

  // Before the partner has an agreement, a completed trip waits for its invoice: capturing issues it.
  const awaitingCapture: string[] = [];
  for (const minutesAgo of [180, 150]) {
    const id = await makeBooking({
      kind: 'COMPLETED',
      channel: 'PATIENT',
      category: 'BLS',
      minutesAgo,
    });
    await authorise(id, 'AUTHORISED');
    awaitingCapture.push(id);
  }

  // The agreement the partner would sign: invented values, flagged.
  const [agreement] = await db.query<{ id: string }[]>(
    'SELECT id FROM partner_agreements WHERE organization_id = $1 LIMIT 1',
    [fleet],
  );
  if (!agreement) {
    await tariffs.createAgreement(
      fleet,
      {
        platformFeePercent: 10,
        platformFeeFixedPaise: 0,
        settlementCycle: 'WEEKLY',
        settlementDelayDays: 0,
        effectiveFrom: addDays(today, -1),
      },
      meera,
    );
    await db.query(
      'UPDATE partner_agreements SET is_placeholder = true WHERE organization_id = $1',
      [fleet],
    );
    log('created placeholder partner agreement');
  }

  // Failed payment, invoice issued on completion (the agreement exists now).
  const failed = await makeBooking({
    kind: 'COMPLETED',
    channel: 'PATIENT',
    category: 'ALS',
    minutesAgo: 120,
  });
  await authorise(failed, 'FAILED');

  // Captured gateway payment, then a part refund with its credit note, and a ledger adjustment waiting.
  const captured = await makeBooking({
    kind: 'COMPLETED',
    channel: 'PATIENT',
    category: 'BLS',
    minutesAgo: 100,
  });
  await authorise(captured, 'AUTHORISED');
  await payments.capture(captured, meera, `seed-${randomUUID()}`, 'Demo seed capture');
  const [paid] = await db.query<{ id: string }[]>(
    `SELECT id FROM payments WHERE booking_id = $1 AND status = 'SUCCEEDED'`,
    [captured],
  );
  await payments.refund(paid.id, 5_000, 'Demo: part refund', meera, `seed-${randomUUID()}`);
  await ledger.create(
    {
      bookingId: captured,
      reason: 'Demo: a correction waiting for a second person',
      lines: [
        { account: 'CUSTOMER_RECEIVABLE', amountPaise: 1_000 },
        { account: 'PLATFORM_REVENUE', amountPaise: 1_000 },
      ],
    },
    meera,
  );

  // Hospital trips on credit, with an invoice draft for the month so far.
  for (const minutesAgo of [90, 70]) {
    await makeBooking({
      kind: 'COMPLETED',
      channel: 'HOSPITAL',
      category: 'BLS',
      minutesAgo,
    });
  }
  try {
    await hospitalInvoices.createDraft(
      { hospitalOrganizationId: hospital, periodStart: today, periodEnd: today },
      meera,
    );
  } catch (error) {
    log(`hospital invoice draft not created: ${error instanceof Error ? error.message : 'error'}`);
  }

  // A cancelled booking nobody has charged: no rule is signed off, so the console says why it cannot be.
  await makeBooking({ kind: 'CANCELLED', channel: 'PATIENT', category: 'BLS', minutesAgo: 60 });

  // A second captured gateway payment, so the gateway-file demo (F-08) has one to match and one to disagree
  // about. It comes last so the booking numbers above do not move.
  const capturedAgain = await makeBooking({
    kind: 'COMPLETED',
    channel: 'PATIENT',
    category: 'BLS',
    minutesAgo: 55,
  });
  await authorise(capturedAgain, 'AUTHORISED');
  await payments.capture(capturedAgain, meera, `seed-${randomUUID()}`, 'Demo seed capture');

  // The booking history above is background, not news: skip it for notifications and live events.
  await db.query(
    `UPDATE event_cursors SET last_id = (SELECT COALESCE(max(id), 0) FROM booking_status_history), updated_at = now()
      WHERE name = 'booking_status_history'`,
  );
  log(
    `seeded finance demo: ${counter} bookings (${awaitingCapture.length} awaiting capture, 1 failed, 2 captured (one with a refund), 2 on credit, 1 cancelled)`,
  );
}
