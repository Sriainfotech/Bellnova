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
const newPhone = (): string => `+9194${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');

interface Tokens {
  accessToken: string;
}
interface Note {
  event: string;
  body: string;
  title: string | null;
}

const PICKUP = { lat: 17.385, lng: 78.4867, address: 'E2E incident pickup' };
const DESTINATION = { lat: 17.44, lng: 78.3489, address: 'E2E incident destination' };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PATIENT_NAME = 'Qwxyz Hiddenname';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SECRET_TEXT = 'The driver mentioned account 9988776655 and a private diagnosis';

describe('Incidents, escalation, complaints and feedback (e2e)', () => {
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

  let superAdmin: Tokens;
  let supervisorA: Tokens;
  let supervisorB: Tokens;
  let dispatcher: Tokens;
  let quality: Tokens;
  let patient: Tokens;
  let otherPatient: Tokens;
  let deskA: Tokens;
  let deskB: Tokens;
  let driver: Tokens;
  let otherDriver: Tokens;
  let fleetOwner: Tokens;
  let otherFleetOwner: Tokens;
  let fleet: string;
  let otherFleet: string;
  let hospitalA: string;
  let hospitalB: string;
  let vehicleId: string;
  let driverMembership: string;

  const driverPath = (path: string) => `/api/v1/organizations/${fleet}/driver${path}`;
  const process_ = () =>
    http().post('/api/v1/admin/notifications/process').set(auth(superAdmin)).send({}).expect(200);
  const inbox = async (t: Tokens): Promise<Note[]> =>
    (
      (await http().get('/api/v1/notifications?limit=100').set(auth(t)).expect(200)).body as {
        items: Note[];
      }
    ).items;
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

  /** Books, accepts and (optionally) completes a trip. */
  async function trip(
    opts: { token?: Tokens; path?: string; complete?: boolean; stopAfter?: string } = {},
  ): Promise<string> {
    await db.query(`UPDATE dispatch_offers SET status = 'WITHDRAWN' WHERE status = 'OFFERED'`);
    // The real system never gives one vehicle two active trips (a busy vehicle gets no offers),
    // so earlier tests' unfinished trips are closed before forcing the vehicle back online.
    await db.query(
      `UPDATE bookings SET status = 'CANCELLED', status_reason = 'e2e cleanup'
        WHERE assigned_vehicle_id = $1
          AND status IN ('ACCEPTED', 'EN_ROUTE', 'ARRIVED', 'ON_TRIP', 'AT_DESTINATION')`,
      [vehicleId],
    );
    await db.query(`UPDATE vehicle_availability SET status = 'ONLINE' WHERE vehicle_id = $1`, [
      vehicleId,
    ]);
    await beat(17.39);
    const res = await http()
      .post(opts.path ?? '/api/v1/bookings')
      .set(auth(opts.token ?? patient))
      .set('Idempotency-Key', `e2e-${randomUUID()}`)
      .send({
        serviceCategory: 'BLS',
        pickup: PICKUP,
        destination: DESTINATION,
        contactPhone: '+919900044455',
        patientName: PATIENT_NAME,
      })
      .expect(201);
    const offer = (await http().get(driverPath('/offers/current')).set(auth(driver)).expect(200))
      .body.offer as { id: string };
    await http()
      .post(driverPath(`/offers/${offer.id}/accept`))
      .set(auth(driver))
      .expect(200);
    const bookingId = res.body.id as string;
    if (opts.complete) {
      for (const s of ['EN_ROUTE', 'ARRIVED', 'ON_TRIP', 'AT_DESTINATION', 'COMPLETED'])
        await status(bookingId, s);
    } else if (opts.stopAfter) {
      for (const s of ['EN_ROUTE', 'ARRIVED', 'ON_TRIP']) {
        await status(bookingId, s);
        if (s === opts.stopAfter) break;
      }
    }
    return bookingId;
  }

  const report = (
    token: Tokens,
    body: Record<string, unknown>,
    path = `${driverPath('/incidents')}`,
  ) => http().post(path).set(auth(token)).send(body);

  beforeAll(async () => {
    app = await createTestApp();
    http = () => request(app.getHttpServer());
    db = app.get(DataSource);
    const memberships = app.get(MembershipsService);

    await db.query(`UPDATE vehicle_availability SET status = 'OFFLINE' WHERE status <> 'OFFLINE'`);
    await db.query(`UPDATE dispatch_offers SET status = 'WITHDRAWN' WHERE status = 'OFFERED'`);
    await db.query(
      `UPDATE bookings SET status = 'FAILED', status_reason = 'e2e cleanup' WHERE status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED')`,
    );
    await db.query(
      `UPDATE tariff_plans SET status = 'RETIRED', retired_at = now() WHERE status = 'ACTIVE'`,
    );
    // Earlier runs' incidents must not trigger overdue escalation inside this suite.
    await db.query(
      `UPDATE incidents SET status = 'CLOSED', closed_at = now() WHERE status <> 'CLOSED'`,
    );
    await db.query(`UPDATE complaints SET status = 'CLOSED' WHERE status <> 'CLOSED'`);

    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const [saPhone, supAPhone, supBPhone, dispPhone, qualPhone] = [
      newPhone(),
      newPhone(),
      newPhone(),
      newPhone(),
      newPhone(),
    ];
    await memberships.addMember(platform.id, saPhone, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, supAPhone, ['SHIFT_SUPERVISOR'], null);
    await memberships.addMember(platform.id, supBPhone, ['SHIFT_SUPERVISOR'], null);
    await memberships.addMember(platform.id, dispPhone, ['DISPATCHER'], null);
    await memberships.addMember(platform.id, qualPhone, ['COMPLIANCE_QUALITY'], null);
    superAdmin = await login(saPhone);
    supervisorA = await login(supAPhone);
    supervisorB = await login(supBPhone);
    dispatcher = await login(dispPhone);
    quality = await login(qualPhone);
    patient = await login(newPhone());
    otherPatient = await login(newPhone());

    const createOrg = async (name: string, type: string) =>
      (
        await http()
          .post('/api/v1/organizations')
          .set(auth(superAdmin))
          .send({ name, type, reason: 'E2E: set-up of a test organisation' })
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
    fleet = await createOrg('E2E Incident Fleet', 'FLEET_PARTNER');
    otherFleet = await createOrg('E2E Other Incident Fleet', 'FLEET_PARTNER');
    hospitalA = await createOrg('E2E Incident Hospital A', 'HOSPITAL');
    hospitalB = await createOrg('E2E Incident Hospital B', 'HOSPITAL');
    const [ownerPhone, otherOwnerPhone, driverPhone, otherDriverPhone, deskAPhone, deskBPhone] = [
      newPhone(),
      newPhone(),
      newPhone(),
      newPhone(),
      newPhone(),
      newPhone(),
    ];
    await addMember(fleet, ownerPhone, ['FLEET_OWNER']);
    await addMember(otherFleet, otherOwnerPhone, ['FLEET_OWNER']);
    driverMembership = await addMember(fleet, driverPhone, ['DRIVER_EMT']);
    await addMember(otherFleet, otherDriverPhone, ['DRIVER_EMT']);
    await addMember(hospitalA, deskAPhone, ['HOSPITAL_DESK_AGENT']);
    await addMember(hospitalB, deskBPhone, ['HOSPITAL_DESK_AGENT']);
    fleetOwner = await login(ownerPhone);
    otherFleetOwner = await login(otherOwnerPhone);
    driver = await login(driverPhone);
    otherDriver = await login(otherDriverPhone);
    deskA = await login(deskAPhone);
    deskB = await login(deskBPhone);

    await db.query(
      `INSERT INTO partner_profiles (organization_id, legal_name, registered_address, operating_city, compliance_status)
       VALUES ($1, 'E2E Incident Fleet Pvt Ltd', 'Hyderabad', 'Hyderabad', 'APPROVED')`,
      [fleet],
    );
    [{ id: vehicleId }] = await db.query<{ id: string }[]>(
      `INSERT INTO vehicles (organization_id, registration_number, service_category_code, compliance_status)
       VALUES ($1, $2, 'BLS', 'APPROVED') RETURNING id`,
      [fleet, `TS${randomInt(10, 99)}IN${randomInt(1000, 9999)}`],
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
    // Skip everything recorded before this run, so alerts left unprocessed by earlier runs
    // are not delivered to this run's (new) supervisors.
    await db.query(
      `UPDATE event_cursors SET last_id = (SELECT COALESCE(max(sequence), 0) FROM audit_logs)
        WHERE name = 'audit_logs'`,
    );
    await db.query(
      `UPDATE event_cursors SET last_id = (SELECT COALESCE(max(id), 0) FROM booking_status_history)
        WHERE name = 'booking_status_history'`,
    );
  });

  afterAll(async () => {
    if (db && fleet)
      await db.query(
        `UPDATE vehicle_availability SET status = 'OFFLINE' WHERE organization_id = $1`,
        [fleet],
      );
    await app?.close();
  });

  describe('reporting', () => {
    it('lists the incident categories for every app', async () => {
      const res = await http().get('/api/v1/incident-categories').set(auth(patient)).expect(200);
      expect((res.body as { code: string }[]).map((c) => c.code)).toEqual(
        expect.arrayContaining([
          'BREAKDOWN',
          'ACCIDENT',
          'SAFETY_THREAT',
          'CLINICAL_CONCERN',
          'LATE_ARRIVAL',
        ]),
      );
      await http().get('/api/v1/incident-categories').expect(401);
    });

    it('lets a crew member report in one step, with the vehicle taken from their shift', async () => {
      const res = await report(driver, {
        category: 'BREAKDOWN',
        severity: 'LOW',
        description: 'Flat tyre',
      }).expect(201);
      expect(res.body).toMatchObject({
        category: 'BREAKDOWN',
        severity: 'LOW',
        status: 'OPEN',
        escalationLevel: 1,
      });
      expect(res.body.reference).toMatch(/^IN[0-9A-HJKMNP-TV-Z]{8}$/);
      const [row] = await db.query<{ vehicle_id: string; organization_id: string }[]>(
        'SELECT vehicle_id, organization_id FROM incidents WHERE id = $1',
        [res.body.id],
      );
      expect(row).toEqual({ vehicle_id: vehicleId, organization_id: fleet });
    });

    it('validates category and severity, and rejects non-crew', async () => {
      await report(driver, { category: 'NOT_A_CATEGORY', severity: 'LOW' }).expect(400);
      await report(driver, { category: 'BREAKDOWN', severity: 'EXTREME' }).expect(400);
      await report(patient, { category: 'BREAKDOWN', severity: 'LOW' }).expect(403);
      await report(fleetOwner, { category: 'BREAKDOWN', severity: 'LOW' }).expect(403);
    });

    it("never links another driver's booking", async () => {
      const bookingId = await trip();
      await report(
        otherDriver,
        { category: 'ACCIDENT', severity: 'HIGH', bookingId },
        `/api/v1/organizations/${otherFleet}/driver/incidents`,
      ).expect(404);
      const mine = await report(driver, {
        category: 'CLINICAL_CONCERN',
        severity: 'LOW',
        bookingId,
      }).expect(201);
      expect(mine.body.id).toEqual(expect.any(String));
      await status(bookingId, 'EN_ROUTE');
    });
  });

  describe('supervisor alerts', () => {
    it('alerts every supervisor exactly once for CRITICAL and HIGH, and nobody for LOW or MEDIUM', async () => {
      await report(driver, {
        category: 'EQUIPMENT_FAILURE',
        severity: 'MEDIUM',
        description: SECRET_TEXT,
      }).expect(201);
      const critical = (
        await report(driver, {
          category: 'ACCIDENT',
          severity: 'CRITICAL',
          description: SECRET_TEXT,
          peopleInvolved: 'Two bystanders',
        }).expect(201)
      ).body as { id: string; reference: string };
      const high = (await report(driver, { category: 'BREAKDOWN', severity: 'HIGH' }).expect(201))
        .body as { reference: string };
      await process_();
      await process_();

      for (const supervisor of [supervisorA, supervisorB]) {
        const alerts = (await inbox(supervisor)).filter((n) => n.event === 'INCIDENT_ALERT');
        expect(alerts.map((a) => a.body).join(' ')).toContain(critical.reference);
        expect(alerts.map((a) => a.body).join(' ')).toContain(high.reference);
        expect(alerts).toHaveLength(2);
      }
      for (const other of [dispatcher, quality, driver, patient]) {
        expect((await inbox(other)).filter((n) => n.event === 'INCIDENT_ALERT')).toEqual([]);
      }
      // Every ACTIVE supervisor is alerted, including those left over from earlier runs in the
      // shared test database, so only this run's two supervisors are counted.
      const ids = await Promise.all(
        [supervisorA, supervisorB].map(
          async (t) =>
            (await http().get('/api/v1/users/me').set(auth(t)).expect(200)).body.id as string,
        ),
      );
      const sms = await db.query<{ n: string }[]>(
        `SELECT count(*)::text AS n FROM notifications
          WHERE event_code = 'INCIDENT_ALERT' AND channel = 'SMS'
            AND body LIKE '%' || $1 || '%' AND recipient_user_id = ANY($2::uuid[])`,
        [critical.reference, ids],
      );
      expect(Number(sms[0].n)).toBe(2);
    });

    it('never puts descriptions, names or phone numbers into an alert', async () => {
      const rows = await db.query<Record<string, unknown>[]>(
        `SELECT title, body FROM notifications WHERE event_code IN ('INCIDENT_ALERT', 'INCIDENT_ESCALATED', 'COMPLAINT_RECEIVED', 'LOW_RATING_ALERT')`,
      );
      expect(rows.length).toBeGreaterThan(2);
      const dump = JSON.stringify(rows);
      for (const secret of [
        SECRET_TEXT,
        '9988776655',
        'diagnosis',
        PATIENT_NAME,
        '+919900044455',
        'Two bystanders',
      ]) {
        expect(dump).not.toContain(secret);
      }
      const audit = JSON.stringify(
        await db.query(`SELECT metadata, reason FROM audit_logs WHERE action LIKE 'incident.%'`),
      );
      expect(audit).not.toContain(SECRET_TEXT);
    });

    it('alerts when a lower severity is raised to HIGH', async () => {
      const incident = (await report(driver, { category: 'CONDUCT', severity: 'LOW' }).expect(201))
        .body as { id: string; reference: string };
      await process_();
      const before = (await inbox(supervisorA)).filter((n) =>
        n.body.includes(incident.reference),
      ).length;
      expect(before).toBe(0);
      await http()
        .post(`/api/v1/incidents/${incident.id}/severity`)
        .set(auth(dispatcher))
        .send({ severity: 'HIGH' })
        .expect(400); // reason required
      await http()
        .post(`/api/v1/incidents/${incident.id}/severity`)
        .set(auth(dispatcher))
        .send({ severity: 'HIGH', reason: 'Escalated after phone call' })
        .expect(200);
      await process_();
      expect(
        (await inbox(supervisorA)).filter((n) => n.body.includes(incident.reference)),
      ).toHaveLength(1);
      await http()
        .post(`/api/v1/incidents/${incident.id}/severity`)
        .set(auth(dispatcher))
        .send({ severity: 'HIGH', reason: 'again' })
        .expect(409);
    });
  });

  describe('handling and lifecycle', () => {
    let id: string;

    it('lets command staff report on behalf of a crew and see everything about it', async () => {
      const res = await http()
        .post('/api/v1/incidents')
        .set(auth(dispatcher))
        .send({
          category: 'LATE_ARRIVAL',
          severity: 'MEDIUM',
          vehicleId,
          description: 'Reported by phone',
        })
        .expect(201);
      id = res.body.id as string;
      await http()
        .post('/api/v1/incidents')
        .set(auth(quality))
        .send({ category: 'OTHER', severity: 'LOW' })
        .expect(403);
      await http()
        .post('/api/v1/incidents')
        .set(auth(patient))
        .send({ category: 'OTHER', severity: 'LOW' })
        .expect(403);

      const listRes = await http().get('/api/v1/incidents').set(auth(quality)).expect(200);
      createContractValidator(app).assertResponse('get', '/api/v1/incidents', 200, listRes.body);
      expect((listRes.body as { id: string }[]).some((i) => i.id === id)).toBe(true);

      const detail = (await http().get(`/api/v1/incidents/${id}`).set(auth(quality)).expect(200))
        .body;
      expect(detail).toMatchObject({
        status: 'OPEN',
        source: 'COMMAND',
        organizationId: fleet,
        vehicleId,
      });
      expect(detail.timeline[0].type).toBe('REPORTED');
    });

    it('enforces the lifecycle, the resolution note and supervisor-only closing', async () => {
      const act = (token: Tokens, path: string, body: Record<string, unknown> = {}) =>
        http().post(`/api/v1/incidents/${id}/${path}`).set(auth(token)).send(body);
      await act(dispatcher, 'status', { status: 'RESOLVED', note: 'too early' }).expect(409); // not acknowledged
      await act(dispatcher, 'close').expect(403);
      await act(dispatcher, 'acknowledge').expect(200);
      await act(dispatcher, 'acknowledge').expect(409);
      await act(dispatcher, 'notes', { note: 'Crew contacted; tyre being changed' }).expect(200);
      await act(dispatcher, 'status', { status: 'RESOLVED' }).expect(400); // note required
      await act(dispatcher, 'status', {
        status: 'RESOLVED',
        note: 'Tyre replaced; vehicle back in service',
      }).expect(200);
      await act(dispatcher, 'close').expect(403);
      await act(supervisorA, 'close').expect(200);
      await act(supervisorA, 'notes', { note: 'late note' }).expect(409); // closed
      await act(supervisorA, 'close').expect(409);

      const timeline = (
        (await http().get(`/api/v1/incidents/${id}`).set(auth(supervisorA)).expect(200)).body
          .timeline as { type: string }[]
      ).map((t) => t.type);
      expect(timeline).toEqual(['REPORTED', 'ACKNOWLEDGED', 'NOTE', 'RESOLVED', 'CLOSED']);
      await expect(
        db.query(`UPDATE incident_events SET note = 'edited' WHERE incident_id = $1`, [id]),
      ).rejects.toThrow(/append-only/);
    });

    it('can reopen a resolved incident', async () => {
      const incident = (
        await http()
          .post('/api/v1/incidents')
          .set(auth(dispatcher))
          .send({ category: 'OTHER', severity: 'LOW' })
          .expect(201)
      ).body as { id: string };
      const act = (path: string, body: Record<string, unknown> = {}) =>
        http().post(`/api/v1/incidents/${incident.id}/${path}`).set(auth(dispatcher)).send(body);
      await act('acknowledge').expect(200);
      await act('status', { status: 'RESOLVED', note: 'Resolved' }).expect(200);
      await act('status', { status: 'INVESTIGATING', note: 'Reopened' }).expect(200);
    });
  });

  describe('automatic escalation', () => {
    it('escalates an unacknowledged CRITICAL incident when overdue, but not once acknowledged', async () => {
      const overdue = (
        await report(driver, { category: 'SAFETY_THREAT', severity: 'CRITICAL' }).expect(201)
      ).body as { id: string; reference: string };
      const handled = (
        await report(driver, { category: 'ACCIDENT', severity: 'CRITICAL' }).expect(201)
      ).body as { id: string };
      await http()
        .post(`/api/v1/incidents/${handled.id}/acknowledge`)
        .set(auth(supervisorA))
        .expect(200);
      await db.query(
        `UPDATE incidents SET created_at = now() - interval '1 hour' WHERE id = ANY($1::uuid[])`,
        [[overdue.id, handled.id]],
      );

      await http().post('/api/v1/incidents/escalation/run').set(auth(patient)).expect(403);
      const run = await http()
        .post('/api/v1/incidents/escalation/run')
        .set(auth(dispatcher))
        .expect(200);
      expect(run.body.escalated).toEqual(
        expect.arrayContaining([{ reference: overdue.reference, level: 2 }]),
      );
      expect((run.body.escalated as unknown[]).length).toBe(1); // the acknowledged one is left alone

      await process_();
      const escalations = (await inbox(supervisorA)).filter(
        (n) => n.event === 'INCIDENT_ESCALATED',
      );
      expect(escalations).toHaveLength(1);
      expect(escalations[0].body).toContain(overdue.reference);

      // Not due again until another full deadline has passed; the level never exceeds 3.
      expect(
        (await http().post('/api/v1/incidents/escalation/run').set(auth(dispatcher)).expect(200))
          .body.escalated,
      ).toEqual([]);
      await db.query(
        `UPDATE incidents SET last_escalated_at = now() - interval '1 hour' WHERE id = $1`,
        [overdue.id],
      );
      expect(
        (await http().post('/api/v1/incidents/escalation/run').set(auth(dispatcher)).expect(200))
          .body.escalated,
      ).toEqual([{ reference: overdue.reference, level: 3 }]);
      await db.query(
        `UPDATE incidents SET last_escalated_at = now() - interval '1 hour' WHERE id = $1`,
        [overdue.id],
      );
      expect(
        (await http().post('/api/v1/incidents/escalation/run').set(auth(dispatcher)).expect(200))
          .body.escalated,
      ).toEqual([]);
    });
  });

  describe('evidence and visibility', () => {
    let id: string;

    it('accepts only real PDF, JPEG or PNG attachments from the reporter', async () => {
      id = (
        (await report(driver, { category: 'ACCIDENT', severity: 'LOW' }).expect(201)).body as {
          id: string;
        }
      ).id;
      const path = `${driverPath('/incidents')}/${id}/attachments`;
      await http()
        .post(path)
        .set(auth(driver))
        .attach('file', Buffer.from('<html>x</html>'), 'photo.jpg')
        .expect(415);
      const ok = await http()
        .post(path)
        .set(auth(driver))
        .attach('file', PDF, 'scene.pdf')
        .expect(201);
      expect(ok.body.contentType).toBe('application/pdf');
      // Another crew member cannot attach to this incident.
      await http()
        .post(`/api/v1/organizations/${otherFleet}/driver/incidents/${id}/attachments`)
        .set(auth(otherDriver))
        .attach('file', PDF, 'x.pdf')
        .expect(404);
    });

    it('lets authorised staff download evidence (audited) and nobody else', async () => {
      const detail = (await http().get(`/api/v1/incidents/${id}`).set(auth(quality)).expect(200))
        .body as { attachments: { id: string }[] };
      const fileId = detail.attachments[0].id;
      const path = `/api/v1/incidents/${id}/attachments/${fileId}`;
      const res = await http()
        .get(path)
        .set(auth(quality))
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(Buffer.compare(res.body as Buffer, PDF)).toBe(0);
      expect(res.headers['cache-control']).toBe('no-store');
      for (const outsider of [patient, driver, fleetOwner, deskA])
        await http().get(path).set(auth(outsider)).expect(403);
      const [{ n }] = await db.query<{ n: string }[]>(
        `SELECT count(*)::text AS n FROM audit_logs WHERE action = 'incident.attachment_downloaded' AND entity_id = $1`,
        [id],
      );
      expect(Number(n)).toBe(1);
    });

    it('shows a fleet owner only the incidents of its own partner', async () => {
      const own = (
        await http()
          .get(`/api/v1/organizations/${fleet}/incidents`)
          .set(auth(fleetOwner))
          .expect(200)
      ).body as { organizationId: string }[];
      expect(own.length).toBeGreaterThan(3);
      expect(own.every((i) => i.organizationId === fleet)).toBe(true);
      await http()
        .get(`/api/v1/organizations/${fleet}/incidents`)
        .set(auth(otherFleetOwner))
        .expect(403);
      await http().get(`/api/v1/organizations/${fleet}/incidents`).set(auth(driver)).expect(403);
      expect(
        (
          await http()
            .get(`/api/v1/organizations/${otherFleet}/incidents`)
            .set(auth(otherFleetOwner))
            .expect(200)
        ).body,
      ).toEqual([]);
      await http()
        .get(`/api/v1/organizations/${fleet}/incidents`)
        .set(auth(supervisorA))
        .expect(200); // platform override (audited)
    });

    it('links trip evidence to an incident for a booking', async () => {
      const bookingId = await trip({ stopAfter: 'ON_TRIP' });
      await beat(17.4);
      const incident = (
        await http()
          .post('/api/v1/incidents')
          .set(auth(supervisorA))
          .send({ category: 'BREAKDOWN', severity: 'LOW', bookingId })
          .expect(201)
      ).body as { id: string };
      const detail = (
        await http().get(`/api/v1/incidents/${incident.id}`).set(auth(supervisorA)).expect(200)
      ).body as { trip: { statusTimeline: { status: string }[]; gpsFixCount: number } };
      expect(detail.trip.statusTimeline.map((s) => s.status)).toEqual(
        expect.arrayContaining(['ACCEPTED', 'EN_ROUTE', 'ARRIVED', 'ON_TRIP']),
      );
      expect(detail.trip.gpsFixCount).toBeGreaterThanOrEqual(1);
    });
  });

  describe('complaints', () => {
    let bookingId: string;
    let hospitalBooking: string;
    let complaintId: string;

    it('lets a patient complain about their own booking only', async () => {
      bookingId = await trip({ complete: true });
      const res = await http()
        .post(`/api/v1/bookings/${bookingId}/complaints`)
        .set(auth(patient))
        .send({ category: 'SERVICE_DELAY', description: SECRET_TEXT })
        .expect(201);
      complaintId = res.body.id as string;
      expect(res.body.reference).toMatch(/^CP[0-9A-HJKMNP-TV-Z]{8}$/);
      await http()
        .post(`/api/v1/bookings/${bookingId}/complaints`)
        .set(auth(otherPatient))
        .send({ category: 'OTHER', description: 'x' })
        .expect(404);
      await http()
        .post(`/api/v1/bookings/${bookingId}/complaints`)
        .set(auth(patient))
        .send({ category: 'NOT_A_CATEGORY', description: 'x' })
        .expect(400);
      await http()
        .post(`/api/v1/bookings/${bookingId}/complaints`)
        .set(auth(patient))
        .send({ category: 'OTHER', description: 'x'.repeat(2001) })
        .expect(400);
      for (let i = 0; i < 4; i += 1)
        await http()
          .post(`/api/v1/bookings/${bookingId}/complaints`)
          .set(auth(patient))
          .send({ category: 'OTHER', description: `more ${i}` })
          .expect(201);
      await http()
        .post(`/api/v1/bookings/${bookingId}/complaints`)
        .set(auth(patient))
        .send({ category: 'OTHER', description: 'too many' })
        .expect(409);
    });

    it('keeps hospital complaints inside the hospital', async () => {
      hospitalBooking = await trip({
        token: deskA,
        path: `/api/v1/organizations/${hospitalA}/bookings`,
        complete: true,
      });
      await http()
        .post(`/api/v1/organizations/${hospitalB}/bookings/${hospitalBooking}/complaints`)
        .set(auth(deskB))
        .send({ category: 'BILLING', description: 'x' })
        .expect(404);
      await http()
        .post(`/api/v1/organizations/${hospitalA}/bookings/${hospitalBooking}/complaints`)
        .set(auth(deskB))
        .send({ category: 'BILLING', description: 'x' })
        .expect(403);
      await http()
        .post(`/api/v1/organizations/${hospitalA}/bookings/${hospitalBooking}/complaints`)
        .set(auth(deskA))
        .send({ category: 'BILLING', description: 'Invoice looks wrong' })
        .expect(201);
      expect(
        (
          await http()
            .get(`/api/v1/organizations/${hospitalA}/bookings/${hospitalBooking}/complaints`)
            .set(auth(deskA))
            .expect(200)
        ).body,
      ).toHaveLength(1);
    });

    it('limits staff access and audits every view of complaint text', async () => {
      for (const outsider of [patient, dispatcher, fleetOwner, driver])
        await http().get('/api/v1/complaints').set(auth(outsider)).expect(403);
      const queueRes = await http()
        .get('/api/v1/complaints?status=OPEN')
        .set(auth(quality))
        .expect(200);
      createContractValidator(app).assertResponse('get', '/api/v1/complaints', 200, queueRes.body);
      const queue = queueRes.body as { id: string; bookingReference: string }[];
      expect(queue.some((c) => c.id === complaintId)).toBe(true);

      const detail = (
        await http().get(`/api/v1/complaints/${complaintId}`).set(auth(supervisorA)).expect(200)
      ).body;
      expect(detail.description).toBe(SECRET_TEXT);
      expect(detail.booking.status).toBe('COMPLETED');
      const [{ n }] = await db.query<{ n: string }[]>(
        `SELECT count(*)::text AS n FROM audit_logs WHERE action = 'complaint.viewed' AND entity_id = $1`,
        [complaintId],
      );
      expect(Number(n)).toBe(1);
      expect(
        JSON.stringify(
          await db.query(`SELECT metadata FROM audit_logs WHERE action = 'complaint.created'`),
        ),
      ).not.toContain(SECRET_TEXT);
    });

    it('notifies supervisors of new complaints and lets staff resolve them with a note the patient can read', async () => {
      await process_();
      expect(
        (await inbox(supervisorA)).filter((n) => n.event === 'COMPLAINT_RECEIVED').length,
      ).toBeGreaterThan(0);

      await http()
        .post(`/api/v1/complaints/${complaintId}/resolve`)
        .set(auth(quality))
        .send({})
        .expect(400);
      await http().post(`/api/v1/complaints/${complaintId}/close`).set(auth(quality)).expect(409); // not resolved yet
      const claimed = await http()
        .post(`/api/v1/complaints/${complaintId}/claim`)
        .set(auth(quality))
        .expect(200);
      expect(claimed.body.status).toBe('IN_REVIEW');
      await http().post(`/api/v1/complaints/${complaintId}/claim`).set(auth(quality)).expect(409);
      await http()
        .post(`/api/v1/complaints/${complaintId}/resolve`)
        .set(auth(quality))
        .send({ resolution: 'We apologise; the partner has been coached.' })
        .expect(200);

      const mine = (
        await http().get(`/api/v1/bookings/${bookingId}/complaints`).set(auth(patient)).expect(200)
      ).body as { id: string; status: string; resolutionNote: string | null }[];
      expect(mine.find((c) => c.id === complaintId)).toMatchObject({
        status: 'RESOLVED',
        resolutionNote: 'We apologise; the partner has been coached.',
      });
      await http().post(`/api/v1/complaints/${complaintId}/close`).set(auth(quality)).expect(200);
    });
  });

  describe('feedback and the escalation board', () => {
    let completed: string;
    let failedBooking: string;

    it('accepts one rating from 1 to 5, for completed trips only', async () => {
      const running = await trip({ stopAfter: 'ARRIVED' });
      await http()
        .post(`/api/v1/bookings/${running}/feedback`)
        .set(auth(patient))
        .send({ rating: 5 })
        .expect(409);
      for (const s of ['ON_TRIP', 'AT_DESTINATION', 'COMPLETED']) await status(running, s);

      completed = running;
      for (const bad of [0, 6, 2.5, 'five'])
        await http()
          .post(`/api/v1/bookings/${completed}/feedback`)
          .set(auth(patient))
          .send({ rating: bad })
          .expect(400);
      await http()
        .post(`/api/v1/bookings/${completed}/feedback`)
        .set(auth(otherPatient))
        .send({ rating: 5 })
        .expect(404);
      await http()
        .post(`/api/v1/bookings/${completed}/feedback`)
        .set(auth(patient))
        .send({ rating: 1, comment: 'Very late' })
        .expect(201);
      await http()
        .post(`/api/v1/bookings/${completed}/feedback`)
        .set(auth(patient))
        .send({ rating: 5 })
        .expect(409);
      expect(
        (await http().get(`/api/v1/bookings/${completed}/feedback`).set(auth(patient)).expect(200))
          .body.feedback,
      ).toMatchObject({ rating: 1, comment: 'Very late' });
    });

    it('alerts supervisors to a low rating but not to a good one', async () => {
      const good = await trip({ complete: true });
      await http()
        .post(`/api/v1/bookings/${good}/feedback`)
        .set(auth(patient))
        .send({ rating: 5 })
        .expect(201);
      await process_();
      const lows = (await inbox(supervisorB)).filter((n) => n.event === 'LOW_RATING_ALERT');
      expect(lows).toHaveLength(1);
      expect(lows[0].body).toMatch(/rated 1 out of 5/);
    });

    it('lets a hospital rate its own completed booking', async () => {
      const own = await trip({
        token: deskA,
        path: `/api/v1/organizations/${hospitalA}/bookings`,
        complete: true,
      });
      await http()
        .post(`/api/v1/organizations/${hospitalA}/bookings/${own}/feedback`)
        .set(auth(deskA))
        .send({ rating: 4 })
        .expect(201);
      await http()
        .post(`/api/v1/organizations/${hospitalA}/bookings/${own}/feedback`)
        .set(auth(deskB))
        .send({ rating: 4 })
        .expect(403);
    });

    it('lists every kind of item on the escalation board, most urgent first', async () => {
      // Unfulfilled search, failed booking and an assigned trip that has not arrived.
      await db.query(`UPDATE vehicle_availability SET status = 'OFFLINE' WHERE vehicle_id = $1`, [
        vehicleId,
      ]);
      const searching = await http()
        .post('/api/v1/bookings')
        .set(auth(patient))
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .send({
          serviceCategory: 'BLS',
          pickup: PICKUP,
          destination: DESTINATION,
          contactPhone: '+919900044455',
        })
        .expect(201);
      failedBooking = (
        await http()
          .post('/api/v1/bookings')
          .set(auth(patient))
          .set('Idempotency-Key', `e2e-${randomUUID()}`)
          .send({
            serviceCategory: 'BLS',
            pickup: PICKUP,
            destination: DESTINATION,
            contactPhone: '+919900044455',
          })
          .expect(201)
      ).body.id as string;
      await http()
        .post(`/api/v1/dispatch/bookings/${failedBooking}/fail`)
        .set(auth(supervisorA))
        .send({ reason: 'No ambulance available' })
        .expect(200);
      const late = await trip();
      await report(driver, { category: 'ACCIDENT', severity: 'CRITICAL' }).expect(201);
      await http()
        .post(`/api/v1/bookings/${completed}/complaints`)
        .set(auth(patient))
        .send({ category: 'CREW_CONDUCT', description: 'Rude' })
        .expect(201);

      // The late-arrival threshold is 0 minutes in tests. Status history is timestamped by the
      // app and compared with the database clock, which in Docker can lag by a moment, so a
      // few seconds of margin keep this deterministic (a real 30-minute threshold needs none).
      await sleep(3000);

      await http().get('/api/v1/escalations').set(auth(patient)).expect(403);
      await http().get('/api/v1/escalations').set(auth(driver)).expect(403);
      const board = (await http().get('/api/v1/escalations').set(auth(dispatcher)).expect(200))
        .body as {
        counts: Record<string, number>;
        items: { type: string; priority: number; reference: string; unacknowledged?: boolean }[];
      };
      expect(Object.keys(board.counts).sort()).toEqual([
        'COMPLAINT',
        'FAILED_BOOKING',
        'INCIDENT',
        'LATE_ARRIVAL',
        'LOW_RATING',
        'NO_AMBULANCE',
      ]);
      const priorities = board.items.map((i) => i.priority);
      expect(priorities).toEqual([...priorities].sort((a, b) => b - a));
      expect(board.items[0]).toMatchObject({ type: 'INCIDENT', unacknowledged: true });
      expect(
        board.items.some(
          (i) => i.type === 'NO_AMBULANCE' && i.reference === searching.body.reference,
        ),
      ).toBe(true);
      expect(
        board.items.some((i) => i.type === 'LATE_ARRIVAL' && i.reference.startsWith('BN')),
      ).toBe(true);
      await http()
        .post(`/api/v1/bookings/${late}/cancel`)
        .set(auth(patient))
        .send({ reasonCode: 'NO_LONGER_REQUIRED' })
        .expect(200);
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
