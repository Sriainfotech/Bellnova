import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { addDays, todayIn } from '../src/modules/fleet/compliance-rules';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';
import { createTestApp } from './create-test-app';

const DEV_CODE = process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9195${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');

interface Tokens {
  accessToken: string;
}
interface Notification {
  event: string;
  body: string;
  title: string | null;
  readAt: string | null;
  id: string;
}

const PICKUP = { lat: 17.385, lng: 78.4867, address: 'E2E realtime pickup' };
const DESTINATION = { lat: 17.44, lng: 78.3489, address: 'E2E realtime destination' };
const PATIENT_NAME = 'Zzyzx Secretname';
const PATIENT_PHONE = '+919900033344';

describe('Notifications and real-time (e2e)', () => {
  let app: INestApplication<App>;
  let http: () => ReturnType<typeof request>;
  let db: DataSource;
  let url: string;
  const sockets: Socket[] = [];

  const login = async (phone: string): Promise<Tokens> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    return (
      await http().post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE }).expect(200)
    ).body as Tokens;
  };
  const auth = (t: Tokens) => ({ Authorization: `Bearer ${t.accessToken}` });

  let superAdmin: Tokens;
  let dispatcher: Tokens;
  let patient: Tokens;
  let otherPatient: Tokens;
  let driver: Tokens;
  let fleetOwner: Tokens;
  let fleet: string;
  let vehicleId: string;
  let driverMembership: string;

  const driverPath = (path: string) => `/api/v1/organizations/${fleet}/driver${path}`;
  const process_ = () =>
    http().post('/api/v1/admin/notifications/process').set(auth(superAdmin)).send({}).expect(200);
  const inbox = async (t: Tokens) =>
    (await http().get('/api/v1/notifications?limit=100').set(auth(t)).expect(200)).body as {
      unread: number;
      items: Notification[];
    };
  const events = async (t: Tokens, bookingId?: string) =>
    (await inbox(t)).items
      .filter((n) => !bookingId || (n as unknown as { bookingId: string }).bookingId === bookingId)
      .map((n) => n.event);

  /** Connects a Socket.IO client; resolves with the socket and whether it was accepted. */
  function connect(token: string | undefined): Promise<{ socket: Socket; accepted: boolean }> {
    return new Promise((resolve) => {
      const socket = io(`${url}/realtime`, {
        auth: token ? { token } : {},
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
      sockets.push(socket);
      socket.on('ready', () => resolve({ socket, accepted: true }));
      socket.on('disconnect', () => resolve({ socket, accepted: false }));
      socket.on('connect_error', () => resolve({ socket, accepted: false }));
    });
  }
  const subscribe = (socket: Socket, payload: unknown): Promise<{ ok: boolean; error?: string }> =>
    socket.timeout(5000).emitWithAck('subscribe', payload);
  const waitFor = <T>(
    socket: Socket,
    event: string,
    predicate: (p: T) => boolean = () => true,
  ): Promise<T> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 8000);
      socket.on(event, (payload: T) => {
        if (predicate(payload)) {
          clearTimeout(timer);
          resolve(payload);
        }
      });
    });
  const collect = <T>(socket: Socket, event: string): T[] => {
    const received: T[] = [];
    socket.on(event, (p: T) => received.push(p));
    return received;
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0);
    url = `http://127.0.0.1:${((app.getHttpServer() as unknown as Server).address() as AddressInfo).port}`;
    http = () => request(app.getHttpServer());
    db = app.get(DataSource);
    const memberships = app.get(MembershipsService);

    // Isolation inside the TEST database.
    await db.query(`UPDATE vehicle_availability SET status = 'OFFLINE' WHERE status <> 'OFFLINE'`);
    await db.query(`UPDATE dispatch_offers SET status = 'WITHDRAWN' WHERE status = 'OFFERED'`);
    await db.query(
      `UPDATE bookings SET status = 'FAILED', status_reason = 'e2e cleanup' WHERE status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED')`,
    );
    await db.query(
      `UPDATE tariff_plans SET status = 'RETIRED', retired_at = now() WHERE status = 'ACTIVE'`,
    );

    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const [saPhone, dispatcherPhone] = [newPhone(), newPhone()];
    await memberships.addMember(platform.id, saPhone, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, dispatcherPhone, ['DISPATCHER'], null);
    superAdmin = await login(saPhone);
    dispatcher = await login(dispatcherPhone);
    patient = await login(newPhone());
    otherPatient = await login(newPhone());
    // Messages about earlier runs are not part of this suite.
    await process_();

    const createOrg = async (name: string, type: string) =>
      (
        await http()
          .post('/api/v1/organizations')
          .set(auth(superAdmin))
          .send({ name, type })
          .expect(201)
      ).body.id as string;
    const addMember = async (o: string, phone: string, roles: string[]) =>
      (
        await http()
          .post(`/api/v1/organizations/${o}/memberships`)
          .set(auth(superAdmin))
          .send({ phone, roles })
          .expect(201)
      ).body.id as string;
    fleet = await createOrg('E2E Realtime Fleet', 'FLEET_PARTNER');
    const [ownerPhone, driverPhone] = [newPhone(), newPhone()];
    await addMember(fleet, ownerPhone, ['FLEET_OWNER']);
    driverMembership = await addMember(fleet, driverPhone, ['DRIVER_EMT']);
    fleetOwner = await login(ownerPhone);
    driver = await login(driverPhone);

    await db.query(
      `INSERT INTO partner_profiles (organization_id, legal_name, registered_address, operating_city, compliance_status)
       VALUES ($1, 'E2E Realtime Fleet Pvt Ltd', 'Hyderabad', 'Hyderabad', 'APPROVED')`,
      [fleet],
    );
    [{ id: vehicleId }] = await db.query<{ id: string }[]>(
      `INSERT INTO vehicles (organization_id, registration_number, service_category_code, compliance_status)
       VALUES ($1, $2, 'BLS', 'APPROVED') RETURNING id`,
      [fleet, `TS${randomInt(10, 99)}RT${randomInt(1000, 9999)}`],
    );
    await db.query(
      `INSERT INTO crew_compliance (membership_id, organization_id, compliance_status) VALUES ($1, $2, 'APPROVED')`,
      [driverMembership, fleet],
    );
    for (const t of await db.query<{ code: string; subject_type: string }[]>(
      'SELECT code, subject_type FROM document_types WHERE is_required',
    )) {
      const subject =
        t.subject_type === 'VEHICLE'
          ? vehicleId
          : t.subject_type === 'CREW'
            ? driverMembership
            : fleet;
      await db.query(
        `INSERT INTO compliance_documents (organization_id, subject_type, subject_id, document_type_code, document_number,
           expiry_date, verification_status, verified_at) VALUES ($1, $2, $3, $4, $5, $6, 'VERIFIED', now())`,
        [
          fleet,
          t.subject_type,
          subject,
          t.code,
          `E2E-${randomInt(1e6, 9e6)}`,
          addDays(today(), 365),
        ],
      );
    }
    await db.query(
      `INSERT INTO vehicle_equipment (vehicle_id, equipment_item_id, is_present, recorded_at)
       SELECT $1, equipment_item_id, true, now() FROM service_category_equipment WHERE service_category_code = 'BLS'`,
      [vehicleId],
    );
    await http().post(driverPath('/shift')).set(auth(driver)).send({ vehicleId }).expect(201);
  });

  afterAll(async () => {
    for (const s of sockets) s.close();
    if (db && fleet)
      await db.query(
        `UPDATE vehicle_availability SET status = 'OFFLINE' WHERE organization_id = $1`,
        [fleet],
      );
    await app?.close();
  });

  const beat = (lat: number) =>
    http()
      .post(driverPath('/location'))
      .set(auth(driver))
      .send({ lat, lng: 78.4867, accuracyM: 5, recordedAt: new Date().toISOString() })
      .expect(200);
  const status = (bookingId: string, to: string) =>
    http()
      .post(driverPath(`/bookings/${bookingId}/status`))
      .set(auth(driver))
      .send({ status: to })
      .expect(200);

  describe('socket authentication', () => {
    it('rejects missing, malformed and revoked tokens', async () => {
      expect((await connect(undefined)).accepted).toBe(false);
      expect((await connect('not-a-token')).accepted).toBe(false);

      const victim = await login(newPhone());
      expect((await connect(victim.accessToken)).accepted).toBe(true);
      await http().post('/api/v1/auth/logout').set(auth(victim)).expect(204);
      expect((await connect(victim.accessToken)).accepted).toBe(false);
    });
  });

  describe('booking lifecycle: notifications and live updates', () => {
    let bookingId: string;
    let patientSocket: Socket;
    let dispatchSocket: Socket;
    let driverSocket: Socket;
    const patientStatuses: { status: string; displayStatus: string }[] = [];
    const dispatchPositions: { vehicleId: string }[] = [];
    const bookingLocations: { lat: number }[] = [];

    it('delivers a new offer to the driver in real time', async () => {
      driverSocket = (await connect(driver.accessToken)).socket;
      expect((await subscribe(driverSocket, { channel: 'driver', organizationId: fleet })).ok).toBe(
        true,
      );
      dispatchSocket = (await connect(dispatcher.accessToken)).socket;
      expect((await subscribe(dispatchSocket, { channel: 'dispatch' })).ok).toBe(true);
      dispatchSocket.on('vehicle.position', (p: { vehicleId: string }) =>
        dispatchPositions.push(p),
      );

      await beat(17.39);
      const offerNew = waitFor<{ bookingReference: string }>(driverSocket, 'offer.new');
      const res = await http()
        .post('/api/v1/bookings')
        .set(auth(patient))
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .send({
          serviceCategory: 'BLS',
          pickup: PICKUP,
          destination: DESTINATION,
          contactPhone: PATIENT_PHONE,
          patientName: PATIENT_NAME,
          notes: 'Wheelchair at the gate',
        })
        .expect(201);
      bookingId = res.body.id as string;

      patientSocket = (await connect(patient.accessToken)).socket;
      expect((await subscribe(patientSocket, { channel: 'booking', bookingId })).ok).toBe(true);
      patientSocket.on('booking.status', (s: { status: string; displayStatus: string }) =>
        patientStatuses.push(s),
      );
      patientSocket.on('vehicle.location', (l: { lat: number }) => bookingLocations.push(l));

      await process_();
      expect((await offerNew).bookingReference).toBe(res.body.reference);
    });

    it('creates booking and offer messages exactly once, even when processing repeats', async () => {
      await process_();
      await process_();
      expect(await events(patient, bookingId)).toEqual(['BOOKING_CONFIRMED']);
      const driverEvents = await events(driver, bookingId);
      expect(driverEvents).toEqual(['OFFER_RECEIVED']);
      const sms = await db.query<{ n: string }[]>(
        `SELECT count(*)::text AS n FROM notifications WHERE booking_id = $1 AND channel = 'SMS'`,
        [bookingId],
      );
      expect(Number(sms[0].n)).toBe(1);
    });

    it('streams status and vehicle positions through acceptance, arrival and the trip', async () => {
      const offer = (await http().get(driverPath('/offers/current')).set(auth(driver)).expect(200))
        .body.offer as { id: string };
      await http()
        .post(driverPath(`/offers/${offer.id}/accept`))
        .set(auth(driver))
        .expect(200);
      await status(bookingId, 'EN_ROUTE');
      await status(bookingId, 'ARRIVED');
      await beat(17.395);
      await status(bookingId, 'ON_TRIP');
      await beat(17.42);
      await process_();
      await sleep(300);

      expect(patientStatuses.map((s) => s.displayStatus)).toEqual(
        expect.arrayContaining(['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'ON_TRIP']),
      );
      expect(bookingLocations.map((l) => l.lat)).toEqual(expect.arrayContaining([17.395, 17.42]));
      expect(dispatchPositions.length).toBeGreaterThanOrEqual(3);
      expect(dispatchPositions.every((p) => p.vehicleId === vehicleId)).toBe(true);

      const patientEvents = await events(patient, bookingId);
      expect(patientEvents).toEqual(
        expect.arrayContaining([
          'BOOKING_CONFIRMED',
          'AMBULANCE_ASSIGNED',
          'AMBULANCE_ARRIVED',
          'TRIP_STARTED',
        ]),
      );
      const sms = await db.query<{ body: string }[]>(
        `SELECT body FROM notifications WHERE booking_id = $1 AND channel = 'SMS' AND event_code = 'AMBULANCE_ASSIGNED'`,
        [bookingId],
      );
      expect(sms[0].body).toMatch(/TS\d{2}RT\d{4}/);
    });

    it('stops location sharing at completion', async () => {
      await beat(17.43);
      await status(bookingId, 'AT_DESTINATION');
      await status(bookingId, 'COMPLETED');
      await process_();
      const before = bookingLocations.length;
      await beat(17.45); // after completion: still a dispatch position, never a booking location
      await sleep(400);
      expect(bookingLocations.length).toBe(before);
      expect(patientStatuses.at(-1)?.displayStatus).toBe('COMPLETED');
      expect(await events(patient, bookingId)).toContain('TRIP_COMPLETED');
    });

    it('never puts the patient name, phone number or notes into any message', async () => {
      const rows = await db.query<Record<string, unknown>[]>(
        'SELECT title, body, last_error FROM notifications WHERE booking_id = $1',
        [bookingId],
      );
      expect(rows.length).toBeGreaterThan(5);
      const dump = JSON.stringify(rows);
      for (const secret of [PATIENT_NAME, PATIENT_PHONE, 'Wheelchair', PICKUP.address]) {
        expect(dump).not.toContain(secret);
      }
    });

    it('lets people read, count and mark their own notifications only', async () => {
      const before = await inbox(patient);
      expect(before.unread).toBeGreaterThan(0);
      const first = before.items[0];
      await http().post(`/api/v1/notifications/${first.id}/read`).set(auth(patient)).expect(204);
      await http()
        .post(`/api/v1/notifications/${first.id}/read`)
        .set(auth(otherPatient))
        .expect(404);
      expect((await inbox(patient)).unread).toBe(before.unread - 1);
      await http().post('/api/v1/notifications/read-all').set(auth(patient)).expect(200);
      expect((await inbox(patient)).unread).toBe(0);
      expect((await inbox(otherPatient)).items).toEqual([]);
    });

    it('records the communication log and exposes it only to administrators', async () => {
      await http().get('/api/v1/admin/notifications').set(auth(patient)).expect(403);
      await http().get('/api/v1/admin/notifications').set(auth(dispatcher)).expect(403);
      const log = (
        await http()
          .get(`/api/v1/admin/notifications?bookingId=${bookingId}`)
          .set(auth(superAdmin))
          .expect(200)
      ).body as {
        channel: string;
        status: string;
        provider: string | null;
      }[];
      expect(
        log.some((n) => n.channel === 'SMS' && n.status === 'SENT' && n.provider === 'dev-outbox'),
      ).toBe(true);
      // Push is skipped until the driver/patient has registered a device.
      expect(log.some((n) => n.channel === 'PUSH' && n.status === 'SKIPPED')).toBe(true);
    });
  });

  describe('subscription authorisation', () => {
    let bookingId: string;

    beforeAll(async () => {
      await beat(17.39);
      bookingId = (
        await http()
          .post('/api/v1/bookings')
          .set(auth(patient))
          .set('Idempotency-Key', `e2e-${randomUUID()}`)
          .send({
            serviceCategory: 'BLS',
            pickup: PICKUP,
            destination: DESTINATION,
            contactPhone: PATIENT_PHONE,
          })
          .expect(201)
      ).body.id as string;
    });

    it("refuses another person's booking, other roles' rooms and malformed requests", async () => {
      const stranger = (await connect(otherPatient.accessToken)).socket;
      expect((await subscribe(stranger, { channel: 'booking', bookingId })).error).toBe(
        'Forbidden',
      );
      expect((await subscribe(stranger, { channel: 'dispatch' })).error).toBe('Forbidden');
      expect((await subscribe(stranger, { channel: 'driver', organizationId: fleet })).error).toBe(
        'Forbidden',
      );
      expect((await subscribe(stranger, { channel: 'booking', bookingId: 'not-a-uuid' })).ok).toBe(
        false,
      );
      expect((await subscribe(stranger, { channel: 'user:someone-else' })).ok).toBe(false);
      expect((await subscribe(stranger, null)).ok).toBe(false);
    });

    it('lets the owner, a dispatcher and nobody else (e.g. a fleet owner) join a booking', async () => {
      const owner = (await connect(patient.accessToken)).socket;
      const ops = (await connect(dispatcher.accessToken)).socket;
      const fleetOwnerSocket = (await connect(fleetOwner.accessToken)).socket;
      expect((await subscribe(owner, { channel: 'booking', bookingId })).ok).toBe(true);
      expect((await subscribe(ops, { channel: 'booking', bookingId })).ok).toBe(true);
      expect((await subscribe(fleetOwnerSocket, { channel: 'booking', bookingId })).error).toBe(
        'Forbidden',
      );
    });

    it("does not deliver other people's notifications to a user room", async () => {
      const stranger = (await connect(otherPatient.accessToken)).socket;
      const received = collect<unknown>(stranger, 'notification');
      await db.query(
        `UPDATE bookings SET status = 'CANCELLED', status_reason = 'e2e' WHERE id = $1`,
        [bookingId],
      );
      await process_();
      await sleep(300);
      expect(received).toEqual([]);
    });
  });

  describe('notification content, templates and preferences', () => {
    // The suite has one ambulance: earlier bookings must not hold its open offer.
    beforeEach(async () => {
      await db.query(`UPDATE dispatch_offers SET status = 'WITHDRAWN' WHERE status = 'OFFERED'`);
      await db.query(
        `UPDATE bookings SET status = 'FAILED', status_reason = 'e2e cleanup'
          WHERE status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED')`,
      );
      await db.query(`UPDATE vehicle_availability SET status = 'ONLINE' WHERE vehicle_id = $1`, [
        vehicleId,
      ]);
    });

    it('pushes in-app notifications live to the recipient', async () => {
      const socket = (await connect(patient.accessToken)).socket;
      const live = waitFor<Notification>(
        socket,
        'notification',
        (n) => n.event === 'BOOKING_CONFIRMED',
      );
      await beat(17.39);
      await http()
        .post('/api/v1/bookings')
        .set(auth(patient))
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .send({
          serviceCategory: 'BLS',
          pickup: PICKUP,
          destination: DESTINATION,
          contactPhone: PATIENT_PHONE,
        })
        .expect(201);
      await process_();
      expect((await live).title).toBe('Request received');
    });

    it('versions templates, validates placeholders and falls back to English', async () => {
      const path = '/api/v1/admin/notification-templates';
      const draft = {
        event: 'TRIP_COMPLETED',
        channel: 'IN_APP',
        language: 'te',
        title: 'ప్రయాణం పూర్తయింది',
        body: 'Booking {{reference}} complete (Telugu test text).',
      };
      await http().post(path).set(auth(patient)).send(draft).expect(403);
      // Personal data variables are never allowed.
      const bad = await http()
        .post(path)
        .set(auth(superAdmin))
        .send({ ...draft, body: 'Hello {{patientName}}' })
        .expect(400);
      expect(bad.body.details[0]).toMatch(/Unknown variable/);
      await http()
        .post(path)
        .set(auth(superAdmin))
        .send({ ...draft, channel: 'PUSH', title: undefined })
        .expect(400);

      const [{ max }] = await db.query<{ max: number }[]>(
        `SELECT COALESCE(max(version), 0) AS max FROM notification_templates
          WHERE event_code = 'TRIP_COMPLETED' AND channel = 'IN_APP' AND language = 'te'`,
      );
      const created = (await http().post(path).set(auth(superAdmin)).send(draft).expect(201))
        .body as { id: string; version: number };
      expect(created.version).toBe(Number(max) + 1); // versions only ever increase
      await http().post(`${path}/${created.id}/activate`).set(auth(superAdmin)).expect(200);
      await http().post(`${path}/${created.id}/activate`).set(auth(superAdmin)).expect(409);

      // A Telugu speaker gets the Telugu text; others keep English.
      const teluguUser = await login(newPhone());
      await http()
        .put('/api/v1/users/me/language')
        .set(auth(teluguUser))
        .send({ language: 'te' })
        .expect(204);
      await http()
        .put('/api/v1/users/me/language')
        .set(auth(teluguUser))
        .send({ language: 'xx' })
        .expect(400);
      await beat(17.39);
      const res = await http()
        .post('/api/v1/bookings')
        .set(auth(teluguUser))
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .send({
          serviceCategory: 'BLS',
          pickup: PICKUP,
          destination: DESTINATION,
          contactPhone: PATIENT_PHONE,
        })
        .expect(201);
      await process_();
      // BOOKING_CONFIRMED has no Telugu template: English fallback.
      const confirmed = (await inbox(teluguUser)).items.find(
        (n) => n.event === 'BOOKING_CONFIRMED',
      );
      expect(confirmed?.title).toBe('Request received');

      // Complete the trip for the Telugu user's booking to see the Telugu template.
      const offer = (await http().get(driverPath('/offers/current')).set(auth(driver)).expect(200))
        .body.offer as { id: string };
      await http()
        .post(driverPath(`/offers/${offer.id}/accept`))
        .set(auth(driver))
        .expect(200);
      for (const s of ['EN_ROUTE', 'ARRIVED', 'ON_TRIP', 'AT_DESTINATION', 'COMPLETED'])
        await status(res.body.id as string, s);
      await process_();
      const completed = (await inbox(teluguUser)).items.find((n) => n.event === 'TRIP_COMPLETED');
      expect(completed?.title).toBe('ప్రయాణం పూర్తయింది');
      expect(
        await db.query(
          `SELECT 1 FROM notification_templates WHERE event_code = 'TRIP_COMPLETED' AND channel = 'IN_APP' AND language = 'en' AND status = 'ACTIVE'`,
        ),
      ).toHaveLength(1);
    });

    it('registers devices and sends push to them', async () => {
      const token = `e2e-device-token-${randomUUID()}`;
      await http()
        .post('/api/v1/devices')
        .set(auth(driver))
        .send({ platform: 'ANDROID', token: 'short' })
        .expect(400);
      await http()
        .post('/api/v1/devices')
        .set(auth(driver))
        .send({ platform: 'ANDROID', token })
        .expect(204);
      await beat(17.39);
      const res = await http()
        .post('/api/v1/bookings')
        .set(auth(patient))
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .send({
          serviceCategory: 'BLS',
          pickup: PICKUP,
          destination: DESTINATION,
          contactPhone: PATIENT_PHONE,
        })
        .expect(201);
      await process_();
      const push = await db.query<{ status: string }[]>(
        `SELECT status FROM notifications WHERE booking_id = $1 AND channel = 'PUSH' AND event_code = 'OFFER_RECEIVED'`,
        [res.body.id],
      );
      expect(push).toEqual([{ status: 'SENT' }]);
      await http().delete('/api/v1/devices').set(auth(driver)).send({ token }).expect(204);
    });

    it('reminds fleet owners about documents expiring soon, once per lead time', async () => {
      await db.query(
        `UPDATE compliance_documents SET expiry_date = $2 WHERE subject_id = $1 AND document_type_code = 'VEHICLE_INSURANCE'`,
        [vehicleId, addDays(today(), 7)],
      );
      await http()
        .post('/api/v1/admin/notifications/process')
        .set(auth(superAdmin))
        .send({ includeReminders: true })
        .expect(200);
      await http()
        .post('/api/v1/admin/notifications/process')
        .set(auth(superAdmin))
        .send({ includeReminders: true })
        .expect(200);
      const reminders = (await inbox(fleetOwner)).items.filter(
        (n) => n.event === 'DOCUMENT_EXPIRING',
      );
      expect(reminders).toHaveLength(1);
      expect(reminders[0].body).toMatch(
        /Insurance for vehicle TS\d{2}RT\d{4} expires on .* \(7 days\)/,
      );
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
