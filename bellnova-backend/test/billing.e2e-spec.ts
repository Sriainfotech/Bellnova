import type { INestApplication } from '@nestjs/common';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { addDays, todayIn } from '../src/modules/fleet/compliance-rules';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';
import { createTestApp } from './create-test-app';

const DEV_CODE = process.env.DEV_OTP_CODE as string;
const WEBHOOK_SECRET = process.env.PAYMENT_TEST_WEBHOOK_SECRET as string;
const newPhone = (): string => `+9196${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');

interface Tokens {
  accessToken: string;
}
interface Line {
  code: string;
  amountPaise: number;
}

const PICKUP = { lat: 17.385, lng: 78.4867, address: 'E2E billing pickup' };
const DESTINATION = { lat: 17.44, lng: 78.3489, address: 'E2E billing destination' };

/** Illustrative test values only; real tariffs are entered by finance. */
const STANDARD_TARIFF = {
  name: 'E2E BLS standard',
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

describe('Fares, invoices, payments, ledger and settlements (e2e)', () => {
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
  let finance: Tokens;
  let patient: Tokens;
  let deskAgent: Tokens;
  let driver: Tokens;
  let fleetOwner: Tokens;
  let hospital: string;
  let fleet: string;
  let vehicleId: string;
  const planIds: string[] = [];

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
  const financeBill = async (bookingId: string) =>
    (await http().get(`/api/v1/finance/bookings/${bookingId}/bill`).set(auth(finance)).expect(200))
      .body;
  /** DRAFT -> PENDING_SIGNOFF -> APPROVED -> ACTIVE (maker-checker is off in this suite, so one person may do all steps). */
  const publish = async (planId: string) => {
    await http()
      .post(`/api/v1/finance/tariffs/${planId}/submit`)
      .set(auth(finance))
      .send({})
      .expect(200);
    await http()
      .post(`/api/v1/finance/tariffs/${planId}/signoff`)
      .set(auth(finance))
      .send({ reference: 'E2E-SIGNOFF-1', effectiveFrom: today() })
      .expect(200);
    await http().post(`/api/v1/finance/tariffs/${planId}/activate`).set(auth(finance)).expect(200);
  };
  const sum = (lines: Line[]) => lines.reduce((s, l) => s + l.amountPaise, 0);
  const line = (lines: Line[], code: string) =>
    lines.find((l) => l.code === code)?.amountPaise ?? 0;

  /** Books as the patient (or hospital) and lets the driver accept. */
  async function bookAndAccept(token: Tokens, path = '/api/v1/bookings'): Promise<string> {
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
    const offer = (await http().get(driverPath('/offers/current')).set(auth(driver)).expect(200))
      .body.offer as {
      id: string;
    };
    await http()
      .post(driverPath(`/offers/${offer.id}/accept`))
      .set(auth(driver))
      .expect(200);
    return res.body.id as string;
  }

  /** Drives the trip; GPS fixes during ON_TRIP give a ~5 km path. */
  async function runTrip(bookingId: string, beforeArrival?: () => Promise<void>): Promise<void> {
    await status(bookingId, 'EN_ROUTE');
    await status(bookingId, 'ARRIVED');
    await status(bookingId, 'ON_TRIP');
    for (const lat of [17.385, 17.403, 17.43]) await beat(lat);
    if (beforeArrival) await beforeArrival();
    await status(bookingId, 'AT_DESTINATION');
    await status(bookingId, 'COMPLETED');
  }

  const webhook = (payload: Record<string, unknown>, secret = WEBHOOK_SECRET) => {
    const body = JSON.stringify(payload);
    return http()
      .post('/api/v1/payments/webhooks/test')
      .set('Content-Type', 'application/json')
      .set('x-test-signature', createHmac('sha256', secret).update(body).digest('hex'))
      .send(body);
  };

  beforeAll(async () => {
    app = await createTestApp();
    http = () => request(app.getHttpServer());
    db = app.get(DataSource);
    const memberships = app.get(MembershipsService);

    // Isolation inside the TEST database.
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
    const [saPhone, financePhone] = [newPhone(), newPhone()];
    await memberships.addMember(platform.id, saPhone, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, financePhone, ['FINANCE'], null);
    superAdmin = await login(saPhone);
    finance = await login(financePhone);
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
    hospital = await createOrg('E2E Billing Hospital', 'HOSPITAL');
    fleet = await createOrg('E2E Billing Fleet', 'FLEET_PARTNER');
    const deskPhone = newPhone();
    const ownerPhone = newPhone();
    const driverPhone = newPhone();
    await addMember(hospital, deskPhone, ['HOSPITAL_DESK_AGENT']);
    await addMember(fleet, ownerPhone, ['FLEET_OWNER']);
    const driverMembership = await addMember(fleet, driverPhone, ['DRIVER_EMT']);
    deskAgent = await login(deskPhone);
    fleetOwner = await login(ownerPhone);
    driver = await login(driverPhone);

    // Approved fleet seeded directly (approval workflow is covered by fleet.e2e-spec).
    await db.query(
      `INSERT INTO partner_profiles (organization_id, legal_name, registered_address, operating_city, compliance_status)
       VALUES ($1, 'E2E Billing Fleet Pvt Ltd', 'Hyderabad', 'Hyderabad', 'APPROVED')`,
      [fleet],
    );
    [{ id: vehicleId }] = await db.query<{ id: string }[]>(
      `INSERT INTO vehicles (organization_id, registration_number, service_category_code, compliance_status)
       VALUES ($1, $2, 'BLS', 'APPROVED') RETURNING id`,
      [fleet, `TS${randomInt(10, 99)}BL${randomInt(1000, 9999)}`],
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
    if (db) {
      if (planIds.length) {
        await db.query(
          `UPDATE tariff_plans SET status = 'RETIRED', retired_at = now() WHERE id = ANY($1::uuid[]) AND status = 'ACTIVE'`,
          [planIds],
        );
      }
      if (fleet)
        await db.query(
          `UPDATE vehicle_availability SET status = 'OFFLINE' WHERE organization_id = $1`,
          [fleet],
        );
    }
    await app?.close();
  });

  describe('tariffs and estimates', () => {
    const estimateBody = {
      serviceCategory: 'BLS',
      pickup: { lat: PICKUP.lat, lng: PICKUP.lng },
      destination: { lat: DESTINATION.lat, lng: DESTINATION.lng },
    };

    it('shows "quote required" when no tariff is active', async () => {
      const res = await http()
        .post('/api/v1/fares/estimate')
        .set(auth(patient))
        .send(estimateBody)
        .expect(200);
      expect(res.body).toEqual({ status: 'QUOTE_REQUIRED' });
    });

    it('lets only finance manage tariffs; drafts are not used; active plans are immutable', async () => {
      await http()
        .post('/api/v1/finance/tariffs')
        .set(auth(patient))
        .send(STANDARD_TARIFF)
        .expect(403);
      await http()
        .post('/api/v1/finance/tariffs')
        .set(auth(fleetOwner))
        .send(STANDARD_TARIFF)
        .expect(403);
      const plan = (
        await http()
          .post('/api/v1/finance/tariffs')
          .set(auth(finance))
          .send(STANDARD_TARIFF)
          .expect(201)
      ).body;
      planIds.push(plan.id as string);
      expect(plan.status).toBe('DRAFT');
      expect(
        (await http().post('/api/v1/fares/estimate').set(auth(patient)).send(estimateBody)).body
          .status,
      ).toBe('QUOTE_REQUIRED');

      // A draft cannot be published: it must be submitted and signed off first.
      await http()
        .post(`/api/v1/finance/tariffs/${plan.id}/activate`)
        .set(auth(finance))
        .expect(409);
      await publish(plan.id as string);
      await http()
        .put(`/api/v1/finance/tariffs/${plan.id}`)
        .set(auth(finance))
        .send(STANDARD_TARIFF)
        .expect(409);
    });

    it('estimates with straight line × road factor and an itemised breakdown', async () => {
      const res = await http()
        .post('/api/v1/fares/estimate')
        .set(auth(patient))
        .send(estimateBody)
        .expect(200);
      expect(res.body).toMatchObject({ status: 'ESTIMATED', isEstimate: true, currency: 'INR' });
      expect(sum(res.body.lines as Line[])).toBe(res.body.totalPaise);
      expect(res.body.totalPaise % 100).toBe(0);
      expect(res.body.distanceKm).toBeGreaterThan(15); // ~15.6 km straight × 1.3
    });

    it('uses the hospital contract rate for that hospital only', async () => {
      const contract = (
        await http()
          .post('/api/v1/finance/tariffs')
          .set(auth(finance))
          .send({
            ...STANDARD_TARIFF,
            name: 'E2E hospital contract',
            channel: 'HOSPITAL',
            hospitalOrganizationId: hospital,
            baseFarePaise: 30_000,
          })
          .expect(201)
      ).body;
      planIds.push(contract.id as string);
      await publish(contract.id as string);

      const hospitalEstimate = await http()
        .post(`/api/v1/organizations/${hospital}/fares/estimate`)
        .set(auth(deskAgent))
        .send(estimateBody)
        .expect(200);
      const patientEstimate = await http()
        .post('/api/v1/fares/estimate')
        .set(auth(patient))
        .send(estimateBody)
        .expect(200);
      expect(hospitalEstimate.body.tariffPlanId).toBe(contract.id);
      expect(patientEstimate.body.tariffPlanId).not.toBe(contract.id);
      expect(hospitalEstimate.body.totalPaise).toBeLessThan(patientEstimate.body.totalPaise);
    });
  });

  describe('tariff lifecycle (Phase 4)', () => {
    it('walks a plan through submit, sign-off and publish, refusing every skipped step', async () => {
      const draft = (
        await http()
          .post('/api/v1/finance/tariffs')
          .set(auth(finance))
          .send({
            ...STANDARD_TARIFF,
            name: 'E2E ALS lifecycle',
            serviceCategory: 'ALS',
            versionLabel: 'E2E-V1',
          })
          .expect(201)
      ).body;
      const id = draft.id as string;
      expect(draft).toMatchObject({
        status: 'DRAFT',
        versionLabel: 'E2E-V1',
        isPlaceholder: false,
      });
      const signoff = (body: Record<string, unknown>, token = finance) =>
        http().post(`/api/v1/finance/tariffs/${id}/signoff`).set(auth(token)).send(body);

      // Nothing can be signed off or published straight from a draft.
      await signoff({ reference: 'R-1', effectiveFrom: today() }).expect(409);
      const submitted = await http()
        .post(`/api/v1/finance/tariffs/${id}/submit`)
        .set(auth(finance))
        .send({})
        .expect(200);
      expect(submitted.body.status).toBe('PENDING_SIGNOFF');
      await http()
        .post(`/api/v1/finance/tariffs/${id}/submit`)
        .set(auth(finance))
        .send({})
        .expect(409);
      // Values are frozen once submitted.
      await http()
        .put(`/api/v1/finance/tariffs/${id}`)
        .set(auth(finance))
        .send(STANDARD_TARIFF)
        .expect(409);

      // The sign-off needs a reference and a real date, and finance approval rights.
      await signoff({ reference: '  ', effectiveFrom: today() }).expect(400);
      await signoff({ reference: 'R-1', effectiveFrom: '01/04/2027' }).expect(400);
      await signoff({ reference: 'R-1', effectiveFrom: today() }, fleetOwner).expect(403);
      await signoff({ reference: 'R-1', effectiveFrom: today() }, patient).expect(403);

      const future = addDays(today(), 30);
      const approved = await signoff({ reference: 'E2E-FUTURE', effectiveFrom: future }).expect(
        200,
      );
      expect(approved.body).toMatchObject({
        status: 'APPROVED',
        signoffReference: 'E2E-FUTURE',
        effectiveFrom: future,
      });

      // Before its effective date it cannot be published, and the answer says when it can.
      const early = await http()
        .post(`/api/v1/finance/tariffs/${id}/activate`)
        .set(auth(finance))
        .expect(409);
      expect(JSON.stringify(early.body)).toContain(future);
      // Only people who may approve can publish.
      await http().post(`/api/v1/finance/tariffs/${id}/activate`).set(auth(fleetOwner)).expect(403);

      // A preview works for a plan that is not published, with the same calculator as real quotes.
      const preview = await http()
        .post(`/api/v1/finance/tariffs/${id}/preview`)
        .set(auth(finance))
        .send({ distanceKm: 10, waitingMinutes: 0 })
        .expect(200);
      expect(preview.body).toMatchObject({
        taxablePaise: 66_000,
        taxPaise: 3_300,
        totalPaise: 69_300,
        isNight: false,
      });
      expect(sum(preview.body.lines as Line[])).toBe(69_300);
      await http()
        .post(`/api/v1/finance/tariffs/${id}/preview`)
        .set(auth(finance))
        .send({ distanceKm: -1, waitingMinutes: 0 })
        .expect(400);

      // Retire is allowed from any state but RETIRED; the second try is refused.
      await http()
        .post(`/api/v1/finance/tariffs/${id}/retire`)
        .set(auth(finance))
        .send({})
        .expect(200);
      await http()
        .post(`/api/v1/finance/tariffs/${id}/retire`)
        .set(auth(finance))
        .send({})
        .expect(409);

      const actions = await db.query<{ action: string; reason: string | null }[]>(
        `SELECT action, reason FROM audit_logs WHERE entity_id = $1 AND entity_type = 'tariff_plan' ORDER BY sequence`,
        [id],
      );
      expect(actions.map((a) => a.action)).toEqual([
        'tariff.created',
        'tariff.submitted',
        'tariff.signed_off',
        'tariff.retired',
      ]);
      expect(actions[2].reason).toBe('E2E-FUTURE');
    });

    it('lists plans with their version label, sign-off and state', async () => {
      const plans = (await http().get('/api/v1/finance/tariffs').set(auth(finance)).expect(200))
        .body as { versionLabel: string | null; status: string; serviceCategory: string }[];
      expect(plans.some((p) => p.versionLabel === 'E2E-V1' && p.status === 'RETIRED')).toBe(true);
      await http().get('/api/v1/finance/tariffs').set(auth(patient)).expect(403);
    });
  });

  describe('patient trip: estimate → final bill → approval → invoice → payment', () => {
    let bookingId: string;
    let additionalChargeId: string;

    it('records the estimate on the booking', async () => {
      bookingId = await bookAndAccept(patient);
      const view = (
        await http().get(`/api/v1/bookings/${bookingId}`).set(auth(patient)).expect(200)
      ).body;
      expect(view.fare).toMatchObject({
        status: 'ESTIMATED',
        estimatedTotalPaise: expect.any(Number),
        finalTotalPaise: null,
      });
    });

    it('bills the GPS distance, tolls at actuals, and holds additional charges for approval', async () => {
      await runTrip(bookingId, async () => {
        const add = (kind: string, amountPaise: number) =>
          http()
            .post(`/api/v1/organizations/${fleet}/driver/bookings/${bookingId}/adjustments`)
            .set(auth(driver))
            .send({ kind, amountPaise, reason: `E2E ${kind}` });
        expect((await add('TOLL', 7_500).expect(201)).body.status).toBe('APPROVED');
        const extra = await add('ADDITIONAL_CHARGE', 10_000).expect(201);
        expect(extra.body.status).toBe('PROPOSED');
        additionalChargeId = extra.body.id as string;
        await add('DISCOUNT', -100).expect(400); // crew cannot discount
      });

      const bill = await financeBill(bookingId);
      expect(bill.billingStatus).toBe('AWAITING_INVOICE');
      expect(bill.current).toMatchObject({ kind: 'FINAL', distanceSource: 'GPS' });
      const lines = bill.current.lines as Line[];
      expect(line(lines, 'TOLL')).toBe(7_500);
      expect(line(lines, 'ADDITIONAL_CHARGE')).toBe(0); // not yet approved
      expect(line(lines, 'DISTANCE')).toBeGreaterThan(0); // ~5 km GPS path, 2 km included
      expect(sum(lines)).toBe(bill.current.totalPaise);
      expect(bill.invoice).toBeNull(); // waits for the patient's decision
    });

    it('includes the additional charge once the patient approves; invoice needs a partner agreement', async () => {
      const res = await http()
        .post(`/api/v1/bookings/${bookingId}/adjustments/${additionalChargeId}/decision`)
        .set(auth(patient))
        .send({ approve: true })
        .expect(200);
      expect(line(res.body.current.lines as Line[], 'ADDITIONAL_CHARGE')).toBe(10_000);
      expect(res.body.current.version).toBeGreaterThan(2);
      expect(res.body).toMatchObject({
        needsReview: true,
        reviewReason: 'The partner has no active agreement',
      });

      const queue = (
        await http().get('/api/v1/finance/review-queue').set(auth(finance)).expect(200)
      ).body as { bookingId: string }[];
      expect(queue.map((q) => q.bookingId)).toContain(bookingId);
    });

    it('issues a sequential, immutable invoice with a balanced ledger posting', async () => {
      await http()
        .post(`/api/v1/finance/partners/${fleet}/agreements`)
        .set(auth(finance))
        .send({
          platformFeePercent: 10,
          platformFeeFixedPaise: 0,
          settlementCycle: 'DAYS_AFTER_TRIP',
          settlementDelayDays: 0,
          effectiveFrom: today(),
        })
        .expect(201);
      const bill = (
        await http()
          .post(`/api/v1/finance/bookings/${bookingId}/invoice`)
          .set(auth(finance))
          .expect(201)
      ).body;
      expect(bill.billingStatus).toBe('INVOICED');
      expect(bill.paymentStatus).toBe('UNPAID');
      expect(bill.invoice.number).toMatch(/^BN\/\d{4}-\d{2}\/\d{6}$/);
      expect(bill.invoice.totalPaise).toBe(bill.current.totalPaise);

      const ledger = await db.query<{ account: string; amount: string }[]>(
        `SELECT account, sum(amount_paise)::text AS amount FROM ledger_entries WHERE booking_id = $1 GROUP BY account`,
        [bookingId],
      );
      const by = Object.fromEntries(ledger.map((r) => [r.account, Number(r.amount)]));
      expect(by.CUSTOMER_RECEIVABLE).toBe(bill.invoice.totalPaise);
      expect(by.TAX_PAYABLE + by.PLATFORM_REVENUE + by.PARTNER_PAYABLE).toBe(
        bill.invoice.totalPaise,
      );

      for (const sql of [
        `UPDATE invoices SET total_paise = 1 WHERE booking_id = '${bookingId}'`,
        `DELETE FROM fare_quotes WHERE booking_id = '${bookingId}'`,
        `UPDATE ledger_entries SET amount_paise = 0 WHERE booking_id = '${bookingId}'`,
      ]) {
        await expect(db.query(sql)).rejects.toThrow(/append-only/);
      }
      await http()
        .post(`/api/v1/finance/bookings/${bookingId}/adjustments`)
        .set(auth(finance))
        .send({ kind: 'DISCOUNT', amountPaise: -500, reason: 'Too late' })
        .expect(409);
    });

    it('records crew cash and a bank transfer, rejecting overpayment', async () => {
      const bill = await financeBill(bookingId);
      const total = bill.invoice.totalPaise as number;
      await http()
        .post(`/api/v1/finance/bookings/${bookingId}/payments`)
        .set(auth(finance))
        .send({ method: 'BANK_TRANSFER', amountPaise: total + 100, reference: 'UTR-OVER-1' })
        .expect(409);

      await http()
        .post(`/api/v1/organizations/${fleet}/driver/bookings/${bookingId}/cash`)
        .set(auth(driver))
        .send({ amountPaise: 20_000 })
        .expect(201);
      expect((await financeBill(bookingId)).paymentStatus).toBe('PART_PAID');

      const paid = await http()
        .post(`/api/v1/finance/bookings/${bookingId}/payments`)
        .set(auth(finance))
        .send({
          method: 'BANK_TRANSFER',
          amountPaise: total - 20_000,
          reference: `UTR-${randomInt(1e6, 9e6)}`,
        })
        .expect(201);
      expect(paid.body).toMatchObject({ paymentStatus: 'PAID', balancePaise: 0 });

      const patientBill = (
        await http().get(`/api/v1/bookings/${bookingId}/bill`).set(auth(patient)).expect(200)
      ).body;
      expect(patientBill.paymentStatus).toBe('PAID');
      await http().get(`/api/v1/bookings/${bookingId}/bill`).set(auth(deskAgent)).expect(404);
    });

    it('refuses refunds of crew-collected cash', async () => {
      const [cash] = await db.query<{ id: string }[]>(
        `SELECT id FROM payments WHERE booking_id = $1 AND collected_by = 'CREW'`,
        [bookingId],
      );
      await http()
        .post(`/api/v1/finance/payments/${cash.id}/refunds`)
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .set(auth(finance))
        .send({ amountPaise: 100, reason: 'test' })
        .expect(409);
    });
  });

  describe('gateway webhook, refunds and hospital credit', () => {
    let bookingId: string;

    it('auto-invoices at completion when nothing is pending', async () => {
      bookingId = await bookAndAccept(patient);
      await runTrip(bookingId);
      const bill = await financeBill(bookingId);
      expect(bill).toMatchObject({
        billingStatus: 'INVOICED',
        paymentStatus: 'UNPAID',
        needsReview: false,
      });
    });

    it('verifies signatures and records each gateway event exactly once', async () => {
      const total = (await financeBill(bookingId)).invoice.totalPaise as number;
      const event = {
        eventId: `evt_${randomUUID()}`,
        type: 'payment.succeeded',
        bookingId,
        amountPaise: total,
        reference: `pay_${randomUUID()}`,
      };

      await webhook(event, 'wrong-secret-wrong-secret-wrong-secret').expect(401);
      expect((await webhook(event).expect(200)).body).toEqual({
        outcome: 'PAYMENT_RECORDED',
        duplicate: false,
      });
      expect((await webhook(event).expect(200)).body.duplicate).toBe(true);
      // Same payment reference under a new event id is still not double-counted.
      expect(
        (await webhook({ ...event, eventId: `evt_${randomUUID()}` }).expect(200)).body.duplicate,
      ).toBe(true);

      const [{ count }] = await db.query<{ count: string }[]>(
        `SELECT count(*)::text AS count FROM payments WHERE booking_id = $1`,
        [bookingId],
      );
      expect(Number(count)).toBe(1);
      expect((await financeBill(bookingId)).paymentStatus).toBe('PAID');
    });

    it('refunds only what was paid: reason and key required, credit note, reversing entries, once per key', async () => {
      const [payment] = await db.query<{ id: string; amount_paise: string }[]>(
        'SELECT id, amount_paise FROM payments WHERE booking_id = $1',
        [bookingId],
      );
      const path = `/api/v1/finance/payments/${payment.id}/refunds`;
      const key = `e2e-refund-${randomUUID()}`;
      await http()
        .post(path)
        .set(auth(patient))
        .set('Idempotency-Key', key)
        .send({ amountPaise: 100, reason: 'x' })
        .expect(403);
      // No key, no reason, a blank reason: all refused before anything happens.
      await http()
        .post(path)
        .set(auth(finance))
        .send({ amountPaise: 100, reason: 'No key' })
        .expect(400);
      await http()
        .post(path)
        .set(auth(finance))
        .set('Idempotency-Key', key)
        .send({ amountPaise: 100 })
        .expect(400);
      await http()
        .post(path)
        .set(auth(finance))
        .set('Idempotency-Key', key)
        .send({ amountPaise: 100, reason: '   ' })
        .expect(400);
      // More than was paid: 409, and the 409 names the amount that can still be refunded.
      const tooMuch = await http()
        .post(path)
        .set(auth(finance))
        .set('Idempotency-Key', `e2e-refund-${randomUUID()}`)
        .send({ amountPaise: Number(payment.amount_paise) + 1, reason: 'Too much' })
        .expect(409);
      expect(JSON.stringify(tooMuch.body)).toContain(`${payment.amount_paise} paise`);

      const first = await http()
        .post(path)
        .set(auth(finance))
        .set('Idempotency-Key', key)
        .send({ amountPaise: 10_000, reason: 'Goodwill (authorised)' })
        .expect(201);
      expect(first.body).toMatchObject({ amountPaise: 10_000, gatewayMode: 'mock' });
      expect(first.body.creditNoteNumber).toMatch(/^CN\/\d{4}-\d{2}\/\d{6}$/);
      expect(first.headers['idempotent-replay']).toBeUndefined();

      // Same key, same request: the stored answer comes back and nothing is refunded twice.
      const replay = await http()
        .post(path)
        .set(auth(finance))
        .set('Idempotency-Key', key)
        .send({ amountPaise: 10_000, reason: 'Goodwill (authorised)' })
        .expect(201);
      expect(replay.headers['idempotent-replay']).toBe('true');
      expect(replay.body.refundId).toBe(first.body.refundId);
      // Same key, different request: refused.
      await http()
        .post(path)
        .set(auth(finance))
        .set('Idempotency-Key', key)
        .send({ amountPaise: 20_000, reason: 'Goodwill (authorised)' })
        .expect(409);

      expect((await financeBill(bookingId)).paymentStatus).toBe('PART_PAID');
      const [{ refunded, notes }] = await db.query<{ refunded: string; notes: string }[]>(
        `SELECT (SELECT refunded_paise::text FROM payments WHERE id = $1) AS refunded,
                (SELECT count(*)::text FROM credit_notes WHERE refund_id = $2) AS notes`,
        [payment.id, first.body.refundId],
      );
      expect(refunded).toBe('10000');
      expect(notes).toBe('1');

      // The refund posts reversing entries that sum to zero, and its audit row carries the reason.
      const entries = await db.query<{ account: string; amount_paise: string }[]>(
        `SELECT account, amount_paise::text FROM ledger_entries WHERE refund_id = $1 ORDER BY id`,
        [first.body.refundId],
      );
      expect(entries.map((e) => [e.account, Number(e.amount_paise)])).toEqual([
        ['CASH_AND_BANK', -10_000],
        ['CUSTOMER_RECEIVABLE', 10_000],
      ]);
      const [audit] = await db.query<{ reason: string }[]>(
        `SELECT reason FROM audit_logs WHERE action = 'payment.refunded' AND entity_id = $1 ORDER BY sequence DESC LIMIT 1`,
        [bookingId],
      );
      expect(audit.reason).toBe('Goodwill (authorised)');
    });

    it('numbers credit notes one after another within the financial year', async () => {
      const notes = await db.query<{ number: string }[]>(
        `SELECT number FROM credit_notes ORDER BY number`,
      );
      const numbers = notes.map((n) => Number(n.number.split('/')[2]));
      expect(new Set(numbers).size).toBe(numbers.length);
    });

    it('puts hospital bookings on credit until the hospital pays', async () => {
      const hospitalBooking = await bookAndAccept(
        deskAgent,
        `/api/v1/organizations/${hospital}/bookings`,
      );
      await runTrip(hospitalBooking);
      const bill = (
        await http()
          .get(`/api/v1/organizations/${hospital}/bookings/${hospitalBooking}/bill`)
          .set(auth(deskAgent))
          .expect(200)
      ).body;
      expect(bill).toMatchObject({ billingStatus: 'INVOICED', paymentStatus: 'ON_CREDIT' });
      const [plan] = await db.query<{ tariff_plan_id: string }[]>(
        'SELECT tariff_plan_id FROM booking_financials WHERE booking_id = $1',
        [hospitalBooking],
      );
      expect(plan.tariff_plan_id).toBe(planIds[1]); // the contract plan

      await http()
        .post(`/api/v1/finance/bookings/${hospitalBooking}/payments`)
        .set(auth(finance))
        .send({
          method: 'BANK_TRANSFER',
          amountPaise: bill.invoice.totalPaise,
          reference: `NEFT-${randomInt(1e6, 9e6)}`,
        })
        .expect(201);
      expect((await financeBill(hospitalBooking)).paymentStatus).toBe('PAID');
    });

    it('marks a cancelled booking as not billable', async () => {
      await beat(17.39);
      const res = await http()
        .post('/api/v1/bookings')
        .set(auth(patient))
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .send({
          serviceCategory: 'BLS',
          pickup: PICKUP,
          destination: DESTINATION,
          contactPhone: '+919900022233',
        })
        .expect(201);
      await http()
        .post(`/api/v1/bookings/${res.body.id}/cancel`)
        .set(auth(patient))
        .send({ reasonCode: 'NO_LONGER_REQUIRED' })
        .expect(200);
      expect((await financeBill(res.body.id as string)).billingStatus).toBe('NOT_BILLABLE');
    });
  });

  describe('partner statement, settlement and reconciliation', () => {
    it('shows the fleet owner its own statement only', async () => {
      const res = await http()
        .get(`/api/v1/organizations/${fleet}/settlements/statement`)
        .set(auth(fleetOwner))
        .expect(200);
      expect(res.body.unsettled.length).toBeGreaterThan(0);
      expect(res.body.balancePaise).toBe(
        (res.body.unsettled as { amountPaise: number }[]).reduce((s, e) => s + e.amountPaise, 0),
      );
      await http()
        .get(`/api/v1/organizations/${fleet}/settlements/statement`)
        .set(auth(driver))
        .expect(403);
      await http()
        .get(`/api/v1/organizations/${fleet}/settlements/statement`)
        .set(auth(deskAgent))
        .expect(403);
    });

    it('settles due entries once: DRAFT → APPROVED → PAID', async () => {
      const before = (
        await http()
          .get(`/api/v1/finance/partners/${fleet}/statement`)
          .set(auth(finance))
          .expect(200)
      ).body;
      const batch = (
        await http()
          .post(`/api/v1/finance/partners/${fleet}/settlements`)
          .set(auth(finance))
          .send({ cutoffDate: today() })
          .expect(201)
      ).body;
      expect(batch).toMatchObject({
        status: 'DRAFT',
        totalPayablePaise: before.balancePaise,
        entryCount: before.unsettled.length,
      });
      await http()
        .post(`/api/v1/finance/partners/${fleet}/settlements`)
        .set(auth(finance))
        .send({ cutoffDate: today() })
        .expect(409);
      await http()
        .post(`/api/v1/finance/settlements/${batch.id}/paid`)
        .set(auth(finance))
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .send({ payoutReference: 'UTR-EARLY' })
        .expect(409);
      await http()
        .post(`/api/v1/finance/settlements/${batch.id}/approve`)
        .set(auth(finance))
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .send({})
        .expect(200);
      await http()
        .post(`/api/v1/finance/settlements/${batch.id}/paid`)
        .set(auth(finance))
        .set('Idempotency-Key', `e2e-${randomUUID()}`)
        .send({ payoutReference: `UTR-${randomInt(1e6, 9e6)}` })
        .expect(200);

      const after = (
        await http()
          .get(`/api/v1/organizations/${fleet}/settlements/statement`)
          .set(auth(fleetOwner))
          .expect(200)
      ).body;
      expect(after.balancePaise).toBe(0);
      expect(after.unsettled).toEqual([]);
      expect(after.batches[0]).toMatchObject({ status: 'PAID' });
      // E5.12 (Fleet Portal contract): Phase 5 only ADDED fields. Every earlier one is still here, unchanged.
      expect(Object.keys(after).sort()).toEqual(
        ['adjustments', 'balancePaise', 'batches', 'cycles', 'organizationId', 'unsettled'].sort(),
      );
      for (const earlier of [
        'id',
        'cutoffDate',
        'status',
        'totalPayablePaise',
        'entryCount',
        'payoutReference',
        'createdAt',
        'paidAt',
      ]) {
        expect(after.batches[0]).toHaveProperty(earlier);
      }
      expect(after.batches[0]).toMatchObject({ held: false, adjustmentPaise: 0, cycleId: null });
    });

    it('reconciles: the ledger balances and this run has no exceptions', async () => {
      const res = await http()
        .get('/api/v1/finance/reconciliation?onlyExceptions=false')
        .set(auth(finance))
        .expect(200);
      expect(res.body.ledgerBalanced).toBe(true);
      const ours = await db.query<{ number: string }[]>(
        `SELECT i.number FROM invoices i WHERE i.partner_organization_id = $1`,
        [fleet],
      );
      const exceptions = (
        await http()
          .get('/api/v1/finance/reconciliation?onlyExceptions=true')
          .set(auth(finance))
          .expect(200)
      ).body.invoices as { invoiceNumber: string }[];
      for (const { number } of ours) {
        expect(exceptions.map((e) => e.invoiceNumber)).not.toContain(number);
      }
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
