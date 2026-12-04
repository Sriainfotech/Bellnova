import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';
import { createTestApp } from './create-test-app';
import { createContractValidator } from './support/openapi-contract';

const DEV_CODE = process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9197${randomInt(10_000_000, 99_999_999)}`;

interface Tokens {
  accessToken: string;
}

/**
 * Command Centre read endpoints (Milestone 7b): their documented response schemas must match what the
 * backend really sends, and the queue segments and KPIs are decided here, not in the web app.
 */
describe('Command Centre contract and queue (e2e)', () => {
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

  let dispatcher: Tokens;
  let patient: Tokens;
  let deskA: Tokens;
  let patientBookingId: string;
  let hospitalBookingId: string;

  const body = (overrides: Record<string, unknown> = {}) => ({
    serviceCategory: 'BLS',
    pickup: { lat: 17.385, lng: 78.4867, address: 'E2E contract pickup' },
    destination: { lat: 17.44, lng: 78.3489, address: 'E2E contract destination' },
    contactPhone: '+919900011199',
    patientName: 'E2E Contract Patient',
    ...overrides,
  });

  beforeAll(async () => {
    app = (await createTestApp()) as INestApplication<App>;
    db = app.get(DataSource);
    contract = createContractValidator(app);
    const memberships = app.get(MembershipsService);
    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const [saPhone, dispatcherPhone] = [newPhone(), newPhone()];
    await memberships.addMember(platform.id, saPhone, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, dispatcherPhone, ['DISPATCHER'], null);
    const superAdmin = await login(saPhone);
    dispatcher = await login(dispatcherPhone);
    patient = await login(newPhone());

    const hospital = (
      await http()
        .post('/api/v1/organizations')
        .set(auth(superAdmin))
        .send({
          name: 'E2E Contract Hospital',
          type: 'HOSPITAL',
          reason: 'E2E: set-up of a test organisation',
        })
        .expect(201)
    ).body.id as string;
    const deskPhone = newPhone();
    await http()
      .post(`/api/v1/organizations/${hospital}/memberships`)
      .set(auth(superAdmin))
      .send({ phone: deskPhone, roles: ['HOSPITAL_DESK_AGENT'] })
      .expect(201);
    deskA = await login(deskPhone);

    patientBookingId = (
      await http()
        .post('/api/v1/bookings')
        .set(auth(patient))
        .set('Idempotency-Key', randomUUID())
        .send(body())
        .expect(201)
    ).body.id as string;
    hospitalBookingId = (
      await http()
        .post(`/api/v1/organizations/${hospital}/bookings`)
        .set(auth(deskA))
        .set('Idempotency-Key', randomUUID())
        .send(body({ hospitalReference: 'E2E-REF-1' }))
        .expect(201)
    ).body.id as string;
  });

  afterAll(async () => {
    await db.query(
      `UPDATE bookings SET status = 'FAILED', status_reason = 'e2e cleanup' WHERE id = ANY($1::uuid[])`,
      [[patientBookingId, hospitalBookingId]],
    );
    await app.close();
  });

  const queue = async () =>
    (await http().get('/api/v1/dispatch/queue?limit=500').set(auth(dispatcher)).expect(200))
      .body as {
      id: string;
      segments: string[];
      status: string;
    }[];

  describe('responses match the OpenAPI schemas the web client is generated from', () => {
    it('GET /users/me', async () => {
      const res = await http().get('/api/v1/users/me').set(auth(dispatcher)).expect(200);
      contract.assertResponse('get', '/api/v1/users/me', 200, res.body);
      expect(res.body.platformPermissions).toContain('platform.dispatch.read');
    });

    it('GET /dispatch/queue', async () => {
      const res = await http().get('/api/v1/dispatch/queue').set(auth(dispatcher)).expect(200);
      contract.assertResponse('get', '/api/v1/dispatch/queue', 200, res.body);
      expect(res.body.length).toBeGreaterThanOrEqual(2);
    });

    it('GET /dispatch/overview', async () => {
      const res = await http().get('/api/v1/dispatch/overview').set(auth(dispatcher)).expect(200);
      contract.assertResponse('get', '/api/v1/dispatch/overview', 200, res.body);
    });

    it('GET /dispatch/bookings/{bookingId}, including its timeline and offers', async () => {
      const res = await http()
        .get(`/api/v1/dispatch/bookings/${patientBookingId}`)
        .set(auth(dispatcher))
        .expect(200);
      contract.assertResponse('get', '/api/v1/dispatch/bookings/{bookingId}', 200, res.body);
      expect(res.body.timeline.length).toBeGreaterThan(0);
    });

    it('GET /dispatch/bookings/{bookingId}/timeline', async () => {
      const res = await http()
        .get(`/api/v1/dispatch/bookings/${patientBookingId}/timeline`)
        .set(auth(dispatcher))
        .expect(200);
      contract.assertResponse(
        'get',
        '/api/v1/dispatch/bookings/{bookingId}/timeline',
        200,
        res.body,
      );
      expect(res.body.timeline.length).toBeGreaterThan(0);
    });

    it('the contract check itself fails on a response that does not match', () => {
      expect(() =>
        contract.assertResponse('get', '/api/v1/dispatch/overview', 200, { generatedAt: 'x' }),
      ).toThrow(/does not match the OpenAPI schema/);
      expect(() => contract.assertResponse('get', '/api/v1/dispatch/nothing', 200, {})).toThrow(
        /no operation/,
      );
    });

    it('every Command Centre read endpoint documents a JSON response schema', () => {
      for (const [method, path] of [
        ['get', '/api/v1/users/me'],
        ['get', '/api/v1/dispatch/queue'],
        ['get', '/api/v1/dispatch/overview'],
        ['get', '/api/v1/dispatch/bookings/{bookingId}'],
        ['get', '/api/v1/dispatch/bookings/{bookingId}/timeline'],
      ] as const) {
        expect(() => contract.schemaFor(method, path, 200)).not.toThrow();
      }
    });

    it('documents the real-time event payloads so clients can generate their types', () => {
      const schemas = (contract.document.components as { schemas: Record<string, unknown> })
        .schemas;
      for (const name of ['BookingStatusEvent', 'VehiclePositionEvent', 'IncidentAlertEvent']) {
        expect(schemas[name]).toBeDefined();
      }
    });
  });

  describe('segments and KPIs are decided by the backend', () => {
    it('a patient request is EMERGENCY and a hospital booking is HOSPITAL', async () => {
      const items = await queue();
      expect(items.find((b) => b.id === patientBookingId)?.segments).toContain('EMERGENCY');
      const hospitalItem = items.find((b) => b.id === hospitalBookingId);
      expect(hospitalItem?.segments).toContain('HOSPITAL');
      expect(hospitalItem?.segments).not.toContain('EMERGENCY');
    });

    it('no booking is ever SCHEDULED (scheduled bookings are not built)', async () => {
      for (const item of await queue()) expect(item.segments).not.toContain('SCHEDULED');
    });

    it('a search that found no eligible ambulance is UNFULFILLED', async () => {
      await db.query(
        `UPDATE bookings SET status = 'SEARCHING', search_exhausted_at = now() WHERE id = $1`,
        [patientBookingId],
      );
      expect((await queue()).find((b) => b.id === patientBookingId)?.segments).toContain(
        'UNFULFILLED',
      );
    });

    it('an accepted booking older than the late-arrival threshold is DELAYED', async () => {
      // The test environment sets ESCALATION_LATE_ARRIVAL_MINUTES=0, so any accepted booking is late.
      await db.query(
        `UPDATE bookings SET status = 'ACCEPTED', search_exhausted_at = NULL WHERE id = $1`,
        [hospitalBookingId],
      );
      await db.query(
        `INSERT INTO booking_status_history (booking_id, from_status, to_status, reason)
         VALUES ($1, 'OFFERED', 'ACCEPTED', 'e2e contract test')`,
        [hospitalBookingId],
      );
      const item = (await queue()).find((b) => b.id === hospitalBookingId);
      expect(item?.segments).toEqual(expect.arrayContaining(['HOSPITAL', 'DELAYED']));
    });

    it('pages the queue and filters by segment on the server, oldest first', async () => {
      const all = await queue();
      expect(all.length).toBeGreaterThanOrEqual(2);
      const page = async (query: string) =>
        (await http().get(`/api/v1/dispatch/queue?${query}`).set(auth(dispatcher)).expect(200))
          .body as { id: string; segments: string[] }[];

      const first = await page('limit=1');
      const second = await page('limit=1&offset=1');
      expect(first).toHaveLength(1);
      expect(first[0]?.id).toBe(all[0]?.id);
      expect(second[0]?.id).toBe(all[1]?.id);

      const hospital = await page('segment=HOSPITAL&limit=500');
      expect(hospital.length).toBeGreaterThan(0);
      for (const item of hospital) expect(item.segments).toContain('HOSPITAL');
      expect((await page('segment=SCHEDULED')).length).toBe(0);
    });

    it('rejects an absurd page size or an unknown segment instead of guessing', async () => {
      for (const query of ['limit=0', 'limit=501', 'offset=-1', 'segment=NOPE']) {
        await http().get(`/api/v1/dispatch/queue?${query}`).set(auth(dispatcher)).expect(400);
      }
    });

    it('never truncates the counts: the overview covers every active booking, whatever the page size', async () => {
      const overview = (
        await http().get('/api/v1/dispatch/overview').set(auth(dispatcher)).expect(200)
      ).body;
      const everything = (
        await http().get('/api/v1/dispatch/queue?limit=500').set(auth(dispatcher)).expect(200)
      ).body as unknown[];
      expect(overview.kpis.activeBookings).toBeGreaterThanOrEqual(everything.length);
    });

    it('the overview counts match the queue segments and use the same rules', async () => {
      const [items, overview] = await Promise.all([
        queue(),
        http()
          .get('/api/v1/dispatch/overview')
          .set(auth(dispatcher))
          .expect(200)
          .then((r) => r.body),
      ]);
      const count = (segment: string) => items.filter((b) => b.segments.includes(segment)).length;
      expect(overview.segments.UNFULFILLED).toBe(count('UNFULFILLED'));
      expect(overview.segments.DELAYED).toBe(count('DELAYED'));
      expect(overview.segments.HOSPITAL).toBe(count('HOSPITAL'));
      expect(overview.segments.EMERGENCY).toBe(count('EMERGENCY'));
      expect(overview.segments.SCHEDULED).toBe(0);
      expect(overview.scheduledBookingsSupported).toBe(false);
      expect(overview.kpis.activeBookings).toBe(items.length);
      expect(overview.kpis.awaitingAssignment + overview.kpis.inProgress).toBe(items.length);
    });
  });

  describe('patient contact data is not read by live refreshes', () => {
    const viewedCount = async (bookingId: string) =>
      Number(
        (
          await db.query<{ count: string }[]>(
            `SELECT count(*)::text AS count FROM audit_logs
              WHERE action = 'booking.patient_details_viewed' AND entity_id = $1`,
            [bookingId],
          )
        )[0]?.count,
      );

    it('the timeline carries no patient contact data and is never audited, however often it is read', async () => {
      const before = await viewedCount(patientBookingId);
      for (let i = 0; i < 3; i++) {
        const res = await http()
          .get(`/api/v1/dispatch/bookings/${patientBookingId}/timeline`)
          .set(auth(dispatcher))
          .expect(200);
        expect(res.body.patient).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toContain('E2E Contract Patient');
        expect(JSON.stringify(res.body)).not.toContain('9900011199');
      }
      expect(await viewedCount(patientBookingId)).toBe(before);
    });

    it('opening the full detail (the explicit "show patient contact" action) is audited once per call', async () => {
      const before = await viewedCount(patientBookingId);
      const res = await http()
        .get(`/api/v1/dispatch/bookings/${patientBookingId}`)
        .set(auth(dispatcher))
        .expect(200);
      expect(res.body.patient.name).toBe('E2E Contract Patient');
      expect(await viewedCount(patientBookingId)).toBe(before + 1);
    });
  });

  describe('unaudited views carry no free text', () => {
    const FREE_TEXT_FIELDS = [
      'statusReason',
      'hospitalReference',
      'landmark',
      'reason',
      'metadata',
      'overrideReason',
      'declineReason',
      'notes',
      'patient',
    ];

    /** Every property name reachable from a schema, following $ref. */
    const propertyNames = (schema: unknown, seen = new Set<string>()): string[] => {
      const schemas = (contract.document.components as { schemas: Record<string, unknown> })
        .schemas;
      const names: string[] = [];
      const walk = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        const n = node as Record<string, unknown>;
        if (typeof n.$ref === 'string') {
          const name = n.$ref.split('/').pop() as string;
          if (!seen.has(name)) {
            seen.add(name);
            walk(schemas[name]);
          }
          return;
        }
        if (n.properties && typeof n.properties === 'object') {
          for (const [key, value] of Object.entries(n.properties)) {
            names.push(key);
            walk(value);
          }
        }
        walk(n.items);
        for (const key of ['allOf', 'oneOf', 'anyOf']) {
          if (Array.isArray(n[key])) (n[key] as unknown[]).forEach(walk);
        }
      };
      walk(schema);
      return names;
    };

    it.each(['/api/v1/dispatch/queue', '/api/v1/dispatch/bookings/{bookingId}/timeline'])(
      'the documented response of %s has no free-text property',
      (path) => {
        const names = propertyNames(contract.schemaFor('get', path, 200));
        for (const forbidden of FREE_TEXT_FIELDS) expect(names).not.toContain(forbidden);
        expect(names).toContain('pickup'); // the walk really did reach nested schemas
      },
    );

    it('free text stored on a booking never appears in the queue or the timeline, only in the audited detail', async () => {
      const SENTINELS = {
        reason: 'SENTINEL-PATIENT-NOTE-ALPHA',
        landmark: 'SENTINEL-LANDMARK-BETA',
        hospitalRef: 'SENTINEL-MRN-GAMMA',
        history: 'SENTINEL-HISTORY-DELTA',
      };
      await db.query(
        `UPDATE bookings SET status_reason = $2, pickup_landmark = $3, hospital_reference = $4 WHERE id = $1`,
        [patientBookingId, SENTINELS.reason, SENTINELS.landmark, SENTINELS.hospitalRef],
      );
      await db.query(
        `INSERT INTO booking_status_history (booking_id, from_status, to_status, reason, metadata)
         VALUES ($1, 'SEARCHING', 'SEARCHING', $2, '{"note":"SENTINEL-META-EPSILON"}'::jsonb)`,
        [patientBookingId, SENTINELS.history],
      );

      const queueText = JSON.stringify((await queue()).find((b) => b.id === patientBookingId));
      const timelineText = JSON.stringify(
        (
          await http()
            .get(`/api/v1/dispatch/bookings/${patientBookingId}/timeline`)
            .set(auth(dispatcher))
            .expect(200)
        ).body,
      );
      for (const text of [queueText, timelineText]) {
        for (const secret of [...Object.values(SENTINELS), 'SENTINEL-META-EPSILON']) {
          expect(text).not.toContain(secret);
        }
      }

      const detail = JSON.stringify(
        (
          await http()
            .get(`/api/v1/dispatch/bookings/${patientBookingId}`)
            .set(auth(dispatcher))
            .expect(200)
        ).body,
      );
      for (const secret of [...Object.values(SENTINELS), 'SENTINEL-META-EPSILON']) {
        expect(detail).toContain(secret); // still available, but only through the audited endpoint
      }
    });
  });

  describe('access', () => {
    it('refuses the overview to a patient (403) and to anonymous callers (401)', async () => {
      await http().get('/api/v1/dispatch/overview').set(auth(patient)).expect(403);
      await http().get('/api/v1/dispatch/overview').expect(401);
    });

    it('a patient has no platform permissions on /users/me', async () => {
      const res = await http().get('/api/v1/users/me').set(auth(patient)).expect(200);
      expect(res.body.platformPermissions).toEqual([]);
    });
  });
});
