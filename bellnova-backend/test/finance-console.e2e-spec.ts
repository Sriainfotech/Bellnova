import type { INestApplication } from '@nestjs/common';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { addDays, todayIn } from '../src/modules/fleet/compliance-rules';
import type { createContractValidator } from './support/openapi-contract';

/**
 * Finance console, Phase 4: tariff publishing with maker-checker, capture and its idempotency, failed
 * payments, refunds and credit notes, cancellation charge, hospital invoices, ledger adjustments, documents,
 * authorisation and the audit trail. Maker-checker is ON for this whole suite (the flag is read at start-up).
 */
// Read when used: the .env file is loaded when the app modules are first imported (in beforeAll).
const devCode = () => process.env.DEV_OTP_CODE as string;
const webhookSecret = () => process.env.PAYMENT_TEST_WEBHOOK_SECRET as string;
const newPhone = (): string => `+9196${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');

interface Tokens {
  accessToken: string;
}
interface Line {
  code: string;
  description: string;
  amountPaise: number;
}

const PICKUP = { lat: 17.385, lng: 78.4867, address: 'E2E finance pickup' };
const DESTINATION = { lat: 17.44, lng: 78.3489, address: 'E2E finance destination' };

/** Illustrative test values only; real tariffs are entered by finance. */
const TARIFF = {
  name: 'E2E finance BLS',
  versionLabel: 'E2E-FIN-V1',
  serviceCategory: 'BLS',
  baseFarePaise: 50_000,
  includedKm: 2,
  perKmPaise: 2_000,
  waitingFreeMinutes: 10,
  waitingPerMinutePaise: 300,
  categoryMultiplier: 1,
  crewEquipmentChargePaise: 0,
  nightSurchargePercent: 0,
  taxPercent: 5,
  roadFactor: 1.3,
};

describe('Finance console: Phase 4 (e2e)', () => {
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

  let superAdmin: Tokens;
  let financeA: Tokens;
  let financeB: Tokens;
  let quality: Tokens;
  let patient: Tokens;
  let deskAgent: Tokens;
  let driver: Tokens;
  let fleetOwner: Tokens;
  let financeAUserId: string;
  let hospital: string;
  let otherHospital: string;
  let fleet: string;
  let vehicleId: string;
  let planId: string;

  const driverPath = (path: string) => `/api/v1/organizations/${fleet}/driver${path}`;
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
  const bill = async (bookingId: string, token = financeA) =>
    (await http().get(`/api/v1/finance/bookings/${bookingId}/bill`).set(auth(token)).expect(200))
      .body;
  const sum = (lines: Line[]) => lines.reduce((s, l) => s + l.amountPaise, 0);
  const key = () => `e2e-fin-${randomUUID()}`;

  async function book(token: Tokens, path = '/api/v1/bookings'): Promise<string> {
    await beat(17.39);
    const res = await http()
      .post(path)
      .set(auth(token))
      .set('Idempotency-Key', `e2e-${randomUUID()}`)
      .send({
        serviceCategory: 'BLS',
        pickup: PICKUP,
        destination: DESTINATION,
        contactPhone: '+919900022233',
      })
      .expect(201);
    return res.body.id as string;
  }
  async function accept(): Promise<void> {
    const offer = (await http().get(driverPath('/offers/current')).set(auth(driver)).expect(200))
      .body.offer as { id: string };
    await http()
      .post(driverPath(`/offers/${offer.id}/accept`))
      .set(auth(driver))
      .expect(200);
  }
  async function runTrip(bookingId: string): Promise<void> {
    await status(bookingId, 'EN_ROUTE');
    await status(bookingId, 'ARRIVED');
    await status(bookingId, 'ON_TRIP');
    for (const lat of [17.385, 17.403, 17.43]) await beat(lat);
    await status(bookingId, 'AT_DESTINATION');
    await status(bookingId, 'COMPLETED');
  }
  /** A completed trip for the patient (or hospital desk). */
  async function completedTrip(token = patient, path = '/api/v1/bookings'): Promise<string> {
    const id = await book(token, path);
    await accept();
    await runTrip(id);
    return id;
  }

  const webhook = (payload: Record<string, unknown>) => {
    const body = JSON.stringify(payload);
    return http()
      .post('/api/v1/payments/webhooks/test')
      .set('Content-Type', 'application/json')
      .set('x-test-signature', createHmac('sha256', webhookSecret()).update(body).digest('hex'))
      .send(body);
  };
  const gatewayEvent = (
    type: string,
    bookingId: string,
    amountPaise: number,
    extra: Record<string, unknown> = {},
  ) => ({
    eventId: `evt_${randomUUID()}`,
    type,
    bookingId,
    amountPaise,
    reference: `pay_${randomUUID()}`,
    ...extra,
  });

  const audits = (action: string, entityId?: string) =>
    db.query<
      { reason: string | null; actor_user_id: string | null; metadata: Record<string, unknown> }[]
    >(
      `SELECT reason, actor_user_id, metadata FROM audit_logs
        WHERE action = $1 ${entityId ? 'AND entity_id = $2' : ''} ORDER BY sequence`,
      entityId ? [action, entityId] : [action],
    );

  /** Creates, submits, signs off (by financeA) and publishes (by financeB) a one-category plan. */
  const publish = async (body: Record<string, unknown>): Promise<string> => {
    const created = (
      await http().post('/api/v1/finance/tariffs').set(auth(financeA)).send(body).expect(201)
    ).body;
    const id = created.id as string;
    await http()
      .post(`/api/v1/finance/tariffs/${id}/submit`)
      .set(auth(financeA))
      .send({})
      .expect(200);
    await http()
      .post(`/api/v1/finance/tariffs/${id}/signoff`)
      .set(auth(financeA))
      .send({ reference: 'E2E-SIGNOFF-FIN', effectiveFrom: today() })
      .expect(200);
    await http().post(`/api/v1/finance/tariffs/${id}/activate`).set(auth(financeB)).expect(200);
    return id;
  };

  beforeAll(async () => {
    // Configuration is validated when AppModule is first imported, so set the flag first and import after.
    process.env.MAKER_CHECKER_ENABLED = 'true';
    /* eslint-disable @typescript-eslint/no-require-imports */
    const { createTestApp } = require('./create-test-app') as typeof import('./create-test-app');
    const { MembershipsService } =
      require('../src/modules/organizations/memberships.service') as typeof import('../src/modules/organizations/memberships.service');
    const { Organization } =
      require('../src/modules/organizations/organization.entity') as typeof import('../src/modules/organizations/organization.entity');
    const { createContractValidator: makeValidator } =
      require('./support/openapi-contract') as typeof import('./support/openapi-contract');
    /* eslint-enable @typescript-eslint/no-require-imports */
    app = (await createTestApp()) as INestApplication<App>;
    db = app.get(DataSource);
    contract = makeValidator(app);
    const memberships = app.get(MembershipsService);

    await db.query(`UPDATE vehicle_availability SET status = 'OFFLINE' WHERE status <> 'OFFLINE'`);
    await db.query(`UPDATE dispatch_offers SET status = 'WITHDRAWN' WHERE status = 'OFFERED'`);
    await db.query(
      `UPDATE bookings SET status = 'FAILED', status_reason = 'e2e cleanup'
        WHERE status NOT IN ('COMPLETED', 'CANCELLED', 'FAILED')`,
    );
    await db.query(
      `UPDATE tariff_plans SET status = 'RETIRED', retired_at = now() WHERE status = 'ACTIVE'`,
    );

    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const phones = {
      sa: newPhone(),
      a: newPhone(),
      b: newPhone(),
      q: newPhone(),
    };
    await memberships.addMember(platform.id, phones.sa, ['SUPER_ADMIN'], null);
    financeAUserId = (await memberships.addMember(platform.id, phones.a, ['FINANCE'], null)).userId;
    await memberships.addMember(platform.id, phones.b, ['FINANCE'], null);
    await memberships.addMember(platform.id, phones.q, ['COMPLIANCE_QUALITY'], null);
    superAdmin = await login(phones.sa);
    financeA = await login(phones.a);
    financeB = await login(phones.b);
    quality = await login(phones.q);
    patient = await login(newPhone());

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
    hospital = await createOrg('E2E Finance Hospital', 'HOSPITAL');
    otherHospital = await createOrg('E2E Finance Hospital Two', 'HOSPITAL');
    fleet = await createOrg('E2E Finance Fleet', 'FLEET_PARTNER');
    const deskPhone = newPhone();
    const ownerPhone = newPhone();
    const driverPhone = newPhone();
    await addMember(hospital, deskPhone, ['HOSPITAL_DESK_AGENT']);
    await addMember(fleet, ownerPhone, ['FLEET_OWNER']);
    const driverMembership = await addMember(fleet, driverPhone, ['DRIVER_EMT']);
    deskAgent = await login(deskPhone);
    fleetOwner = await login(ownerPhone);
    driver = await login(driverPhone);

    await db.query(
      `INSERT INTO partner_profiles (organization_id, legal_name, registered_address, operating_city, compliance_status)
       VALUES ($1, 'E2E Finance Fleet Pvt Ltd', 'Hyderabad', 'Hyderabad', 'APPROVED')`,
      [fleet],
    );
    [{ id: vehicleId }] = await db.query<{ id: string }[]>(
      `INSERT INTO vehicles (organization_id, registration_number, service_category_code, compliance_status)
       VALUES ($1, $2, 'BLS', 'APPROVED') RETURNING id`,
      [fleet, `TS${randomInt(10, 99)}FN${randomInt(1000, 9999)}`],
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
    delete process.env.MAKER_CHECKER_ENABLED;
    if (db) {
      await db.query(
        `UPDATE tariff_plans SET status = 'RETIRED', retired_at = now() WHERE status = 'ACTIVE'`,
      );
      if (fleet)
        await db.query(
          `UPDATE vehicle_availability SET status = 'OFFLINE' WHERE organization_id = $1`,
          [fleet],
        );
    }
    await app?.close();
  });

  // ---------------------------------------------------------------------------------------------

  describe('who may do what', () => {
    const someId = randomUUID();
    const reads = [
      '/api/v1/finance/summary',
      '/api/v1/finance/settings',
      '/api/v1/finance/payments',
      '/api/v1/finance/invoices',
      `/api/v1/finance/invoices/${someId}/document`,
      '/api/v1/finance/credit-notes',
      '/api/v1/finance/hospital-invoices',
      '/api/v1/finance/hospital-invoices/candidates',
      '/api/v1/finance/ledger',
      '/api/v1/finance/tariffs',
      `/api/v1/finance/bookings/${someId}/bill`,
    ];
    const writes: [string, object][] = [
      [`/api/v1/finance/bookings/${someId}/payments/capture`, {}],
      [`/api/v1/finance/bookings/${someId}/payments/retry-link`, {}],
      [`/api/v1/finance/bookings/${someId}/cancellation-charge`, { reason: 'x' }],
      [`/api/v1/finance/invoices/${someId}/resend`, {}],
      ['/api/v1/finance/hospital-invoices', {}],
      [`/api/v1/finance/hospital-invoices/${someId}/issue`, {}],
      [`/api/v1/finance/hospital-invoices/${someId}/payments`, {}],
      ['/api/v1/finance/ledger/adjustments', {}],
      [`/api/v1/finance/ledger/adjustments/${someId}/approve`, { reason: 'x' }],
      [`/api/v1/finance/ledger/adjustments/${someId}/reject`, { reason: 'x' }],
      [`/api/v1/finance/tariffs/${someId}/submit`, {}],
      [`/api/v1/finance/tariffs/${someId}/signoff`, {}],
      [`/api/v1/finance/tariffs/${someId}/activate`, {}],
      [`/api/v1/finance/tariffs/${someId}/preview`, { distanceKm: 1, waitingMinutes: 0 }],
      [`/api/v1/finance/payments/${someId}/refunds`, { amountPaise: 1, reason: 'x' }],
    ];

    it('refuses everyone without a finance role, on every read and every action', async () => {
      for (const who of [patient, fleetOwner, deskAgent, quality]) {
        for (const path of reads) await http().get(path).set(auth(who)).expect(403);
        for (const [path, body] of writes) {
          await http()
            .post(path)
            .set(auth(who))
            .set('Idempotency-Key', key())
            .send(body)
            .expect(403);
        }
      }
    });

    it('answers 401 without a token', async () => {
      await http().get('/api/v1/finance/summary').expect(401);
      await http().post('/api/v1/finance/ledger/adjustments').send({}).expect(401);
    });
  });

  describe('tariff versions and maker-checker (GP-6)', () => {
    it('lets a second finance person publish; the maker cannot', async () => {
      const created = (
        await http().post('/api/v1/finance/tariffs').set(auth(financeA)).send(TARIFF).expect(201)
      ).body;
      planId = created.id as string;
      contract.assertResponse('post', '/api/v1/finance/tariffs', 201, created);
      expect(created).toMatchObject({
        status: 'DRAFT',
        versionLabel: 'E2E-FIN-V1',
        createdByUserId: financeAUserId,
      });
      await http()
        .post(`/api/v1/finance/tariffs/${planId}/submit`)
        .set(auth(financeA))
        .send({})
        .expect(200);
      const approved = await http()
        .post(`/api/v1/finance/tariffs/${planId}/signoff`)
        .set(auth(financeA))
        .send({ reference: 'E2E-SIGNOFF-FIN', effectiveFrom: today() })
        .expect(200);
      contract.assertResponse('post', '/api/v1/finance/tariffs/{id}/signoff', 200, approved.body);

      const same = await http()
        .post(`/api/v1/finance/tariffs/${planId}/activate`)
        .set(auth(financeA))
        .expect(403);
      expect(JSON.stringify(same.body)).toContain('second finance user');
      expect((await http().get('/api/v1/finance/tariffs').set(auth(financeA))).body).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: planId, status: 'APPROVED' })]),
      );

      const published = await http()
        .post(`/api/v1/finance/tariffs/${planId}/activate`)
        .set(auth(financeB))
        .expect(200);
      contract.assertResponse('post', '/api/v1/finance/tariffs/{id}/activate', 200, published.body);
      expect(published.body.status).toBe('ACTIVE');
      const [row] = await audits('tariff.activated', planId);
      expect(row.metadata.selfDecided).toBe(false);
      expect(row.reason).toBe('E2E-SIGNOFF-FIN');
    });

    it('retires the plan it replaces when a newer version is published', async () => {
      const next = await publish({
        ...TARIFF,
        name: 'E2E finance BLS v2',
        versionLabel: 'E2E-FIN-V2',
      });
      const plans = (await http().get('/api/v1/finance/tariffs').set(auth(financeA)).expect(200))
        .body as { id: string; status: string }[];
      expect(plans.find((p) => p.id === planId)?.status).toBe('RETIRED');
      expect(plans.find((p) => p.id === next)?.status).toBe('ACTIVE');
      planId = next;
    });
  });

  describe('settings and finance change requests (F-03)', () => {
    it('shows the cancellation rule as a placeholder nobody has signed off', async () => {
      const res = await http().get('/api/v1/finance/settings').set(auth(financeA)).expect(200);
      contract.assertResponse('get', '/api/v1/finance/settings', 200, res.body);
      const rule = res.body.settings.find(
        (s: { key: string }) => s.key === 'CANCELLATION_FEE_RULE',
      );
      expect(rule).toMatchObject({ isPlaceholder: true, inEffect: false, openQuestion: 'OQ-019' });
      expect(rule.value).toBeUndefined();
      expect(res.body.placeholders).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'SETTING', label: 'Cancellation fee rule' }),
        ]),
      );
      expect(res.body.fixed.length).toBeGreaterThanOrEqual(3);
      expect(res.body.planTax).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ planId, taxPercent: 5, status: 'ACTIVE' }),
        ]),
      );
      expect(res.body.agreements).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ organizationId: fleet, platformFeePercent: null }),
        ]),
      );
    });

    it('lets Finance propose and approve only finance settings; others stay with the config roles', async () => {
      const propose = (token: Tokens, payload: unknown) =>
        http().post('/api/v1/config/change-requests').set(auth(token)).send({
          target: 'SETTING',
          action: 'UPDATE',
          payload,
          reason: 'E2E: the client signed this rule off',
          signOffReference: 'E2E-RULE-1',
        });
      const rule = {
        key: 'CANCELLATION_FEE_RULE',
        value: { percentOfEstimateBp: 2000, fixedPaise: 1000, taxPercent: 5 },
      };
      // Finance may not touch dispatch settings; the quality officer may not touch anything.
      await propose(financeA, { key: 'OFFER_RESPONSE_TIMEOUT_SECONDS', value: 30 }).expect(403);
      await propose(quality, rule).expect(403);
      await propose(financeA, { key: 'CANCELLATION_FEE_RULE', value: {} }).expect(400);

      const proposed = await propose(financeA, rule).expect(201);
      const id = proposed.body.id as string;
      // A finance approver can see what is waiting without any config permission.
      const waiting = await http().get('/api/v1/finance/settings').set(auth(financeB)).expect(200);
      expect(waiting.body.pendingChanges).toEqual([
        expect.objectContaining({
          id,
          key: 'CANCELLATION_FEE_RULE',
          signOffReference: 'E2E-RULE-1',
          proposedByUserId: financeAUserId,
        }),
      ]);
      const decide = (token: Tokens, decision = 'APPROVE') =>
        http()
          .post(`/api/v1/config/change-requests/${id}/decision`)
          .set(auth(token))
          .send({ decision, reason: 'E2E: checked against the sign-off' });
      await decide(financeA).expect(403); // maker-checker: not the proposer
      await decide(quality).expect(403);
      await decide(financeB).expect(200);
      expect(
        (await http().get('/api/v1/finance/settings').set(auth(financeB)).expect(200)).body
          .pendingChanges,
      ).toEqual([]);
      const settings = await http().get('/api/v1/finance/settings').set(auth(financeA)).expect(200);
      expect(
        settings.body.settings.find((s: { key: string }) => s.key === 'CANCELLATION_FEE_RULE'),
      ).toMatchObject({
        inEffect: true,
        value: { percentOfEstimateBp: 2000, fixedPaise: 1000, taxPercent: 5 },
      });

      // A zone change needs the config approve permission: Finance cannot decide it.
      const zone = await http()
        .post('/api/v1/config/change-requests')
        .set(auth(superAdmin))
        .send({
          target: 'ZONE',
          action: 'CREATE',
          payload: { name: `E2E Finance Zone ${randomInt(1000, 9999)}` },
          reason: 'E2E: a zone for the permission check',
          signOffReference: 'E2E-ZONE-1',
        })
        .expect(201);
      await http()
        .post(`/api/v1/config/change-requests/${zone.body.id}/decision`)
        .set(auth(financeB))
        .send({ decision: 'REJECT', reason: 'E2E: not mine to decide' })
        .expect(403);
    });
  });

  describe('capture (GP-7), idempotency and the gateway adapter', () => {
    let first: string; // completed with no partner agreement yet: the invoice waits for capture
    let paymentRef: string;
    let total: number;

    it('holds the invoice until the partner has an agreement, then lists the authorised payment', async () => {
      first = await completedTrip();
      const waiting = await bill(first);
      expect(waiting).toMatchObject({ billingStatus: 'AWAITING_INVOICE', invoice: null });
      total = waiting.current.totalPaise as number;

      const event = gatewayEvent('payment.authorised', first, total);
      paymentRef = event.reference;
      expect((await webhook(event).expect(200)).body).toEqual({
        outcome: 'PAYMENT_AUTHORISED',
        duplicate: false,
      });
      expect((await webhook(event).expect(200)).body.duplicate).toBe(true);
      // The same payment under a new event id is not recorded twice.
      expect(
        (await webhook({ ...event, eventId: `evt_${randomUUID()}` }).expect(200)).body.duplicate,
      ).toBe(true);
      const [{ count }] = await db.query<{ count: string }[]>(
        `SELECT count(*)::text AS count FROM payments WHERE booking_id = $1`,
        [first],
      );
      expect(count).toBe('1');

      const list = await http()
        .get('/api/v1/finance/payments?filter=NEEDS_ACTION')
        .set(auth(financeA))
        .expect(200);
      contract.assertResponse('get', '/api/v1/finance/payments', 200, list.body);
      expect(list.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            bookingId: first,
            state: 'AWAITING_CAPTURE',
            capturable: true,
            amountPaise: total,
          }),
        ]),
      );
      const summary = await http().get('/api/v1/finance/summary').set(auth(financeA)).expect(200);
      contract.assertResponse('get', '/api/v1/finance/summary', 200, summary.body);
      expect(summary.body.gateway.mode).toBe('mock');
      expect(summary.body.kpis.awaitingCaptureCount).toBeGreaterThanOrEqual(1);
      expect(summary.body.needsAction).toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: 'CAPTURE', bookingId: first })]),
      );
    });

    it('needs a key and an authorised payment; captures once, issues the invoice and balances the ledger', async () => {
      const capture = (id: string, k: string | null, token = financeA, body: object = {}) => {
        const req = http().post(`/api/v1/finance/bookings/${id}/payments/capture`).set(auth(token));
        return (k ? req.set('Idempotency-Key', k) : req).send(body);
      };
      await capture(first, null).expect(400); // no key
      await capture(first, 'short').expect(400); // not a valid key
      await capture(randomUUID(), key()).expect(404); // no such booking

      // Capturing issues the invoice, which needs the partner agreement.
      await capture(first, key()).expect(409);
      expect((await bill(first)).billingStatus).toBe('AWAITING_INVOICE');
      await http()
        .post(`/api/v1/finance/partners/${fleet}/agreements`)
        .set(auth(financeA))
        .send({
          platformFeePercent: 10,
          platformFeeFixedPaise: 0,
          settlementCycle: 'WEEKLY',
          settlementDelayDays: 0,
          effectiveFrom: today(),
        })
        .expect(201);

      const k = key();
      const done = await capture(first, k, financeA, { reason: 'E2E capture' }).expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/bookings/{bookingId}/payments/capture',
        200,
        done.body,
      );
      expect(done.body).toMatchObject({
        bookingId: first,
        amountPaise: total,
        gatewayMode: 'mock',
      });
      expect(done.body.invoiceNumber).toMatch(/^BN\/\d{4}-\d{2}\/\d{6}$/);
      expect(done.headers['idempotent-replay']).toBeUndefined();

      const replay = await capture(first, k, financeA, { reason: 'E2E capture' }).expect(200);
      expect(replay.headers['idempotent-replay']).toBe('true');
      expect(replay.body.paymentId).toBe(done.body.paymentId);
      await capture(first, k, financeA, { reason: 'A different request' }).expect(409);
      await capture(first, key()).expect(409); // nothing left to capture

      const [{ payments, invoices }] = await db.query<{ payments: string; invoices: string }[]>(
        `SELECT (SELECT count(*) FROM payments WHERE booking_id = $1 AND status = 'SUCCEEDED')::text AS payments,
                (SELECT count(*) FROM invoices WHERE booking_id = $1)::text AS invoices`,
        [first],
      );
      expect({ payments, invoices }).toEqual({ payments: '1', invoices: '1' });

      const after = await bill(first);
      contract.assertResponse('get', '/api/v1/finance/bookings/{bookingId}/bill', 200, after);
      expect(after).toMatchObject({
        billingStatus: 'INVOICED',
        paymentStatus: 'PAID',
        paymentState: 'CAPTURED',
        capturable: false,
        gateway: { mode: 'mock' },
      });
      expect(after.payments).toHaveLength(1);
      expect(after.payments[0].providerReference).toBe(paymentRef);
      expect(after.booking.id).toBe(first);

      // F-06: the ledger for this booking balances, and every entry points at the booking id.
      const ledger = await http()
        .get(`/api/v1/finance/ledger?bookingId=${first}`)
        .set(auth(financeA))
        .expect(200);
      contract.assertResponse('get', '/api/v1/finance/ledger', 200, ledger.body);
      expect(ledger.body.balanced).toBe(true);
      expect(ledger.body.items.length).toBeGreaterThanOrEqual(6);
      for (const e of ledger.body.items as { bookingId: string }[]) expect(e.bookingId).toBe(first);

      const [audit] = await audits('payment.captured', first);
      expect(audit.reason).toBe('E2E capture');
      expect(audit.actor_user_id).toBe(financeAUserId);
    });

    it('answers 502 when the gateway refuses and leaves the payment authorised', async () => {
      const trip = await completedTrip();
      const t = (await bill(trip)).invoice.totalPaise as number;
      await webhook(
        gatewayEvent('payment.authorised', trip, t, { reference: `fail-${randomUUID()}` }),
      ).expect(200);
      const k = key();
      const res = await http()
        .post(`/api/v1/finance/bookings/${trip}/payments/capture`)
        .set(auth(financeA))
        .set('Idempotency-Key', k)
        .send({})
        .expect(502);
      expect(JSON.stringify(res.body)).toContain('gateway');
      const [p] = await db.query<{ status: string }[]>(
        `SELECT status FROM payments WHERE booking_id = $1`,
        [trip],
      );
      expect(p.status).toBe('AUTHORISED');
      expect(
        await db.query(
          `SELECT 1 FROM ledger_entries WHERE booking_id = $1 AND entry_type = 'PAYMENT'`,
          [trip],
        ),
      ).toHaveLength(0);
      // The key was released, so the same key may be tried again.
      await http()
        .post(`/api/v1/finance/bookings/${trip}/payments/capture`)
        .set(auth(financeA))
        .set('Idempotency-Key', k)
        .send({})
        .expect(502);
    });
  });

  describe('failed payments and the retry link', () => {
    it('records the failure with its reason, then sends a retry link once it is wanted', async () => {
      const trip = await completedTrip();
      const t = (await bill(trip)).invoice.totalPaise as number;
      await http()
        .post(`/api/v1/finance/bookings/${trip}/payments/retry-link`)
        .set(auth(financeA))
        .send({})
        .expect(409); // nothing has failed yet

      await webhook(
        gatewayEvent('payment.failed', trip, t, { reason: 'Declined by the bank' }),
      ).expect(200);
      let row = (
        await http().get('/api/v1/finance/payments?filter=FAILED').set(auth(financeA)).expect(200)
      ).body.items.find((i: { bookingId: string }) => i.bookingId === trip);
      expect(row.state).toBe('FAILED');
      const failed = await bill(trip);
      expect(failed.payments[0]).toMatchObject({
        status: 'FAILED',
        failureReason: 'Declined by the bank',
      });

      const sent = await http()
        .post(`/api/v1/finance/bookings/${trip}/payments/retry-link`)
        .set(auth(financeA))
        .send({})
        .expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/bookings/{bookingId}/payments/retry-link',
        200,
        sent.body,
      );
      expect(sent.body.adapterMode).toBe('mock');
      const queued = await db.query(
        `SELECT 1 FROM notifications WHERE event_code = 'PAYMENT_RETRY_LINK' AND booking_id = $1`,
        [trip],
      );
      expect(queued.length).toBeGreaterThanOrEqual(1);
      row = (
        await http().get('/api/v1/finance/payments?filter=FAILED').set(auth(financeA)).expect(200)
      ).body.items.find((i: { bookingId: string }) => i.bookingId === trip);
      expect(row.state).toBe('RETRY_SENT');
    });
  });

  describe('refunds and credit notes (F-05)', () => {
    it('refunds a captured gateway payment with a credit note, and lists it', async () => {
      const trip = await completedTrip();
      const t = (await bill(trip)).invoice.totalPaise as number;
      await webhook(gatewayEvent('payment.authorised', trip, t)).expect(200);
      await http()
        .post(`/api/v1/finance/bookings/${trip}/payments/capture`)
        .set(auth(financeA))
        .set('Idempotency-Key', key())
        .send({})
        .expect(200);
      const payment = (await bill(trip)).payments[0] as { id: string };
      const refund = await http()
        .post(`/api/v1/finance/payments/${payment.id}/refunds`)
        .set(auth(financeA))
        .set('Idempotency-Key', key())
        .send({ amountPaise: 5_000, reason: 'E2E service not delivered' })
        .expect(201);
      contract.assertResponse(
        'post',
        '/api/v1/finance/payments/{paymentId}/refunds',
        201,
        refund.body,
      );
      expect(refund.body.gatewayMode).toBe('mock');

      const notes = await http()
        .get(`/api/v1/finance/credit-notes?q=${refund.body.creditNoteNumber}`)
        .set(auth(financeA))
        .expect(200);
      contract.assertResponse('get', '/api/v1/finance/credit-notes', 200, notes.body);
      expect(notes.body.items).toEqual([
        expect.objectContaining({
          number: refund.body.creditNoteNumber,
          bookingId: trip,
          amountPaise: 5_000,
          reason: 'E2E service not delivered',
        }),
      ]);
      const after = await bill(trip);
      expect(after.creditNotes).toHaveLength(1);
      expect(after.refunds).toHaveLength(1);
      expect(after.paymentState).toBe('CAPTURED');
      const ledger = await http()
        .get(`/api/v1/finance/ledger?bookingId=${trip}`)
        .set(auth(financeA))
        .expect(200);
      expect(ledger.body.balanced).toBe(true);
    });
  });

  describe('cancellation charge', () => {
    it('charges a cancelled booking by the signed-off rule, all of it platform revenue', async () => {
      await beat(17.39);
      const cancelled = await book(patient);
      await http()
        .post(`/api/v1/bookings/${cancelled}/cancel`)
        .set(auth(patient))
        .send({ reasonCode: 'NO_LONGER_REQUIRED' })
        .expect(200);
      const before = await bill(cancelled);
      expect(before).toMatchObject({
        billingStatus: 'NOT_BILLABLE',
        paymentState: 'CANCELLED',
        cancellationChargeAllowed: true,
      });

      const charge = (id: string, reason?: string) =>
        http()
          .post(`/api/v1/finance/bookings/${id}/cancellation-charge`)
          .set(auth(financeA))
          .send(reason === undefined ? {} : { reason });
      await charge(cancelled).expect(400); // a reason is required
      await charge(cancelled, '   ').expect(400);
      const completed = await completedTrip();
      await charge(completed, 'E2E: not cancelled').expect(409); // only a cancelled booking
      const done = await charge(cancelled, 'E2E: cancelled after dispatch').expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/bookings/{bookingId}/cancellation-charge',
        200,
        done.body,
      );
      expect(done.body).toMatchObject({ billingStatus: 'INVOICED', paymentStatus: 'UNPAID' });
      expect(done.body.invoice.number).toMatch(/^BN\//);
      expect(done.body.current.lines.map((l: Line) => l.description)).toContain(
        'Cancellation charge',
      );
      expect(sum(done.body.current.lines as Line[])).toBe(done.body.current.totalPaise);
      expect(done.body.current.totalPaise % 100).toBe(0);

      const ledger = (
        await http()
          .get(`/api/v1/finance/ledger?bookingId=${cancelled}`)
          .set(auth(financeA))
          .expect(200)
      ).body;
      expect(ledger.balanced).toBe(true);
      const accounts = new Set((ledger.items as { account: string }[]).map((e) => e.account));
      expect(accounts.has('PLATFORM_REVENUE')).toBe(true);
      expect(accounts.has('PARTNER_PAYABLE')).toBe(false); // no ambulance was assigned

      await charge(cancelled, 'E2E: again').expect(409); // already invoiced
      const [audit] = await audits('billing.cancellation_charge', cancelled);
      expect(audit.reason).toBe('E2E: cancelled after dispatch');
    });

    it('refuses to charge when no rule has been signed off (checked on a clean rule)', async () => {
      await db.query(
        `UPDATE platform_settings SET value = NULL, is_placeholder = true WHERE key = 'CANCELLATION_FEE_RULE'`,
      );
      await beat(17.39);
      const cancelled = await book(patient);
      await http()
        .post(`/api/v1/bookings/${cancelled}/cancel`)
        .set(auth(patient))
        .send({ reasonCode: 'NO_LONGER_REQUIRED' })
        .expect(200);
      expect(await bill(cancelled)).toMatchObject({ cancellationChargeAllowed: false });
      const res = await http()
        .post(`/api/v1/finance/bookings/${cancelled}/cancellation-charge`)
        .set(auth(financeA))
        .send({ reason: 'E2E: no rule' })
        .expect(409);
      expect(JSON.stringify(res.body)).toContain('No cancellation fee rule');
      expect((await bill(cancelled)).billingStatus).toBe('NOT_BILLABLE');
    });
  });

  describe('hospital invoices (F-05)', () => {
    let draftId: string;
    let tripA: string;
    let tripB: string;
    let total: number;
    const desk = () => `/api/v1/organizations/${hospital}/bookings`;

    it("drafts an invoice from the hospital's on-credit trips, once per trip and period", async () => {
      tripA = await completedTrip(deskAgent, desk());
      tripB = await completedTrip(deskAgent, desk());
      const [a, b] = await Promise.all([bill(tripA), bill(tripB)]);
      expect(a.paymentStatus).toBe('ON_CREDIT');
      total = (a.invoice.totalPaise as number) + (b.invoice.totalPaise as number);

      // The form offers hospitals that have trips waiting to be invoiced.
      const offered = await http()
        .get('/api/v1/finance/hospital-invoices/candidates')
        .set(auth(financeA))
        .expect(200);
      contract.assertResponse(
        'get',
        '/api/v1/finance/hospital-invoices/candidates',
        200,
        offered.body,
      );
      expect(offered.body).toEqual([
        expect.objectContaining({
          hospitalOrganizationId: hospital,
          tripCount: 2,
          totalPaise: total,
          firstInvoicedOn: today(),
          lastInvoicedOn: today(),
        }),
      ]);

      const draft = (body: object) =>
        http().post('/api/v1/finance/hospital-invoices').set(auth(financeA)).send(body);
      const period = { periodStart: today(), periodEnd: today() };
      await draft({
        hospitalOrganizationId: hospital,
        ...period,
        periodEnd: addDays(today(), 3),
      }).expect(400);
      await draft({
        hospitalOrganizationId: hospital,
        periodStart: addDays(today(), -1),
        periodEnd: addDays(today(), -2),
      }).expect(400);
      await draft({ hospitalOrganizationId: otherHospital, ...period }).expect(409); // no trips
      await draft({ hospitalOrganizationId: fleet, ...period }).expect(404); // not a hospital

      const created = await draft({ hospitalOrganizationId: hospital, ...period }).expect(201);
      contract.assertResponse('post', '/api/v1/finance/hospital-invoices', 201, created.body);
      draftId = created.body.id as string;
      // Once drafted, the trips are taken and the hospital is no longer offered.
      expect(
        (
          await http()
            .get('/api/v1/finance/hospital-invoices/candidates')
            .set(auth(financeA))
            .expect(200)
        ).body,
      ).toEqual([]);
      expect(created.body).toMatchObject({
        status: 'DRAFT',
        number: null,
        totalPaise: total,
        tripCount: 2,
      });
      expect(
        (created.body.lines as { bookingId: string }[]).map((l) => l.bookingId).sort(),
      ).toEqual([tripA, tripB].sort());
      // The same period again overlaps; the trips are taken.
      await draft({ hospitalOrganizationId: hospital, ...period }).expect(409);
    });

    it('issues with a number, then records one bank payment that settles every booking', async () => {
      const pay = (body: object, id = draftId) =>
        http()
          .post(`/api/v1/finance/hospital-invoices/${id}/payments`)
          .set(auth(financeA))
          .send(body);
      const reference = `NEFT-${randomInt(1e6, 9e6)}`;
      await pay({ reference, amountPaise: total }).expect(409); // still a draft

      const issued = await http()
        .post(`/api/v1/finance/hospital-invoices/${draftId}/issue`)
        .set(auth(financeA))
        .send({})
        .expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/hospital-invoices/{id}/issue',
        200,
        issued.body,
      );
      expect(issued.body.status).toBe('ISSUED');
      expect(issued.body.number).toMatch(/^HI\/\d{4}-\d{2}\/\d{6}$/);
      await http()
        .post(`/api/v1/finance/hospital-invoices/${draftId}/issue`)
        .set(auth(financeA))
        .send({})
        .expect(409);

      await pay({ reference, amountPaise: total - 100 }).expect(409); // must equal the total
      const paid = await pay({ reference, amountPaise: total }).expect(200);
      expect(paid.body).toMatchObject({ status: 'PAID', paidReference: reference });
      expect((await bill(tripA)).paymentStatus).toBe('PAID');
      expect((await bill(tripB)).paymentStatus).toBe('PAID');
      await pay({ reference, amountPaise: total }).expect(409); // already paid

      const list = await http()
        .get('/api/v1/finance/hospital-invoices?status=PAID')
        .set(auth(financeA))
        .expect(200);
      contract.assertResponse('get', '/api/v1/finance/hospital-invoices', 200, list.body);
      expect(list.body.items).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: draftId, tripCount: 2 })]),
      );
    });
  });

  describe('ledger adjustments (F-06)', () => {
    let booking: string;
    const adjust = (token: Tokens, body: object) =>
      http().post('/api/v1/finance/ledger/adjustments').set(auth(token)).send(body);
    const lines = [
      { account: 'CUSTOMER_RECEIVABLE', amountPaise: 500 },
      { account: 'PLATFORM_REVENUE', amountPaise: 500 },
    ];
    const entryCount = async () =>
      Number(
        (await db.query<{ n: string }[]>('SELECT count(*)::text AS n FROM ledger_entries'))[0].n,
      );

    beforeAll(async () => {
      booking = await completedTrip();
    });

    it('refuses what does not balance, has no reason, or has too few lines', async () => {
      await adjust(financeA, {
        bookingId: booking,
        reason: 'E2E',
        lines: [lines[0], { ...lines[1], amountPaise: 400 }],
      }).expect(400);
      await adjust(financeA, { bookingId: booking, reason: '   ', lines }).expect(400);
      await adjust(financeA, { bookingId: booking, reason: 'E2E', lines: [lines[0]] }).expect(400);
      await adjust(financeA, {
        bookingId: booking,
        reason: 'E2E',
        lines: [lines[0], { ...lines[1], amountPaise: 0 }],
      }).expect(400);
      await adjust(financeA, {
        reason: 'E2E',
        lines: [
          { account: 'PARTNER_PAYABLE', amountPaise: 500 },
          { account: 'TAX_PAYABLE', amountPaise: 500 },
        ],
      }).expect(400); // partner line with no partner
      await adjust(financeA, { bookingId: randomUUID(), reason: 'E2E', lines }).expect(404);
    });

    it('waits for a second person, posts new entries only, and never edits an old one', async () => {
      const before = await entryCount();
      const created = await adjust(financeA, {
        bookingId: booking,
        reason: 'E2E correction',
        lines,
      }).expect(201);
      contract.assertResponse('post', '/api/v1/finance/ledger/adjustments', 201, created.body);
      expect(created.body.outcome).toBe('PENDING');
      expect(await entryCount()).toBe(before); // nothing posted yet

      const pending = (
        await http()
          .get(`/api/v1/finance/ledger?bookingId=${booking}`)
          .set(auth(financeB))
          .expect(200)
      ).body;
      expect(pending.pendingAdjustments).toEqual([
        expect.objectContaining({
          id: created.body.id,
          reason: 'E2E correction',
          createdByUserId: financeAUserId,
        }),
      ]);

      const decide = (token: Tokens, what: 'approve' | 'reject') =>
        http()
          .post(`/api/v1/finance/ledger/adjustments/${created.body.id}/${what}`)
          .set(auth(token))
          .send({ reason: 'E2E: checked' });
      await decide(financeA, 'approve').expect(403); // not the maker
      await http()
        .post(`/api/v1/finance/ledger/adjustments/${created.body.id}/approve`)
        .set(auth(financeB))
        .send({})
        .expect(400); // a reason is needed
      const ok = await decide(financeB, 'approve').expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/ledger/adjustments/{id}/approve',
        200,
        ok.body,
      );
      expect(ok.body.status).toBe('APPROVED');
      expect(await entryCount()).toBe(before + 2);
      await decide(financeB, 'approve').expect(409); // already decided
      await decide(financeB, 'reject').expect(409);

      const posted = await db.query<{ adjustment_id: string; entry_type: string }[]>(
        `SELECT adjustment_id, entry_type FROM ledger_entries WHERE adjustment_id = $1`,
        [created.body.id],
      );
      expect(posted).toHaveLength(2);
      expect(posted.every((p) => p.entry_type === 'ADJUSTMENT')).toBe(true);
      const [audit] = await audits('ledger.adjustment_posted', created.body.id as string);
      expect(audit.reason).toBe('E2E: checked');
      expect(audit.metadata.selfDecided).toBe(false);

      // Existing rows can never be changed (the database refuses).
      await expect(
        db.query(`UPDATE ledger_entries SET amount_paise = 0 WHERE booking_id = $1`, [booking]),
      ).rejects.toThrow(/append-only/);
      await expect(
        db.query(`DELETE FROM ledger_entries WHERE booking_id = $1`, [booking]),
      ).rejects.toThrow(/append-only/);
    });

    it('posts nothing when the second person rejects', async () => {
      const before = await entryCount();
      const created = await adjust(financeA, {
        bookingId: booking,
        reason: 'E2E to reject',
        lines,
      }).expect(201);
      const rejected = await http()
        .post(`/api/v1/finance/ledger/adjustments/${created.body.id}/reject`)
        .set(auth(financeB))
        .send({ reason: 'E2E: not needed' })
        .expect(200);
      expect(rejected.body.status).toBe('REJECTED');
      expect(await entryCount()).toBe(before);
      const gone = (
        await http()
          .get(`/api/v1/finance/ledger?bookingId=${booking}`)
          .set(auth(financeA))
          .expect(200)
      ).body.pendingAdjustments as { id: string }[];
      expect(gone.find((p) => p.id === created.body.id)).toBeUndefined();
    });

    it('filters by booking, partner and account and pages the entries', async () => {
      const byPartner = await http()
        .get(`/api/v1/finance/ledger?organizationId=${fleet}&pageSize=2`)
        .set(auth(financeA))
        .expect(200);
      expect(byPartner.body).toMatchObject({ page: 1, pageSize: 2 });
      expect(byPartner.body.total).toBeGreaterThan(2);
      expect(byPartner.body.items).toHaveLength(2);
      const byAccount = await http()
        .get(`/api/v1/finance/ledger?account=TAX_PAYABLE`)
        .set(auth(financeA))
        .expect(200);
      expect(
        byAccount.body.items.every((e: { account: string }) => e.account === 'TAX_PAYABLE'),
      ).toBe(true);
      expect(byAccount.body.balances).toEqual([
        expect.objectContaining({ account: 'TAX_PAYABLE', side: 'CREDIT' }),
      ]);
      await http().get('/api/v1/finance/ledger?account=NOPE').set(auth(financeA)).expect(400);
      await http()
        .get('/api/v1/finance/ledger?bookingId=not-a-uuid')
        .set(auth(financeA))
        .expect(400);
    });
  });

  describe('invoices and documents (F-05)', () => {
    it('lists invoices, prints one as escaped HTML and resends the message', async () => {
      const trip = await completedTrip();
      const invoice = (await bill(trip)).invoice as { id: string; number: string };
      const list = await http()
        .get(`/api/v1/finance/invoices?q=${encodeURIComponent(invoice.number)}`)
        .set(auth(financeA))
        .expect(200);
      contract.assertResponse('get', '/api/v1/finance/invoices', 200, list.body);
      expect(list.body.items).toEqual([
        expect.objectContaining({ id: invoice.id, number: invoice.number, bookingId: trip }),
      ]);
      expect(list.body.total).toBe(1);

      const doc = await http()
        .get(`/api/v1/finance/invoices/${invoice.id}/document`)
        .set(auth(financeA))
        .expect(200);
      expect(doc.headers['content-type']).toContain('text/html');
      expect(doc.headers['content-security-policy']).toContain("default-src 'none'");
      expect(doc.text).toContain(invoice.number);
      expect(doc.text).toContain('OQ-022');
      expect(doc.text).not.toContain('<script');
      await http()
        .get(`/api/v1/finance/invoices/${randomUUID()}/document`)
        .set(auth(financeA))
        .expect(404);

      const resent = await http()
        .post(`/api/v1/finance/invoices/${invoice.id}/resend`)
        .set(auth(financeA))
        .send({})
        .expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/invoices/{invoiceId}/resend',
        200,
        resent.body,
      );
      expect(resent.body.queued).toBeGreaterThanOrEqual(1);
      expect(await audits('invoice.resent', invoice.id)).toHaveLength(1);
    });
  });

  describe('the tables hold a booking id and nothing copied from the booking', () => {
    const FINANCE_TABLES = [
      'credit_notes',
      'hospital_invoices',
      'hospital_invoice_lines',
      'ledger_adjustments',
      'document_sequences',
    ];
    const COPY_LIKE =
      /(pickup|destination|address|patient|phone|customer|requester|contact|category|channel|partner|hospital_name)/;

    it('has no column that copies a booking field, and booking_id is a foreign key', async () => {
      const cols = await db.query<{ table_name: string; column_name: string }[]>(
        `SELECT table_name, column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = ANY($1)`,
        [FINANCE_TABLES],
      );
      expect(cols.length).toBeGreaterThan(20);
      expect(cols.filter((c) => COPY_LIKE.test(c.column_name))).toEqual([]);

      const fks = await db.query<{ table_name: string; column_name: string; ref: string }[]>(
        `SELECT tc.table_name, kcu.column_name, ccu.table_name AS ref
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name
           JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
          WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_name = ANY($1)`,
        [FINANCE_TABLES],
      );
      for (const table of ['credit_notes', 'hospital_invoice_lines']) {
        expect(fks).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              table_name: table,
              column_name: 'booking_id',
              ref: 'bookings',
            }),
          ]),
        );
      }
    });
  });

  describe('audit', () => {
    it('gives every privileged Phase 4 action a reason or a sign-off reference', async () => {
      const rows = await db.query<{ action: string; missing: string }[]>(
        `SELECT action, count(*) FILTER (WHERE reason IS NULL OR btrim(reason) = '')::text AS missing
           FROM audit_logs
          WHERE action IN ('tariff.signed_off', 'tariff.activated', 'payment.refunded',
                           'billing.cancellation_charge', 'ledger.adjustment_proposed',
                           'ledger.adjustment_posted', 'ledger.adjustment_rejected')
          GROUP BY action`,
      );
      expect(rows.length).toBeGreaterThanOrEqual(6);
      for (const r of rows)
        expect({ action: r.action, missing: r.missing }).toEqual({
          action: r.action,
          missing: '0',
        });
    });

    it('keeps the audit hash chain intact', async () => {
      /* eslint-disable @typescript-eslint/no-require-imports */
      const { AuditService } =
        require('../src/modules/audit/audit.service') as typeof import('../src/modules/audit/audit.service');
      /* eslint-enable @typescript-eslint/no-require-imports */
      const chain = await app.get(AuditService).verifyChain();
      expect(chain.valid).toBe(true);
    });
  });
});
