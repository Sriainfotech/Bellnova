import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { addDays, todayIn } from '../src/modules/fleet/compliance-rules';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';
import { createTestApp } from './create-test-app';

const DEV_CODE = process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9197${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');

interface Tokens {
  accessToken: string;
}

/** Pickup in central Hyderabad; vehicles placed north of it at known distances. */
const PICKUP = { lat: 17.385, lng: 78.4867, address: 'E2E pickup point, Hyderabad' };
const DESTINATION = { lat: 17.44, lng: 78.3489, address: 'E2E receiving hospital' };

describe('Bookings, dispatch and trip execution (e2e)', () => {
  let app: INestApplication<App>;
  let http: () => ReturnType<typeof request>;
  let db: DataSource;

  const login = async (phone: string): Promise<Tokens> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    return (
      await http().post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE }).expect(200)
    ).body as Tokens;
  };
  const auth = (t: Tokens) => ({ Authorization: `Bearer ${t.accessToken}` });

  // Actors
  let superAdmin: Tokens;
  let dispatcher: Tokens;
  let supervisor: Tokens;
  let patient: Tokens;
  let deskA: Tokens;
  let deskB: Tokens;
  let hospitalA: string;
  let hospitalB: string;
  let fleet: string;

  /** V5 stale, V1 becomes non-compliant, V2 wrong category (ALS), V3 eligible 2 km, V4 eligible 5 km. */
  const vehicles: Record<
    string,
    { id: string; driver: Tokens; membershipId: string; lat: number }
  > = {};
  const layout: [string, string, number][] = [
    ['V1', 'BLS', 17.387],
    ['V2', 'ALS', 17.388],
    ['V3', 'BLS', 17.403],
    ['V4', 'BLS', 17.43],
    ['V5', 'BLS', 17.386],
  ];

  const driverPath = (path: string) => `/api/v1/organizations/${fleet}/driver${path}`;
  const heartbeat = (v: string, lat = vehicles[v].lat) =>
    http().post(driverPath('/location')).set(auth(vehicles[v].driver)).send({
      lat,
      lng: 78.4867,
      accuracyM: 10,
      batteryPercent: 80,
      networkType: '4G',
      recordedAt: new Date().toISOString(),
    });
  const currentOffer = async (v: string) =>
    (await http().get(driverPath('/offers/current')).set(auth(vehicles[v].driver)).expect(200)).body
      .offer as {
      id: string;
      bookingReference: string;
    } | null;
  const bookingBody = (overrides: Record<string, unknown> = {}) => ({
    serviceCategory: 'BLS',
    pickup: PICKUP,
    destination: DESTINATION,
    contactPhone: '+919900011122',
    patientName: 'E2E Patient',
    mobilityNeeds: 'Needs stretcher',
    ...overrides,
  });
  const book = (token: Tokens, key: string, body = bookingBody(), path = '/api/v1/bookings') =>
    http().post(path).set(auth(token)).set('Idempotency-Key', key).send(body);
  const patientView = async (id: string) =>
    (await http().get(`/api/v1/bookings/${id}`).set(auth(patient)).expect(200)).body;
  const dispatchDetail = async (id: string) =>
    (await http().get(`/api/v1/dispatch/bookings/${id}`).set(auth(dispatcher)).expect(200)).body;
  const expireOpenOffers = async (bookingId: string) => {
    await db.query(
      `UPDATE dispatch_offers SET expires_at = now() - interval '1 second' WHERE booking_id = $1 AND status = 'OFFERED'`,
      [bookingId],
    );
    await http().post('/api/v1/dispatch/offer-timeouts/run').set(auth(dispatcher)).expect(200);
  };

  /** Directly seeds an approved fleet (the approval workflow itself is covered by fleet.e2e-spec). */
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

  beforeAll(async () => {
    app = await createTestApp();
    http = () => request(app.getHttpServer());
    db = app.get(DataSource);
    const memberships = app.get(MembershipsService);
    // Isolation from earlier (possibly interrupted) runs in the TEST database: only this
    // suite's vehicles may be online, and no leftover booking may still be waiting for an
    // ambulance (it would legitimately be offered to this suite's vehicles).
    await db.query(`UPDATE vehicle_availability SET status = 'OFFLINE' WHERE status <> 'OFFLINE'`);
    await db.query(`UPDATE dispatch_offers SET status = 'WITHDRAWN' WHERE status = 'OFFERED'`);
    // Fares are covered by billing.e2e-spec; dispatch scenarios run without tariffs.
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
    const [saPhone, dispatcherPhone, supervisorPhone] = [newPhone(), newPhone(), newPhone()];
    await memberships.addMember(platform.id, saPhone, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, dispatcherPhone, ['DISPATCHER'], null);
    await memberships.addMember(platform.id, supervisorPhone, ['SHIFT_SUPERVISOR'], null);
    superAdmin = await login(saPhone);
    dispatcher = await login(dispatcherPhone);
    supervisor = await login(supervisorPhone);
    patient = await login(newPhone());

    const createOrg = async (name: string, type: string) =>
      (
        await http()
          .post('/api/v1/organizations')
          .set(auth(superAdmin))
          .send({ name, type, reason: 'E2E: set-up of a test organisation' })
          .expect(201)
      ).body.id as string;
    const addMember = async (org: string, phone: string, roles: string[]) =>
      (
        await http()
          .post(`/api/v1/organizations/${org}/memberships`)
          .set(auth(superAdmin))
          .send({ phone, roles })
          .expect(201)
      ).body.id as string;

    hospitalA = await createOrg('E2E Dispatch Hospital A', 'HOSPITAL');
    hospitalB = await createOrg('E2E Dispatch Hospital B', 'HOSPITAL');
    fleet = await createOrg('E2E Dispatch Fleet', 'FLEET_PARTNER');
    const [deskAPhone, deskBPhone] = [newPhone(), newPhone()];
    await addMember(hospitalA, deskAPhone, ['HOSPITAL_DESK_AGENT']);
    await addMember(hospitalB, deskBPhone, ['HOSPITAL_DESK_AGENT']);
    deskA = await login(deskAPhone);
    deskB = await login(deskBPhone);

    await db.query(
      `INSERT INTO partner_profiles (organization_id, legal_name, registered_address, operating_city, compliance_status)
       VALUES ($1, 'E2E Dispatch Fleet Pvt Ltd', 'Hyderabad', 'Hyderabad', 'APPROVED')`,
      [fleet],
    );
    for (const [name, category, lat] of layout) {
      const driverPhone = newPhone();
      const membershipId = await addMember(fleet, driverPhone, ['DRIVER_EMT']);
      const [{ id }] = await db.query<{ id: string }[]>(
        `INSERT INTO vehicles (organization_id, registration_number, service_category_code)
         VALUES ($1, $2, $3) RETURNING id`,
        [fleet, `TS${randomInt(10, 99)}DX${randomInt(1000, 9999)}`, category],
      );
      await approve(id, membershipId);
      vehicles[name] = { id, driver: await login(driverPhone), membershipId, lat };
    }

    // Everyone goes online and reports a position.
    for (const name of Object.keys(vehicles)) {
      await http()
        .post(driverPath('/shift'))
        .set(auth(vehicles[name].driver))
        .send({ vehicleId: vehicles[name].id })
        .expect(201);
      await heartbeat(name).expect(200);
    }
    // V5's last fix is now old (stale); V1's insurance expired after it went online.
    await db.query(
      `UPDATE vehicle_availability SET last_location_at = now() - interval '10 minutes' WHERE vehicle_id = $1`,
      [vehicles.V5.id],
    );
    await db.query(
      `UPDATE compliance_documents SET expiry_date = $2
        WHERE subject_id = $1 AND document_type_code = 'VEHICLE_INSURANCE'`,
      [vehicles.V1.id, addDays(today(), -1)],
    );
  });

  afterAll(async () => {
    if (db && fleet) {
      await db.query(
        `UPDATE vehicle_availability SET status = 'OFFLINE' WHERE organization_id = $1`,
        [fleet],
      );
    }
    await app?.close();
  });

  describe('shift rules', () => {
    it('refuses to put a non-approved vehicle online', async () => {
      const [{ id }] = await db.query<{ id: string }[]>(
        `INSERT INTO vehicles (organization_id, registration_number, service_category_code)
         VALUES ($1, $2, 'BLS') RETURNING id`,
        [fleet, `TS${randomInt(10, 99)}DR${randomInt(1000, 9999)}`],
      );
      await http().delete(driverPath('/shift')).set(auth(vehicles.V2.driver)).expect(204);
      const res = await http()
        .post(driverPath('/shift'))
        .set(auth(vehicles.V2.driver))
        .send({ vehicleId: id })
        .expect(409);
      expect(res.body.details).toContain('Vehicle status is DRAFT');
      // Back online with the real vehicle.
      await http()
        .post(driverPath('/shift'))
        .set(auth(vehicles.V2.driver))
        .send({ vehicleId: vehicles.V2.id })
        .expect(201);
      await heartbeat('V2').expect(200);
    });

    it('does not let a patient or hospital use driver endpoints', async () => {
      await http().get(driverPath('/offers/current')).set(auth(patient)).expect(403);
      await http().get(driverPath('/offers/current')).set(auth(deskA)).expect(403);
    });
  });

  describe('patient booking and eligibility-first dispatch', () => {
    let bookingId: string;
    const key = `e2e-${randomUUID()}`;

    it('requires an Idempotency-Key', async () => {
      await http().post('/api/v1/bookings').set(auth(patient)).send(bookingBody()).expect(400);
    });

    it('offers the job to the nearest ELIGIBLE ambulance, skipping closer unsuitable ones', async () => {
      const res = await book(patient, key).expect(201);
      bookingId = res.body.id as string;
      expect(res.body).toMatchObject({
        status: 'OFFERED',
        displayStatus: 'SEARCHING',
        fare: { status: 'QUOTE_REQUIRED' },
        availabilityNote: expect.stringContaining('provisional'),
      });
      expect(await currentOffer('V3')).toMatchObject({ bookingReference: res.body.reference });
      for (const skipped of ['V1', 'V2', 'V4', 'V5']) {
        expect(await currentOffer(skipped)).toBeNull();
      }

      const candidates = (
        await http()
          .get(`/api/v1/dispatch/bookings/${bookingId}/candidates`)
          .set(auth(dispatcher))
          .expect(200)
      ).body as {
        vehicleId: string;
        eligibility: { eligible: boolean; blockingReasons: string[] };
      }[];
      const v1 = candidates.find((c) => c.vehicleId === vehicles.V1.id);
      expect(v1?.eligibility.blockingReasons).toContain(
        'VEHICLE_INSURANCE: no verified, unexpired document',
      );
      expect(candidates.some((c) => c.vehicleId === vehicles.V2.id)).toBe(false); // wrong category
      expect(candidates.some((c) => c.vehicleId === vehicles.V5.id)).toBe(false); // stale
    });

    it('is idempotent and rejects a reused key with a different request', async () => {
      const replay = await book(patient, key).expect(200);
      expect(replay.body.id).toBe(bookingId);
      await book(patient, key, bookingBody({ serviceCategory: 'ALS' })).expect(409);
    });

    it('shows no patient details in an offer', async () => {
      const raw = JSON.stringify(
        (await http().get(driverPath('/offers/current')).set(auth(vehicles.V3.driver)).expect(200))
          .body,
      );
      expect(raw).not.toContain('+919900011122');
      expect(raw).not.toContain('E2E Patient');
    });

    it('moves to the next ambulance on decline, then on timeout, then flags the search', async () => {
      const offer = (await currentOffer('V3'))!;
      await http()
        .post(driverPath(`/offers/${offer.id}/decline`))
        .set(auth(vehicles.V3.driver))
        .send({ reason: 'Vehicle refuelling' })
        .expect(204);
      expect(await currentOffer('V4')).not.toBeNull();

      await expireOpenOffers(bookingId);
      const view = await patientView(bookingId);
      expect(view.status).toBe('SEARCHING');
      expect(view.noEligibleAmbulanceSince).not.toBeNull();
      expect(view.publicEmergencyNumbers).toEqual(['112', '108']);

      const queue = (await http().get('/api/v1/dispatch/queue').set(auth(dispatcher)).expect(200))
        .body as {
        id: string;
        needsAttention: boolean;
      }[];
      expect(queue.find((b) => b.id === bookingId)?.needsAttention).toBe(true);
    });

    it('allows only supervisors to override, and never to an ineligible ambulance', async () => {
      const path = `/api/v1/dispatch/bookings/${bookingId}/override`;
      await http()
        .post(path)
        .set(auth(dispatcher))
        .send({ vehicleId: vehicles.V4.id, reason: 'Closest crew' })
        .expect(403);
      await http().post(path).set(auth(supervisor)).send({ vehicleId: vehicles.V4.id }).expect(400); // no reason
      const ineligible = await http()
        .post(path)
        .set(auth(supervisor))
        .send({ vehicleId: vehicles.V1.id, reason: 'It is right there' })
        .expect(400);
      expect(ineligible.body.message).toBe('An ineligible vehicle can never be dispatched');
      await http()
        .post(path)
        .set(auth(supervisor))
        .send({ vehicleId: vehicles.V2.id, reason: 'Wrong category' })
        .expect(400);

      await http()
        .post(path)
        .set(auth(supervisor))
        .send({ vehicleId: vehicles.V4.id, reason: 'Crew confirmed by phone' })
        .expect(200);
      expect(await currentOffer('V4')).not.toBeNull();
      const audit = await db.query<{ reason: string }[]>(
        `SELECT reason FROM audit_logs WHERE action = 'dispatch.override' AND entity_id = $1`,
        [bookingId],
      );
      expect(audit).toEqual([{ reason: 'Crew confirmed by phone' }]);
    });

    it('lets only the offered driver accept', async () => {
      const offer = (await currentOffer('V4'))!;
      await http()
        .post(driverPath(`/offers/${offer.id}/accept`))
        .set(auth(vehicles.V3.driver))
        .expect(404);
      const res = await http()
        .post(driverPath(`/offers/${offer.id}/accept`))
        .set(auth(vehicles.V4.driver))
        .expect(200);
      expect(res.body.assignment).toMatchObject({
        status: 'ACCEPTED',
        nextStatus: 'EN_ROUTE',
        patient: { contactPhone: '+919900011122', name: 'E2E Patient' },
      });
    });

    it('shares the vehicle position with the patient while the trip is active', async () => {
      await heartbeat('V4', 17.42).expect(200);
      const view = await patientView(bookingId);
      expect(view.displayStatus).toBe('ASSIGNED');
      expect(view.vehicle.location).toMatchObject({ lat: 17.42, stale: false });
      expect(view.vehicle.location.lastUpdatedAt).toEqual(expect.any(String));
    });

    it('executes the trip one step at a time, by the assigned crew only', async () => {
      const status = (token: Tokens, to: string) =>
        http()
          .post(driverPath(`/bookings/${bookingId}/status`))
          .set(auth(token))
          .send({ status: to });

      await status(vehicles.V4.driver, 'ARRIVED').expect(409); // must go EN_ROUTE first
      await status(vehicles.V3.driver, 'EN_ROUTE').expect(404); // not their trip
      await status(vehicles.V4.driver, 'EN_ROUTE').expect(200);
      await status(vehicles.V4.driver, 'ARRIVED').expect(200);
      await status(vehicles.V4.driver, 'ON_TRIP').expect(200);

      await http()
        .post(`/api/v1/bookings/${bookingId}/cancel`)
        .set(auth(patient))
        .send({ reasonCode: 'PATIENT_REQUEST' })
        .expect(409); // patient on board
      await http().delete(driverPath('/shift')).set(auth(vehicles.V4.driver)).expect(409); // mid-trip

      const beat = await heartbeat('V4', 17.43).expect(200);
      expect(beat.body.recordedForTrip).toBe(bookingId);

      await status(vehicles.V4.driver, 'AT_DESTINATION').expect(200);
      await status(vehicles.V4.driver, 'COMPLETED').expect(200);
    });

    it('stops location sharing at completion and keeps a full, immutable timeline', async () => {
      const view = await patientView(bookingId);
      expect(view.displayStatus).toBe('COMPLETED');
      expect(view.vehicle.location).toBeNull();
      expect((view.timeline as { status: string }[]).map((t) => t.status)).toEqual([
        'CREATED',
        'VALIDATED',
        'SEARCHING',
        'OFFERED',
        'SEARCHING',
        'OFFERED',
        'SEARCHING',
        'OFFERED',
        'ACCEPTED',
        'EN_ROUTE',
        'ARRIVED',
        'ON_TRIP',
        'AT_DESTINATION',
        'COMPLETED',
      ]);
      const [{ count }] = await db.query<{ count: string }[]>(
        'SELECT count(*)::text AS count FROM trip_locations WHERE booking_id = $1',
        [bookingId],
      );
      expect(Number(count)).toBeGreaterThanOrEqual(2);
      await expect(
        db.query(`UPDATE booking_status_history SET reason = 'x' WHERE booking_id = $1`, [
          bookingId,
        ]),
      ).rejects.toThrow(/append-only/);
      const [availability] = await db.query<{ status: string }[]>(
        'SELECT status FROM vehicle_availability WHERE vehicle_id = $1',
        [vehicles.V4.id],
      );
      expect(availability.status).toBe('ONLINE');
    });
  });

  describe('hospital bookings, isolation, reassignment and cancellation', () => {
    let bookingId: string;

    it('lets a hospital desk agent book with a hospital reference', async () => {
      const res = await book(
        deskA,
        `e2e-${randomUUID()}`,
        { ...bookingBody(), hospitalReference: 'DIS-E2E-001' } as ReturnType<typeof bookingBody>,
        `/api/v1/organizations/${hospitalA}/bookings`,
      ).expect(201);
      bookingId = res.body.id as string;
      expect(res.body).toMatchObject({
        channel: 'HOSPITAL',
        hospitalReference: 'DIS-E2E-001',
        status: 'OFFERED',
      });
    });

    it('keeps hospital bookings private to the hospital', async () => {
      await http()
        .get(`/api/v1/organizations/${hospitalA}/bookings/${bookingId}`)
        .set(auth(deskB))
        .expect(403);
      await http()
        .get(`/api/v1/organizations/${hospitalB}/bookings/${bookingId}`)
        .set(auth(deskB))
        .expect(404);
      await http().get(`/api/v1/bookings/${bookingId}`).set(auth(patient)).expect(404);
      const list = await http()
        .get(`/api/v1/organizations/${hospitalA}/bookings`)
        .set(auth(deskA))
        .expect(200);
      expect((list.body as { id: string }[]).map((b) => b.id)).toContain(bookingId);
    });

    it('reassigns with a reason, taking the previous ambulance offline', async () => {
      const offered = (await dispatchDetail(bookingId)).offers.at(-1) as { vehicleId: string };
      const name = Object.keys(vehicles).find((n) => vehicles[n].id === offered.vehicleId)!;
      const offer = (await currentOffer(name))!;
      await http()
        .post(driverPath(`/offers/${offer.id}/accept`))
        .set(auth(vehicles[name].driver))
        .expect(200);

      const path = `/api/v1/dispatch/bookings/${bookingId}/reassign`;
      await http().post(path).set(auth(dispatcher)).send({}).expect(400);
      const res = await http()
        .post(path)
        .set(auth(dispatcher))
        .send({ reason: 'Vehicle breakdown reported' })
        .expect(200);
      expect(['SEARCHING', 'OFFERED']).toContain(res.body.status);

      const [availability] = await db.query<{ status: string }[]>(
        'SELECT status FROM vehicle_availability WHERE vehicle_id = $1',
        [offered.vehicleId],
      );
      expect(availability.status).toBe('OFFLINE');
      const detail = await dispatchDetail(bookingId);
      expect(
        (detail.offers as { vehicleId: string; status: string }[])
          .filter((o) => o.status === 'OFFERED')
          .every((o) => o.vehicleId !== offered.vehicleId),
      ).toBe(true);
    });

    it('cancels with a reason code and withdraws any open offer', async () => {
      const path = `/api/v1/organizations/${hospitalA}/bookings/${bookingId}/cancel`;
      await http().post(path).set(auth(deskA)).send({ reasonCode: 'OTHER' }).expect(400);
      await http().post(path).set(auth(deskA)).send({ reasonCode: 'NOT_A_CODE' }).expect(400);
      const res = await http()
        .post(path)
        .set(auth(deskA))
        .send({ reasonCode: 'ARRANGED_OTHER_TRANSPORT' })
        .expect(200);
      expect(res.body).toMatchObject({
        status: 'CANCELLED',
        cancellationReasonCode: 'ARRANGED_OTHER_TRANSPORT',
      });
      const open = await db.query(
        `SELECT 1 FROM dispatch_offers WHERE booking_id = $1 AND status = 'OFFERED'`,
        [bookingId],
      );
      expect(open).toHaveLength(0);
    });
  });

  describe('failures and eligibility at acceptance', () => {
    it('lets a dispatcher mark an unfulfilled booking FAILED, showing emergency numbers', async () => {
      const res = await book(
        patient,
        `e2e-${randomUUID()}`,
        bookingBody({ serviceCategory: 'PATIENT_TRANSPORT' }),
      ).expect(201);
      expect(res.body.status).toBe('SEARCHING'); // no patient-transport ambulances online
      const path = `/api/v1/dispatch/bookings/${res.body.id}/fail`;
      await http().post(path).set(auth(dispatcher)).send({}).expect(400);
      await http()
        .post(path)
        .set(auth(dispatcher))
        .send({ reason: 'No patient transport available in range' })
        .expect(200);
      const view = await patientView(res.body.id as string);
      expect(view).toMatchObject({
        displayStatus: 'NOT_FULFILLED',
        publicEmergencyNumbers: ['112', '108'],
      });
    });

    it('re-checks eligibility when the crew accepts', async () => {
      // Real apps send heartbeats every few seconds; refresh them so no position is stale.
      for (const name of ['V3', 'V4']) {
        await heartbeat(name);
      }
      const res = await book(patient, `e2e-${randomUUID()}`).expect(201);
      const offered = (await dispatchDetail(res.body.id as string)).offers.at(-1) as {
        vehicleId: string;
        id: string;
      };
      const name = Object.keys(vehicles).find((n) => vehicles[n].id === offered.vehicleId)!;
      // The driver's licence lapses between the offer and the acceptance.
      await db.query(
        `UPDATE compliance_documents SET expiry_date = $2
          WHERE subject_id = $1 AND document_type_code = 'DRIVING_LICENCE'`,
        [vehicles[name].membershipId, addDays(today(), -1)],
      );
      const accepted = await http()
        .post(driverPath(`/offers/${offered.id}/accept`))
        .set(auth(vehicles[name].driver))
        .expect(409);
      expect(accepted.body.details).toContain(
        'Driver: DRIVING_LICENCE: no verified, unexpired document',
      );
      const detail = await dispatchDetail(res.body.id as string);
      expect(detail.offers.find((o: { id: string }) => o.id === offered.id).status).toBe(
        'WITHDRAWN',
      );
      expect(detail.status).not.toBe('ACCEPTED');
    });
  });

  describe('command centre access', () => {
    it('is closed to patients, hospitals and drivers', async () => {
      for (const token of [patient, deskA, vehicles.V3.driver]) {
        await http().get('/api/v1/dispatch/queue').set(auth(token)).expect(403);
      }
    });

    it('shows the live map with stale flags', async () => {
      const res = await http().get('/api/v1/dispatch/vehicles').set(auth(dispatcher)).expect(200);
      const v5 = (res.body as { vehicleId: string; stale: boolean }[]).find(
        (v) => v.vehicleId === vehicles.V5.id,
      );
      expect(v5?.stale).toBe(true);
    });

    it('audits every view of patient details by operations staff', async () => {
      const rows = await db.query<{ count: string }[]>(
        `SELECT count(*)::text AS count FROM audit_logs WHERE action = 'booking.patient_details_viewed'`,
      );
      expect(Number(rows[0].count)).toBeGreaterThan(0);
    });

    it('keeps the audit hash chain intact', async () => {
      const res = await http()
        .get('/api/v1/audit-logs/integrity')
        .set(auth(superAdmin))
        .expect(200);
      expect(res.body.valid).toBe(true);
    });
  });
});
