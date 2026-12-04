import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { addDays, todayIn } from '../src/modules/fleet/compliance-rules';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';
import { createTestApp } from './create-test-app';
import { createContractValidator } from './support/openapi-contract';

const DEV_CODE = process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9197${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');

interface Tokens {
  accessToken: string;
}

const PICKUP = { lat: 17.385, lng: 78.4867, address: 'E2E console pickup, Hyderabad' };
const DESTINATION = { lat: 17.44, lng: 78.3489, address: 'E2E console destination' };

/**
 * Dispatch console (Milestone 7c): the candidate report with every exclusion reason, offer / override /
 * reassign with idempotency keys, supervisor-only override with an audited reason, and conflicts between
 * two dispatchers.
 */
describe('Dispatch console (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let contract: ReturnType<typeof createContractValidator>;
  const http = () => request(app.getHttpServer());
  const auth = (t: Tokens) => ({ Authorization: `Bearer ${t.accessToken}` });
  const login = async (phone: string): Promise<Tokens> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    return (
      await http().post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE }).expect(200)
    ).body as Tokens;
  };

  let dispatcherA: Tokens;
  let dispatcherB: Tokens;
  let supervisor: Tokens;
  let supervisorUserId: string;
  let patient: Tokens;
  let fleet: string;
  const vehicles: Record<string, { id: string; driver: Tokens; membershipId: string }> = {};

  /** V1 nearest eligible, V3 farther eligible, V2 wrong category, V4 stale GPS, V5 insurance expired,
   *  V6 far away, V7 busy on another trip. */
  const layout: [string, string, number, number][] = [
    ['V1', 'BLS', 17.387, 78.4867],
    ['V2', 'ALS', 17.388, 78.4867],
    ['V3', 'BLS', 17.403, 78.4867],
    ['V4', 'BLS', 17.386, 78.4867],
    ['V5', 'BLS', 17.389, 78.4867],
    ['V6', 'BLS', 19.5, 78.4867],
    ['V7', 'BLS', 17.39, 78.4867],
  ];
  const driverPath = (path: string) => `/api/v1/organizations/${fleet}/driver${path}`;

  async function approve(vehicleId: string, membershipId: string): Promise<void> {
    await db.query(`UPDATE vehicles SET compliance_status = 'APPROVED' WHERE id = $1`, [vehicleId]);
    await db.query(
      `INSERT INTO crew_compliance (membership_id, organization_id, compliance_status) VALUES ($1, $2, 'APPROVED')
       ON CONFLICT (membership_id) DO UPDATE SET compliance_status = 'APPROVED'`,
      [membershipId, fleet],
    );
    const required = await db.query<{ code: string; subject_type: string }[]>(
      `SELECT code, subject_type FROM document_types WHERE is_required`,
    );
    for (const t of required) {
      const subjectId =
        t.subject_type === 'VEHICLE' ? vehicleId : t.subject_type === 'CREW' ? membershipId : fleet;
      await db.query(
        `INSERT INTO compliance_documents (organization_id, subject_type, subject_id, document_type_code,
           document_number, expiry_date, verification_status, verified_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'VERIFIED', now())`,
        [
          fleet,
          t.subject_type,
          subjectId,
          t.code,
          `E2E-${randomInt(1e6, 9e6)}`,
          addDays(today(), 365),
        ],
      );
    }
    await db.query(
      `INSERT INTO vehicle_equipment (vehicle_id, equipment_item_id, is_present, recorded_at)
       SELECT $1, sce.equipment_item_id, true, now()
         FROM vehicles v JOIN service_category_equipment sce ON sce.service_category_code = v.service_category_code
        WHERE v.id = $1
       ON CONFLICT DO NOTHING`,
      [vehicleId],
    );
  }

  /** Puts the fleet in the layout's state: V7 busy, V4 stale GPS, everyone else online and fresh. */
  async function resetFleet(): Promise<void> {
    await db.query(
      `UPDATE vehicle_availability
          SET status = 'ONLINE', last_location_at = now(), updated_at = now()
        WHERE organization_id = $1`,
      [fleet],
    );
    await db.query(`UPDATE vehicle_availability SET status = 'BUSY' WHERE vehicle_id = $1`, [
      vehicles.V7?.id,
    ]);
    await db.query(
      `UPDATE vehicle_availability SET last_location_at = now() - interval '10 minutes' WHERE vehicle_id = $1`,
      [vehicles.V4?.id],
    );
  }

  /** A fresh SEARCHING booking with no offers, so every test starts from the same state. */
  async function searchingBooking(): Promise<string> {
    await db.query(`UPDATE dispatch_offers SET status = 'WITHDRAWN' WHERE status = 'OFFERED'`);
    await db.query(
      `UPDATE vehicle_availability SET status = 'OFFLINE' WHERE organization_id = $1`,
      [fleet],
    );
    const created = await http()
      .post('/api/v1/bookings')
      .set(auth(patient))
      .set('Idempotency-Key', randomUUID())
      .send({
        serviceCategory: 'BLS',
        pickup: PICKUP,
        destination: DESTINATION,
        contactPhone: '+919900011144',
        patientName: 'E2E Console Patient',
      })
      .expect(201);
    expect(created.body.status).toBe('SEARCHING');
    await resetFleet();
    return created.body.id as string;
  }

  const report = async (bookingId: string, as = dispatcherA) =>
    (
      await http()
        .get(`/api/v1/dispatch/bookings/${bookingId}/candidate-report`)
        .set(auth(as))
        .expect(200)
    ).body;

  beforeAll(async () => {
    app = (await createTestApp()) as INestApplication<App>;
    db = app.get(DataSource);
    contract = createContractValidator(app);
    const memberships = app.get(MembershipsService);
    await db.query(`UPDATE vehicle_availability SET status = 'OFFLINE' WHERE status <> 'OFFLINE'`);
    await db.query(`UPDATE dispatch_offers SET status = 'WITHDRAWN' WHERE status = 'OFFERED'`);
    await db.query(
      `UPDATE tariff_plans SET status = 'RETIRED', retired_at = now() WHERE status = 'ACTIVE'`,
    );
    await db.query(
      `UPDATE bookings SET status = 'FAILED', status_reason = 'e2e cleanup'
        WHERE status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED')`,
    );

    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const phones = { sa: newPhone(), a: newPhone(), b: newPhone(), s: newPhone() };
    await memberships.addMember(platform.id, phones.sa, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, phones.a, ['DISPATCHER'], null);
    await memberships.addMember(platform.id, phones.b, ['DISPATCHER'], null);
    await memberships.addMember(platform.id, phones.s, ['SHIFT_SUPERVISOR'], null);
    const superAdmin = await login(phones.sa);
    dispatcherA = await login(phones.a);
    dispatcherB = await login(phones.b);
    supervisor = await login(phones.s);
    patient = await login(newPhone());
    supervisorUserId = (
      await db.query<{ id: string }[]>('SELECT id FROM users WHERE phone_e164 = $1', [phones.s])
    )[0]?.id;

    fleet = (
      await http()
        .post('/api/v1/organizations')
        .set(auth(superAdmin))
        .send({
          name: 'E2E Console Fleet',
          type: 'FLEET_PARTNER',
          reason: 'E2E: set-up of a test organisation',
        })
        .expect(201)
    ).body.id as string;
    await db.query(
      `INSERT INTO partner_profiles (organization_id, legal_name, registered_address, operating_city, compliance_status)
       VALUES ($1, 'E2E Console Fleet Pvt Ltd', 'Hyderabad', 'Hyderabad', 'APPROVED')`,
      [fleet],
    );
    for (const [name, category, lat, lng] of layout) {
      const driverPhone = newPhone();
      const membershipId = (
        await http()
          .post(`/api/v1/organizations/${fleet}/memberships`)
          .set(auth(superAdmin))
          .send({ phone: driverPhone, roles: ['DRIVER_EMT'] })
          .expect(201)
      ).body.id as string;
      const [{ id }] = await db.query<{ id: string }[]>(
        `INSERT INTO vehicles (organization_id, registration_number, service_category_code)
         VALUES ($1, $2, $3) RETURNING id`,
        [fleet, `TS${randomInt(10, 99)}CX${randomInt(1000, 9999)}`, category],
      );
      await approve(id, membershipId);
      const driver = await login(driverPhone);
      vehicles[name] = { id, driver, membershipId };
      await http().post(driverPath('/shift')).set(auth(driver)).send({ vehicleId: id }).expect(201);
      await http()
        .post(driverPath('/location'))
        .set(auth(driver))
        .send({
          lat,
          lng,
          accuracyM: 10,
          batteryPercent: 80,
          networkType: '4G',
          recordedAt: new Date().toISOString(),
        })
        .expect(200);
    }
    // V5's insurance expired after it went online.
    await db.query(
      `UPDATE compliance_documents SET expiry_date = $2
        WHERE subject_id = $1 AND document_type_code = 'VEHICLE_INSURANCE'`,
      [vehicles.V5?.id, addDays(today(), -1)],
    );
  });

  afterAll(async () => {
    if (db && fleet) {
      await db.query(
        `UPDATE vehicle_availability SET status = 'OFFLINE' WHERE organization_id = $1`,
        [fleet],
      );
      await db.query(`UPDATE dispatch_offers SET status = 'WITHDRAWN' WHERE status = 'OFFERED'`);
      await db.query(
        `UPDATE bookings SET status = 'FAILED', status_reason = 'e2e cleanup'
          WHERE status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED')`,
      );
    }
    await app?.close();
  });

  describe('candidate report', () => {
    it('ranks by the backend rule and explains every ambulance it left out', async () => {
      const bookingId = await searchingBooking();
      const res = await http()
        .get(`/api/v1/dispatch/bookings/${bookingId}/candidate-report`)
        .set(auth(dispatcherA))
        .expect(200);
      contract.assertResponse(
        'get',
        '/api/v1/dispatch/bookings/{bookingId}/candidate-report',
        200,
        res.body,
      );
      const byId = (name: string) =>
        res.body.candidates.find((c: { vehicleId: string }) => c.vehicleId === vehicles[name]?.id);

      // Ranked: nearest eligible first.
      expect(byId('V1')).toMatchObject({ eligible: true, rank: 1, exclusionReasons: [] });
      expect(byId('V3')).toMatchObject({ eligible: true, rank: 2, exclusionReasons: [] });
      expect(byId('V3').eligibleAhead).toBe(1);
      expect(byId('V3').metresBehindBest).toBe(byId('V3').distanceM - byId('V1').distanceM);
      expect(byId('V1').metresBehindBest).toBe(0);

      // Excluded, each with the backend's own reasons.
      expect(byId('V2')).toMatchObject({ eligible: false, rank: null });
      expect(byId('V2').exclusionReasons.join(' ')).toMatch(
        /Service category ALS does not match the requested BLS/,
      );
      expect(byId('V4').exclusionReasons.join(' ')).toMatch(/out of date/i);
      expect(byId('V4').gpsStale).toBe(true);
      expect(byId('V5').eligible).toBe(false);
      expect(byId('V5').exclusionReasons.length).toBeGreaterThan(0); // the compliance check's reasons
      expect(byId('V6').exclusionReasons.join(' ')).toMatch(/search radius/);
      expect(byId('V7').exclusionReasons).toContain('On another trip');

      // Ranked ones come first, in rank order.
      const ranks = res.body.candidates.map((c: { rank: number | null }) => c.rank);
      expect(ranks.slice(0, 2)).toEqual([1, 2]);
      expect(ranks.slice(2).every((r: number | null) => r === null)).toBe(true);
      expect(res.body.rankingRule).toMatch(/Nearest eligible ambulance first/);
      expect(res.body.availableActions).toEqual(['OFFER', 'OVERRIDE']);
    });

    it('never lists an ambulance that is not on shift', async () => {
      const bookingId = await searchingBooking();
      await db.query(`UPDATE vehicle_availability SET status = 'OFFLINE' WHERE vehicle_id = $1`, [
        vehicles.V3?.id,
      ]);
      const body = await report(bookingId);
      expect(body.candidates.map((c: { vehicleId: string }) => c.vehicleId)).not.toContain(
        vehicles.V3?.id,
      );
    });

    it('is readable by any dispatch reader and refused to everyone else', async () => {
      const bookingId = await searchingBooking();
      await http()
        .get(`/api/v1/dispatch/bookings/${bookingId}/candidate-report`)
        .set(auth(patient))
        .expect(403);
      await http().get(`/api/v1/dispatch/bookings/${bookingId}/candidate-report`).expect(401);
      await http()
        .get(`/api/v1/dispatch/bookings/${randomUUID()}/candidate-report`)
        .set(auth(dispatcherA))
        .expect(404);
    });

    it('the live vehicle list is documented and matches its schema', async () => {
      await searchingBooking();
      const res = await http().get('/api/v1/dispatch/vehicles').set(auth(dispatcherA)).expect(200);
      contract.assertResponse('get', '/api/v1/dispatch/vehicles', 200, res.body);
    });
  });

  describe('offer (search again) with an Idempotency-Key', () => {
    it('offers once; repeating the same key returns the same result and acts only once', async () => {
      const bookingId = await searchingBooking();
      const key = `offer-${randomUUID()}`;
      const url = `/api/v1/dispatch/bookings/${bookingId}/retry-search`;
      const first = await http()
        .post(url)
        .set(auth(dispatcherA))
        .set('Idempotency-Key', key)
        .expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/dispatch/bookings/{bookingId}/retry-search',
        200,
        first.body,
      );
      expect(first.body.offered).toBe(true);
      expect(first.headers['idempotent-replay']).toBeUndefined();

      const repeat = await http()
        .post(url)
        .set(auth(dispatcherA))
        .set('Idempotency-Key', key)
        .expect(200);
      expect(repeat.body).toEqual(first.body);
      expect(repeat.headers['idempotent-replay']).toBe('true');

      const [{ count }] = await db.query<{ count: string }[]>(
        `SELECT count(*)::text AS count FROM dispatch_offers WHERE booking_id = $1 AND status = 'OFFERED'`,
        [bookingId],
      );
      expect(count).toBe('1');
    });

    it('refuses the same key for a different request, and a malformed key', async () => {
      const bookingId = await searchingBooking();
      const other = await searchingBooking();
      const key = `offer-${randomUUID()}`;
      await http()
        .post(`/api/v1/dispatch/bookings/${bookingId}/retry-search`)
        .set(auth(dispatcherA))
        .set('Idempotency-Key', key)
        .expect(200);
      await http()
        .post(`/api/v1/dispatch/bookings/${other}/retry-search`)
        .set(auth(dispatcherA))
        .set('Idempotency-Key', key)
        .expect(409);
      await http()
        .post(`/api/v1/dispatch/bookings/${other}/retry-search`)
        .set(auth(dispatcherA))
        .set('Idempotency-Key', 'short')
        .expect(400);
    });

    it('keys belong to the person: another dispatcher using the same key is a new request', async () => {
      const bookingId = await searchingBooking();
      const key = `offer-${randomUUID()}`;
      const url = `/api/v1/dispatch/bookings/${bookingId}/retry-search`;
      await http().post(url).set(auth(dispatcherA)).set('Idempotency-Key', key).expect(200);
      // B's request is not a replay of A's: it runs, and finds the booking already offered.
      await http().post(url).set(auth(dispatcherB)).set('Idempotency-Key', key).expect(409);
    });
  });

  describe('supervisor override', () => {
    it('is refused to a dispatcher (403) and requires a reason (400)', async () => {
      const bookingId = await searchingBooking();
      const url = `/api/v1/dispatch/bookings/${bookingId}/override`;
      await http()
        .post(url)
        .set(auth(dispatcherA))
        .send({ vehicleId: vehicles.V3?.id, reason: 'Closer to the patient' })
        .expect(403);
      await http().post(url).set(auth(supervisor)).send({ vehicleId: vehicles.V3?.id }).expect(400);
      await http()
        .post(url)
        .set(auth(supervisor))
        .send({ vehicleId: vehicles.V3?.id, reason: '   ' })
        .expect(400);
    });

    it('offers to the chosen ambulance, records the reason in the audit log, and a repeat does not act or audit twice', async () => {
      const bookingId = await searchingBooking();
      const url = `/api/v1/dispatch/bookings/${bookingId}/override`;
      const key = `override-${randomUUID()}`;
      const reason = 'Crew of V3 already knows the hospital route';
      const body = { vehicleId: vehicles.V3?.id, reason };

      const first = await http()
        .post(url)
        .set(auth(supervisor))
        .set('Idempotency-Key', key)
        .send(body)
        .expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/dispatch/bookings/{bookingId}/override',
        200,
        first.body,
      );
      expect(first.body.vehicleId).toBe(vehicles.V3?.id);

      const [offer] = await db.query<
        { is_override: boolean; override_reason: string; offered_by_user_id: string }[]
      >(
        `SELECT is_override, override_reason, offered_by_user_id FROM dispatch_offers WHERE id = $1`,
        [first.body.offerId],
      );
      expect(offer).toMatchObject({
        is_override: true,
        override_reason: reason,
        offered_by_user_id: supervisorUserId,
      });

      const auditRows = async () =>
        db.query<{ actor_user_id: string; reason: string | null }[]>(
          `SELECT actor_user_id, reason FROM audit_logs WHERE action = 'dispatch.override' AND entity_id = $1`,
          [bookingId],
        );
      const audited = await auditRows();
      expect(audited).toHaveLength(1);
      expect(audited[0]).toMatchObject({ actor_user_id: supervisorUserId, reason });

      const repeat = await http()
        .post(url)
        .set(auth(supervisor))
        .set('Idempotency-Key', key)
        .send(body)
        .expect(200);
      expect(repeat.body).toEqual(first.body);
      expect(repeat.headers['idempotent-replay']).toBe('true');
      expect(await auditRows()).toHaveLength(1);
    });

    it('can never dispatch an ineligible ambulance, whatever the reason', async () => {
      const bookingId = await searchingBooking();
      const res = await http()
        .post(`/api/v1/dispatch/bookings/${bookingId}/override`)
        .set(auth(supervisor))
        .send({ vehicleId: vehicles.V5?.id, reason: 'Needed urgently' })
        .expect(400);
      expect(res.body.message).toMatch(/ineligible vehicle can never be dispatched/i);
      expect(res.body.details.length).toBeGreaterThan(0);
    });
  });

  describe('two dispatchers on one booking', () => {
    it('the second one gets a 409 conflict that says what changed, and the booking is as the first left it', async () => {
      const bookingId = await searchingBooking();
      const url = `/api/v1/dispatch/bookings/${bookingId}/retry-search`;
      await http()
        .post(url)
        .set(auth(dispatcherA))
        .set('Idempotency-Key', `a-${randomUUID()}`)
        .expect(200);

      const late = await http()
        .post(url)
        .set(auth(dispatcherB))
        .set('Idempotency-Key', `b-${randomUUID()}`)
        .expect(409);
      contract.assertResponse(
        'post',
        '/api/v1/dispatch/bookings/{bookingId}/retry-search',
        409,
        late.body,
      );
      expect(late.body.error).toBe('CONFLICT');
      expect(late.body.message).toMatch(/OFFERED/);

      const view = await report(bookingId, dispatcherB);
      expect(view.booking.status).toBe('OFFERED');
      expect(view.availableActions).not.toContain('OFFER');
    });

    it('a conflict does not use up the key: it may be tried again after the view is refreshed', async () => {
      const bookingId = await searchingBooking();
      const url = `/api/v1/dispatch/bookings/${bookingId}/retry-search`;
      await http()
        .post(url)
        .set(auth(dispatcherA))
        .set('Idempotency-Key', `a-${randomUUID()}`)
        .expect(200);
      const key = `b-${randomUUID()}`;
      await http().post(url).set(auth(dispatcherB)).set('Idempotency-Key', key).expect(409);
      const [{ count }] = await db.query<{ count: string }[]>(
        `SELECT count(*)::text AS count FROM idempotent_actions WHERE idempotency_key = $1`,
        [key],
      );
      expect(count).toBe('0'); // released, so a legitimate retry with the same key is possible
    });
  });

  describe('reassign', () => {
    it('requires a reason and refuses a booking that has nothing to reassign', async () => {
      const bookingId = await searchingBooking();
      const url = `/api/v1/dispatch/bookings/${bookingId}/reassign`;
      await http().post(url).set(auth(dispatcherA)).send({}).expect(400);
      await http().post(url).set(auth(dispatcherA)).send({ reason: '' }).expect(400);
      const res = await http()
        .post(url)
        .set(auth(dispatcherA))
        .set('Idempotency-Key', `r-${randomUUID()}`)
        .send({ reason: 'Crew reports a breakdown' })
        .expect(409);
      expect(res.body.message).toMatch(/Cannot reassign while booking is SEARCHING/);
    });
  });
});
