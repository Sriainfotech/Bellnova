import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { addDays, istDay } from '../src/modules/analytics/analytics-rules';
import { computeMetrics } from '../src/modules/analytics/metrics';
import { toCsv } from '../src/modules/billing/csv';
import type { createContractValidator } from './support/openapi-contract';

/**
 * Analytics, Phase 6 (N-01 to N-08): who may open which view, finance figures left out for people who may not read
 * finance, the IST day boundary, the daily rollup (idempotent, one instance at a time, same numbers live and stored),
 * saved views, the audited CSV export and the zone note.
 *
 * Fixtures are inserted straight into the tables (illustrative values) on an old IST day, so the rollup of that day has a
 * known answer even though other suites share the database. Assertions about totals use that day's stored rows or this
 * suite's own partner and hospital; today's figures belong to everybody.
 */
const devCode = () => process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9195${randomInt(10_000_000, 99_999_999)}`;

interface Tokens {
  accessToken: string;
}
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A found item, or a failed test that says so. */
function found<T>(item: T | undefined): T {
  if (item === undefined) throw new Error('expected the item to be in the response');
  return item;
}

describe('Analytics: Phase 6 (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let contract: ReturnType<typeof createContractValidator>;
  const http = () => request(app.getHttpServer());

  const login = async (phone: string): Promise<Tokens> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    return (
      await http().post('/api/v1/auth/otp/verify').send({ phone, code: devCode() }).expect(200)
    ).body as Tokens;
  };
  const auth = (t: Tokens) => ({ Authorization: `Bearer ${t.accessToken}` });
  const get = (path: string, t?: Tokens) => {
    const r = http().get(`/api/v1/analytics/${path}`);
    return t ? r.set(auth(t)) : r;
  };

  let superAdmin: Tokens;
  let quality: Tokens;
  let financeStaff: Tokens;
  let dispatcher: Tokens;
  let patient: Tokens;
  let superAdminUserId: string;

  /** An old day, so nothing else in the shared database lands on it. */
  const D = addDays(istDay(new Date()), -40);
  const D1 = addDays(D, 1);
  /** An instant on an IST day, e.g. at('2026-10-01', '23:59'). */
  const at = (day: string, hhmm: string, seconds = 0): string =>
    new Date(`${day}T${hhmm}:${String(seconds).padStart(2, '0')}+05:30`).toISOString();

  let partnerId: string;
  let hospitalId: string;
  const partnerName = `E2E Analytics Fleet ${randomUUID().slice(0, 8)}`;
  const hospitalName = `E2E Analytics Hospital ${randomUUID().slice(0, 8)}`;
  let zoneId: string;
  let rollup: import('../src/modules/analytics/rollup.service').RollupService;

  const booking = async (
    reference: string,
    created: string,
    status: string,
    over: {
      channel?: string;
      category?: string;
      hospital?: string;
      org?: string;
      vehicle?: string;
      reason?: string;
    } = {},
  ): Promise<string> => {
    const [{ id }] = await db.query<{ id: string }[]>(
      `INSERT INTO bookings (reference, channel, requested_by_user_id, hospital_organization_id, service_category_code,
         pickup_location, pickup_address, destination_location, destination_address, status,
         cancellation_reason_code, assigned_organization_id, assigned_vehicle_id,
         idempotency_key, request_hash, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, ST_GeogFromText('POINT(78.4867 17.385)'), 'E2E pickup',
         ST_GeogFromText('POINT(78.3489 17.44)'), 'E2E destination', $6, $7, $8, $9, $10, repeat('a', 64), $11, $11)
       RETURNING id`,
      [
        reference,
        over.channel ?? 'PATIENT',
        superAdminUserId,
        over.hospital ?? null,
        over.category ?? 'BLS',
        status,
        over.reason ?? null,
        over.org ?? null,
        over.vehicle ?? null,
        `e2e-${randomUUID()}`,
        created,
      ],
    );
    return id;
  };
  const history = (bookingId: string, to: string, when: string, metadata: object = {}) =>
    db.query(
      `INSERT INTO booking_status_history (booking_id, to_status, occurred_at, metadata) VALUES ($1, $2, $3, $4::jsonb)`,
      [bookingId, to, when, JSON.stringify(metadata)],
    );

  /** Stored analytics rows of one day, for one metric. */
  const stored = (day: string, metric: string, dimensionKey = '', dimensionValue = '') =>
    db
      .query<{ v: string }[]>(
        `SELECT value_numeric AS v FROM analytics_daily_metrics
          WHERE day = $1 AND metric_key = $2 AND dimension_key = $3 AND dimension_value = $4`,
        [day, metric, dimensionKey, dimensionValue],
      )
      .then((rows) => (rows.length === 0 ? null : Number(rows[0].v)));
  const snapshot = () =>
    db.query<
      {
        day: string;
        metric_key: string;
        dimension_key: string;
        dimension_value: string;
        v: string;
      }[]
    >(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, metric_key, dimension_key, dimension_value, value_numeric::text AS v
         FROM analytics_daily_metrics WHERE day IN ($1::date, $2::date)
        ORDER BY day, metric_key, dimension_key, dimension_value`,
      [D, D1],
    );

  beforeAll(async () => {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const { createTestApp } = require('./create-test-app') as typeof import('./create-test-app');
    const { MembershipsService } =
      require('../src/modules/organizations/memberships.service') as typeof import('../src/modules/organizations/memberships.service');
    const { Organization } =
      require('../src/modules/organizations/organization.entity') as typeof import('../src/modules/organizations/organization.entity');
    const { createContractValidator: makeValidator } =
      require('./support/openapi-contract') as typeof import('./support/openapi-contract');
    const { RollupService } =
      require('../src/modules/analytics/rollup.service') as typeof import('../src/modules/analytics/rollup.service');
    /* eslint-enable @typescript-eslint/no-require-imports */
    app = (await createTestApp()) as INestApplication<App>;
    db = app.get(DataSource);
    contract = makeValidator(app);
    rollup = app.get(RollupService);
    const memberships = app.get(MembershipsService);
    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const phones = {
      sa: newPhone(),
      q: newPhone(),
      f: newPhone(),
      d: newPhone(),
      owner: newPhone(),
    };
    superAdminUserId = (await memberships.addMember(platform.id, phones.sa, ['SUPER_ADMIN'], null))
      .userId;
    await memberships.addMember(platform.id, phones.q, ['COMPLIANCE_QUALITY'], null);
    await memberships.addMember(platform.id, phones.f, ['FINANCE'], null);
    await memberships.addMember(platform.id, phones.d, ['DISPATCHER'], null);
    superAdmin = await login(phones.sa);
    quality = await login(phones.q);
    financeStaff = await login(phones.f);
    dispatcher = await login(phones.d);
    patient = await login(newPhone());

    const create = async (name: string, type: string) =>
      (
        await http()
          .post('/api/v1/organizations')
          .set(auth(superAdmin))
          .send({ name, type, reason: 'E2E: set-up of a test organisation' })
          .expect(201)
      ).body.id as string;
    partnerId = await create(partnerName, 'FLEET_PARTNER');
    hospitalId = await create(hospitalName, 'HOSPITAL');
    const ownerMembership = await memberships.addMember(
      partnerId,
      phones.owner,
      ['FLEET_OWNER'],
      null,
    );
    [{ id: zoneId }] = await db.query<{ id: string }[]>(
      `INSERT INTO service_zones (name) VALUES ($1) RETURNING id`,
      [`E2E Zone ${randomUUID().slice(0, 6)}`],
    );
    const [{ code: reason }] = await db.query<{ code: string }[]>(
      `SELECT code FROM cancellation_reasons WHERE is_active ORDER BY sort_order LIMIT 1`,
    );
    const [{ code: incidentCategory }] = await db.query<{ code: string }[]>(
      `SELECT code FROM incident_categories WHERE is_active ORDER BY sort_order LIMIT 1`,
    );
    const [{ id: vehicle }] = await db.query<{ id: string }[]>(
      `INSERT INTO vehicles (organization_id, registration_number, service_category_code, compliance_status)
       VALUES ($1, $2, 'BLS', 'APPROVED') RETURNING id`,
      [partnerId, `E2E${randomInt(100_000, 999_999)}`],
    );

    // B1: created at 23:59 IST on D (18:29 UTC), accepted two minutes later, completed on the next IST day.
    const b1 = await booking(`E2A${randomInt(1000, 9999)}`, at(D, '23:59'), 'COMPLETED');
    await history(b1, 'ACCEPTED', new Date(Date.parse(at(D, '23:59')) + 120_000).toISOString());
    await history(b1, 'COMPLETED', at(D1, '00:30'));
    // B2: created at 00:01 IST on the next day, cancelled ten minutes later.
    const b2 = await booking(`E2A${randomInt(1000, 9999)}`, at(D1, '00:01'), 'CANCELLED', {
      category: 'ALS',
      reason,
    });
    await history(b2, 'CANCELLED', at(D1, '00:10'));
    // B3: a hospital booking on D served by the partner: accepted after 60 s, arrived 600 s later, completed at 11:00.
    const b3 = await booking(`E2A${randomInt(1000, 9999)}`, at(D, '10:00'), 'COMPLETED', {
      channel: 'HOSPITAL',
      hospital: hospitalId,
      org: partnerId,
      vehicle,
    });
    const acceptedAt = Date.parse(at(D, '10:00')) + 60_000;
    await history(b3, 'ACCEPTED', new Date(acceptedAt).toISOString());
    await history(b3, 'ARRIVED', new Date(acceptedAt + 600_000).toISOString());
    await history(b3, 'COMPLETED', at(D, '11:00'));
    await history(b3, 'SEARCHING', at(D, '10:20'), { reassignedFromVehicleId: vehicle });

    // Offers: B3's first offer was accepted, B1's first offer timed out (both to the partner).
    const offer = (bookingId: string, status: string, offered: string) =>
      db.query(
        `INSERT INTO dispatch_offers (booking_id, vehicle_id, driver_membership_id, organization_id, status, offered_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '30 seconds')`,
        [bookingId, vehicle, ownerMembership.id, partnerId, status, offered],
      );
    await offer(b3, 'ACCEPTED', at(D, '10:00', 30));
    await offer(b1, 'EXPIRED', at(D, '23:59', 30));

    // Money for B3: invoice, one succeeded and one failed gateway payment, a balanced ledger posting.
    const [{ id: quoteId }] = await db.query<{ id: string }[]>(
      `INSERT INTO fare_quotes (booking_id, version, kind, inputs, lines, taxable_paise, tax_paise,
         pass_through_paise, rounding_paise, total_paise)
       VALUES ($1, 1, 'FINAL', '{}'::jsonb, '[]'::jsonb, 100000, 5000, 0, 0, 105000) RETURNING id`,
      [b3],
    );
    await db.query(
      `INSERT INTO invoices (number, booking_id, quote_id, payer_type, partner_organization_id,
         taxable_paise, tax_paise, pass_through_paise, total_paise, issued_at)
       VALUES ($1, $2, $3, 'PATIENT', $4, 100000, 5000, 0, 105000, $5)`,
      [`E2A/${randomInt(100_000, 999_999)}`, b3, quoteId, partnerId, at(D, '11:15')],
    );
    await db.query(
      `INSERT INTO payments (booking_id, method, provider, provider_reference, amount_paise, status, created_at)
       VALUES ($1, 'GATEWAY', 'e2e', $2, 105000, 'SUCCEEDED', $3),
              ($4, 'GATEWAY', 'e2e', $5, 105000, 'FAILED', $6)`,
      [b3, `e2a-${randomUUID()}`, at(D, '11:30'), b1, `e2a-${randomUUID()}`, at(D, '23:59', 40)],
    );
    await db.query(
      `INSERT INTO ledger_entries (booking_id, organization_id, account, amount_paise, entry_type, occurred_at)
       VALUES ($1, NULL, 'CUSTOMER_RECEIVABLE', 105000, 'INVOICE', $2),
              ($1, NULL, 'PLATFORM_REVENUE', 10000, 'INVOICE', $2),
              ($1, $3, 'PARTNER_PAYABLE', 90000, 'INVOICE', $2),
              ($1, NULL, 'TAX_PAYABLE', 5000, 'INVOICE', $2)`,
      [b3, at(D, '11:15'), partnerId],
    );

    // Quality: a rating, one resolved complaint (2 hours), one escalated incident resolved in 30 minutes.
    await db.query(
      `INSERT INTO trip_feedback (booking_id, submitted_by_user_id, rating, created_at) VALUES ($1, $2, 5, $3)`,
      [b3, superAdminUserId, at(D, '12:00')],
    );
    await db.query(
      `INSERT INTO complaints (reference, booking_id, submitted_by_user_id, category, description, status, resolved_at, created_at)
       VALUES ($1, $2, $3, 'SERVICE_DELAY', 'E2E complaint text that must never be shown', 'RESOLVED', $4, $5)`,
      [`E2C${randomInt(1000, 9999)}`, b3, superAdminUserId, at(D, '14:00'), at(D, '12:00')],
    );
    await db.query(
      `INSERT INTO incidents (reference, source, reported_by_user_id, organization_id, booking_id, category_code, severity,
         status, escalation_level, last_escalated_at, resolved_at, created_at)
       VALUES ($1, 'COMMAND', $2, $3, $4, $5, 'MEDIUM', 'RESOLVED', 2, $6, $7, $8)`,
      [
        `E2I${randomInt(1000, 9999)}`,
        superAdminUserId,
        partnerId,
        b3,
        incidentCategory,
        at(D, '13:10'),
        at(D, '13:30'),
        at(D, '13:00'),
      ],
    );
  });

  afterAll(async () => {
    await app.close();
  });

  // --- Access ----------------------------------------------------------------------------------

  describe('who may open which view', () => {
    const views = [
      'overview',
      'operations',
      'supply',
      'partners',
      'channels',
      'finance',
      'quality',
    ] as const;
    const expected: Record<string, readonly string[]> = {
      superAdmin: views,
      quality: ['overview', 'operations', 'supply', 'partners', 'quality'],
      finance: ['overview', 'partners', 'finance'],
      dispatcher: [],
      patient: [],
    };
    const who = () => ({ superAdmin, quality, finance: financeStaff, dispatcher, patient });

    it('answers 401 without a token, on every view and on saved views and export', async () => {
      for (const path of [...views, 'access', 'saved-views', 'export/overview']) {
        await get(path).expect(401);
      }
      await http().post('/api/v1/analytics/saved-views').send({}).expect(401);
    });

    it('opens exactly the views of the role catalogue, and refuses the rest with 403', async () => {
      for (const [name, token] of Object.entries(who())) {
        for (const view of views) {
          const res = await get(view, token);
          expect([name, view, res.status]).toEqual([
            name,
            view,
            expected[name].includes(view) ? 200 : 403,
          ]);
        }
      }
    });

    it('lists what the caller may open (E6.12), the same way', async () => {
      for (const [name, token] of Object.entries(who())) {
        const res = await get('access', token);
        if (expected[name].length === 0) {
          expect(res.status).toBe(403);
          continue;
        }
        expect(res.status).toBe(200);
        contract.assertResponse('get', '/api/v1/analytics/access', 200, res.body);
        const allowed = (res.body.views as Json[]).filter((v) => v.allowed).map((v) => v.view);
        expect(allowed.filter((v) => v !== 'reports')).toEqual(expected[name]);
        expect(res.body.canReadFinance).toBe(name === 'superAdmin' || name === 'finance');
      }
    });

    it('rejects a range or zone it does not know with 400', async () => {
      await get('overview?range=14d', superAdmin).expect(400);
      await get('overview?zone=not-a-uuid', superAdmin).expect(400);
      await get(`overview?zone=${randomUUID()}`, superAdmin).expect(400);
    });
  });

  // --- Finance figures ---------------------------------------------------------------------------

  describe('finance figures', () => {
    it('are absent, not zero, for someone who may not read finance', async () => {
      const res = await get('overview?range=90d', quality).expect(200);
      contract.assertResponse('get', '/api/v1/analytics/overview', 200, res.body);
      expect(res.body.financeIncluded).toBe(false);
      const keys = (res.body.kpis as Json[]).map((k) => k.key);
      expect(keys).not.toContain('money.gross_booking_value_paise');
      expect(JSON.stringify(res.body)).not.toMatch(/paise/i);
    });

    it('appear for finance and super admin', async () => {
      for (const token of [financeStaff, superAdmin]) {
        const res = await get('overview?range=90d', token).expect(200);
        expect(res.body.financeIncluded).toBe(true);
        const gross = found(
          (res.body.kpis as Json[]).find((k) => k.key === 'money.gross_booking_value_paise'),
        );
        expect(gross.unit).toBe('paise');
        expect(gross.value).toBeGreaterThanOrEqual(105000);
      }
    });

    it('leave out the payable column of the partner table without finance read, and show it with', async () => {
      const without = await get('partners?range=90d', quality).expect(200);
      contract.assertResponse('get', '/api/v1/analytics/partners', 200, without.body);
      for (const row of without.body.partners as Json[])
        expect(row).not.toHaveProperty('payableBalancePaise');
      const withFinance = await get('partners?range=90d', financeStaff).expect(200);
      const mine = found(
        (withFinance.body.partners as Json[]).find((p) => p.organizationId === partnerId),
      );
      expect(mine.payableBalancePaise).toBe(90000);
    });
  });

  // --- Rollup ------------------------------------------------------------------------------------

  describe('daily rollup', () => {
    it('counts the 23:59 IST booking on its own day and the 00:01 IST booking on the next', async () => {
      const result = await rollup.rollupDays(D, D1);
      expect(result.days).toEqual([D, D1]);
      expect(await stored(D, 'bookings.created')).toBe(2); // B1 at 23:59 and B3 at 10:00
      expect(await stored(D1, 'bookings.created')).toBe(1); // B2 at 00:01
      expect(await stored(D, 'bookings.completed')).toBe(1); // B3 at 11:00
      expect(await stored(D1, 'bookings.completed')).toBe(1); // B1 at 00:30 the next day
      expect(await stored(D1, 'bookings.cancelled')).toBe(1);
      expect(await stored(D, 'rollup.complete')).toBe(1);
    });

    it('stores the medians, offers, money and quality figures of the fixtures', async () => {
      expect(await stored(D, 'time_to_accept.median_seconds')).toBe(90); // 60 s and 120 s
      expect(await stored(D, 'time_to_accept.samples')).toBe(2);
      expect(await stored(D, 'hospital.arrival_median_seconds', 'hospital', hospitalId)).toBe(600);
      expect(await stored(D, 'offers.first.count')).toBe(2);
      expect(await stored(D, 'offers.first.accepted')).toBe(1);
      expect(await stored(D, 'partner.offers', 'org', partnerId)).toBe(2);
      expect(await stored(D, 'partner.trips', 'org', partnerId)).toBe(1);
      expect(await stored(D, 'partner.rating_sum', 'org', partnerId)).toBe(5);
      expect(await stored(D, 'dispatch.reassignments')).toBe(1);
      expect(await stored(D, 'money.gross_booking_value_paise')).toBe(105000);
      expect(await stored(D, 'money.collections_paise', 'method', 'GATEWAY')).toBe(105000);
      expect(await stored(D, 'payments.failed', 'method', 'GATEWAY')).toBe(1);
      expect(await stored(D, 'payments.attempts', 'method', 'GATEWAY')).toBe(2);
      expect(await stored(D, 'money.platform_revenue_paise')).toBe(10000);
      expect(await stored(D, 'money.partner_payable_paise')).toBe(90000);
      expect(
        await stored(D, 'complaints.turnaround_median_seconds', 'category', 'SERVICE_DELAY'),
      ).toBe(7200);
      expect(await stored(D, 'incidents.escalations')).toBe(1);
    });

    it('is idempotent: running a day again leaves exactly the same rows', async () => {
      const before = await snapshot();
      await rollup.rollupDays(D, D1);
      await rollup.rollupDays(D, D);
      expect(await snapshot()).toEqual(before);
    });

    it('replaces a day rather than adding to it when the source changed (no stale rows)', async () => {
      const extra = await booking(`E2A${randomInt(1000, 9999)}`, at(D, '15:00'), 'FAILED', {
        category: 'ALS',
      });
      await rollup.rollupDays(D, D);
      expect(await stored(D, 'bookings.created')).toBe(3);
      expect(await stored(D, 'bookings.created', 'category', 'ALS')).toBe(1);
      await db.query(`DELETE FROM bookings WHERE id = $1`, [extra]);
      await rollup.rollupDays(D, D);
      expect(await stored(D, 'bookings.created')).toBe(2);
      expect(await stored(D, 'bookings.created', 'category', 'ALS')).toBeNull(); // the old key is gone
    });

    it('gives the same numbers live, rolled up and backfilled', async () => {
      const live = (await computeMetrics(db, D, D1))
        .map((r) => `${r.day}|${r.metricKey}|${r.dimensionKey}|${r.dimensionValue}|${r.value}`)
        .sort();
      const rows = (await snapshot())
        .filter((r) => r.metric_key !== 'rollup.complete')
        .map(
          (r) => `${r.day}|${r.metric_key}|${r.dimension_key}|${r.dimension_value}|${Number(r.v)}`,
        )
        .sort();
      expect(rows).toEqual(live);
      // A backfill is the same call: wipe the two days and roll them up again.
      await db.query(`DELETE FROM analytics_daily_metrics WHERE day IN ($1::date, $2::date)`, [
        D,
        D1,
      ]);
      await rollup.rollupDays(D, D1);
      const again = (await snapshot())
        .filter((r) => r.metric_key !== 'rollup.complete')
        .map(
          (r) => `${r.day}|${r.metric_key}|${r.dimension_key}|${r.dimension_value}|${Number(r.v)}`,
        )
        .sort();
      expect(again).toEqual(live);
    });

    it('refuses today and the future, and days that are not days', async () => {
      const today = istDay(new Date());
      await expect(rollup.rollupDays(today, today)).rejects.toThrow(/complete days/);
      await expect(rollup.rollupDays('2026-02-30', '2026-03-01')).rejects.toThrow(RangeError);
      await expect(rollup.rollupDays(D1, D)).rejects.toThrow(RangeError);
    });

    it('runs on one instance at a time: a second one records SKIPPED and rolls up nothing', async () => {
      const other = db.createQueryRunner(); // stands in for a second application instance
      try {
        await other.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
          'job:analytics.daily-rollup',
        ]);
        const result = await rollup.rollupMissing('MANUAL');
        expect(result).toMatchObject({ skipped: true, days: [], rows: 0 });
        expect(result.run).toMatchObject({ outcome: 'SKIPPED', trigger: 'MANUAL' });
      } finally {
        await other.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [
          'job:analytics.daily-rollup',
        ]);
        await other.release();
      }
    });

    it('the scheduled job rolls up yesterday once and then finds nothing left to do', async () => {
      const yesterday = addDays(istDay(new Date()), -1);
      await db.query(`DELETE FROM analytics_daily_metrics WHERE day = $1::date`, [yesterday]);
      const first = await rollup.rollupMissing('SCHEDULED');
      expect(first.skipped).toBe(false);
      expect(first.days).toContain(yesterday);
      expect(first.run).toMatchObject({ outcome: 'COMPLETED', trigger: 'SCHEDULED' });
      const second = await rollup.rollupMissing('SCHEDULED');
      expect(second.days).toEqual([]);
      expect(await stored(yesterday, 'rollup.complete')).toBe(1);
    });
  });

  // --- Views -------------------------------------------------------------------------------------

  describe('the views', () => {
    it('overview: totals, series with a row for every day, and today is live', async () => {
      const res = await get('overview?range=90d', superAdmin).expect(200);
      contract.assertResponse('get', '/api/v1/analytics/overview', 200, res.body);
      expect(res.body.timeZone).toBe('Asia/Kolkata');
      expect(res.body.series).toHaveLength(90);
      expect(res.body.to).toBe(istDay(new Date()));
      expect(res.body.liveDays).toContain(istDay(new Date()));
      expect(res.body.liveDays).not.toContain(D); // D was rolled up above
      const day = (res.body.series as Json[]).find((s) => s.day === D);
      expect(day).toEqual({ day: D, bookings: 2, completed: 1 });
      const keys = (res.body.kpis as Json[]).map((k) => k.key);
      expect(keys).toEqual([
        'bookings.created',
        'bookings.completion_rate',
        'time_to_accept.median_seconds',
        'money.gross_booking_value_paise',
        'partners.active',
        'vehicles.eligible',
      ]);
      for (const k of res.body.kpis as Json[])
        expect(k.definition).toEqual(expect.stringMatching(/IST|Indian Standard Time|right now/));
    });

    it('a day that has not been rolled up is computed live and says so, with the same figures', async () => {
      const before = await get('overview?range=90d', superAdmin).expect(200);
      await db.query(`DELETE FROM analytics_daily_metrics WHERE day = $1::date`, [D]);
      const live = await get('overview?range=90d', superAdmin).expect(200);
      expect(live.body.liveDays).toContain(D);
      expect((live.body.series as Json[]).find((s) => s.day === D)).toEqual({
        day: D,
        bookings: 2,
        completed: 1,
      });
      expect(live.body.kpis).toEqual(before.body.kpis);
      await rollup.rollupDays(D, D);
    });

    it('operations: acceptance, reassignments, escalations, cancellations, with labelled reasons', async () => {
      const res = await get('operations?range=90d', quality).expect(200);
      contract.assertResponse('get', '/api/v1/analytics/operations', 200, res.body);
      const kpi = (key: string) => found((res.body.kpis as Json[]).find((k) => k.key === key));
      expect(kpi('dispatch.reassignments').value).toBeGreaterThanOrEqual(1);
      expect(kpi('incidents.escalations').value).toBeGreaterThanOrEqual(1);
      expect(kpi('bookings.cancelled').value).toBeGreaterThanOrEqual(1);
      expect(kpi('offers.first_acceptance').unit).toBe('percent');
      const point = (res.body.series as Json[]).find((s) => s.day === D);
      expect(point).toEqual({ day: D, medianSecondsToAccept: 90, samples: 2 });
      expect((res.body.cancellations as Json[]).length).toBeGreaterThan(0);
      expect((res.body.offers as Json[]).map((o) => o.label)).toEqual(
        expect.arrayContaining(['Accepted', 'Timed out']),
      );
    });

    it('supply: live eligibility counts add up, and every fleet partner is listed', async () => {
      const res = await get('supply?range=30d', quality).expect(200);
      contract.assertResponse('get', '/api/v1/analytics/supply', 200, res.body);
      const e = res.body.eligibility as Json;
      expect(e.eligible + e.pendingReview + e.ineligible + e.blocked).toBe(e.total);
      const mine = (res.body.partners as Json[]).find((p) => p.organizationId === partnerId);
      expect(mine).toMatchObject({ name: partnerName, vehicles: 1 });
      expect(JSON.stringify(res.body)).not.toMatch(/amount|paise/i);
    });

    it('partners: trips, acceptance and rating of the fixture partner', async () => {
      const res = await get('partners?range=90d', financeStaff).expect(200);
      const mine = (res.body.partners as Json[]).find((p) => p.organizationId === partnerId);
      expect(mine).toMatchObject({
        name: partnerName,
        trips: 1,
        offers: 2,
        acceptancePercent: 50,
        averageRating: 5,
        ratingCount: 1,
      });
    });

    it('channels: the hospital row has transfers and a median arrival time but no on-time percentage', async () => {
      const res = await get('channels?range=90d', superAdmin).expect(200);
      contract.assertResponse('get', '/api/v1/analytics/channels', 200, res.body);
      const mine = (res.body.hospitals as Json[]).find((h) => h.organizationId === hospitalId);
      expect(mine).toMatchObject({
        transfers: 1,
        medianSecondsToArrive: 600,
        arrivalSamples: 1,
        onTimePercent: null,
      });
      expect(res.body.onTimeNote).toMatch(/no on-time/i);
      expect((res.body.series as Json[]).find((s) => s.day === D)).toEqual({
        day: D,
        patient: 1,
        hospital: 1,
      });
    });

    it('finance: collections, platform fee, payable, methods and failure rate', async () => {
      const res = await get('finance?range=90d', financeStaff).expect(200);
      contract.assertResponse('get', '/api/v1/analytics/finance', 200, res.body);
      const point = (res.body.series as Json[]).find((s) => s.day === D);
      expect(point).toEqual({
        day: D,
        collectionsPaise: 105000,
        platformRevenuePaise: 10000,
        partnerPayablePaise: 90000,
      });
      const gateway = found((res.body.failures as Json[]).find((f) => f.method === 'GATEWAY'));
      expect(gateway.attempts).toBeGreaterThanOrEqual(2);
      expect(gateway.failed).toBeGreaterThanOrEqual(1);
      expect(found((res.body.methods as Json[]).find((m) => m.method === 'GATEWAY')).label).toBe(
        'Online payment',
      );
    });

    it('quality: categories with counts and turnaround, and never the complaint text', async () => {
      const res = await get('quality?range=90d', quality).expect(200);
      contract.assertResponse('get', '/api/v1/analytics/quality', 200, res.body);
      const delay = found((res.body.complaints as Json[]).find((c) => c.code === 'SERVICE_DELAY'));
      expect(delay.count).toBeGreaterThanOrEqual(1);
      expect(delay.medianTurnaroundSeconds).not.toBeNull();
      expect(JSON.stringify(res.body)).not.toContain('must never be shown');
    });

    it('accepts a zone, says it was not applied, and returns the same figures', async () => {
      const plain = await get('overview?range=7d', superAdmin).expect(200);
      const zoned = await get(`overview?range=7d&zone=${zoneId}`, superAdmin).expect(200);
      expect(plain.body.zone).toEqual({ id: null, name: null, applied: false, note: null });
      expect(zoned.body.zone).toMatchObject({ id: zoneId, applied: false });
      expect(zoned.body.zone.note).toMatch(/no boundaries/i);
      expect(zoned.body.series).toEqual(plain.body.series);
    });
  });

  // --- Saved views -------------------------------------------------------------------------------

  describe('saved views', () => {
    const save = (token: Tokens, body: object) =>
      http().post('/api/v1/analytics/saved-views').set(auth(token)).send(body);
    const name = `E2E view ${randomUUID().slice(0, 6)}`;

    it('saves a screen with its range and zone, lists it for the owner, and audits the save', async () => {
      const res = await save(quality, {
        screenId: 'N-02',
        name,
        filters: { range: '7d', zone: zoneId },
      }).expect(201);
      contract.assertResponse('post', '/api/v1/analytics/saved-views', 201, res.body);
      expect(res.body).toMatchObject({
        screenId: 'N-02',
        name,
        shared: false,
        mine: true,
        filters: { range: '7d', zone: zoneId },
      });
      const list = await get('saved-views', quality).expect(200);
      contract.assertResponse('get', '/api/v1/analytics/saved-views', 200, list.body);
      expect((list.body as Json[]).map((v) => v.name)).toContain(name);
      const [audit] = await db.query<{ n: string }[]>(
        `SELECT count(*) AS n FROM audit_logs WHERE action = 'analytics.view_saved' AND entity_id = $1`,
        [res.body.id],
      );
      expect(Number(audit.n)).toBe(1);
    });

    it('keeps a private view private and shows a shared one only to people who may open its screen', async () => {
      const own = await save(quality, {
        screenId: 'N-04',
        name: `${name} shared`,
        filters: { range: '30d' },
        shared: true,
      }).expect(201);
      const onlyQuality = await save(quality, {
        screenId: 'N-07',
        name: `${name} quality`,
        filters: { range: '30d' },
        shared: true,
      }).expect(201);
      const asFinance = ((await get('saved-views', financeStaff).expect(200)).body as Json[]).map(
        (v) => v.id,
      );
      expect(asFinance).toContain(own.body.id); // N-04 is open to finance
      expect(asFinance).not.toContain(onlyQuality.body.id); // N-07 is not
      const asSuper = found(
        ((await get('saved-views', superAdmin).expect(200)).body as Json[]).find(
          (v) => v.id === own.body.id,
        ),
      );
      expect(asSuper.mine).toBe(false);
      const privateOne = await save(quality, {
        screenId: 'N-01',
        name: `${name} private`,
        filters: { range: '7d' },
      }).expect(201);
      const others = ((await get('saved-views', financeStaff).expect(200)).body as Json[]).map(
        (v) => v.id,
      );
      expect(others).not.toContain(privateOne.body.id);
    });

    it('refuses a screen the caller may not open, an unknown screen, a blank name, a bad range and a missing zone', async () => {
      await save(quality, { screenId: 'N-06', name, filters: { range: '7d' } }).expect(403);
      await save(quality, { screenId: 'N-99', name, filters: { range: '7d' } }).expect(400);
      await save(quality, { screenId: 'N-02', name: '   ', filters: { range: '7d' } }).expect(400);
      await save(quality, { screenId: 'N-02', name, filters: { range: '14d' } }).expect(400);
      await save(quality, {
        screenId: 'N-02',
        name,
        filters: { range: '7d', zone: randomUUID() },
      }).expect(400);
      await save(dispatcher, { screenId: 'N-01', name, filters: { range: '7d' } }).expect(403);
    });
  });

  // --- Export ------------------------------------------------------------------------------------

  describe('export', () => {
    it('returns an RFC 4180 CSV, audited with the view, range and row count', async () => {
      const res = await get('export/overview?range=7d', superAdmin).expect(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.headers['content-disposition']).toMatch(
        /attachment; filename="analytics-overview-/,
      );
      const text = res.text;
      expect(text.split('\r\n')[0]).toBe('section,name,unit_or_day,value,extra');
      expect(text.endsWith('\r\n')).toBe(true);
      const [audit] = await db.query<{ metadata: Json }[]>(
        `SELECT metadata FROM audit_logs WHERE action = 'analytics.exported' ORDER BY sequence DESC LIMIT 1`,
      );
      expect(audit.metadata).toMatchObject({ view: 'overview', range: '7d' });
      expect(audit.metadata.rowCount).toBeGreaterThan(0);
    });

    it('leaves finance columns out for someone who may not read finance', async () => {
      const without = await get('export/partners?range=90d', quality).expect(200);
      expect(without.text.split('\r\n')[0]).not.toContain('payable_balance_paise');
      const withFinance = await get('export/partners?range=90d', financeStaff).expect(200);
      expect(withFinance.text.split('\r\n')[0]).toContain('payable_balance_paise');
      const overview = await get('export/overview?range=90d', quality).expect(200);
      expect(overview.text).not.toMatch(/gross booking value/i);
    });

    it('refuses a view the caller may not open, an unknown view, and a bad range', async () => {
      await get('export/finance?range=7d', quality).expect(403);
      await get('export/channels?range=7d', financeStaff).expect(403);
      await get('export/nothing?range=7d', superAdmin).expect(404);
      await get('export/overview?range=1d', superAdmin).expect(400);
      await get('export/overview', patient).expect(403);
    });

    it('never carries a phone number or an email, in any view or any export (masking review)', async () => {
      const phone = /\+\d{10,}|\b[6-9]\d{9}\b/;
      const email = /[\w.+-]+@[\w-]+\.[A-Za-z]{2,}/;
      for (const view of [
        'overview',
        'operations',
        'supply',
        'partners',
        'channels',
        'finance',
        'quality',
      ]) {
        const json = await get(`${view}?range=90d`, superAdmin).expect(200);
        const csv = await get(`export/${view}?range=90d`, superAdmin).expect(200);
        for (const [name, text] of [
          [`${view} json`, JSON.stringify(json.body)],
          [`${view} csv`, csv.text],
        ] as const) {
          expect({ name, phone: phone.test(text) }).toEqual({ name, phone: false });
          expect({ name, email: email.test(text) }).toEqual({ name, email: false });
        }
      }
    });

    it('guards a text cell that would run as a formula in a spreadsheet', () => {
      expect(toCsv(['a'], [['=1+1'], ['+x'], ['-1'], ['@x']])).toBe(
        "a\r\n'=1+1\r\n'+x\r\n'-1\r\n'@x\r\n",
      );
    });
  });
});
