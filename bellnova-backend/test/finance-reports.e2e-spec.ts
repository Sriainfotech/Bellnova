import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { todayIn } from '../src/modules/fleet/compliance-rules';
import type { createContractValidator } from './support/openapi-contract';

/**
 * Finance reports, Phase 5 (F-09): the four standard reports as JSON and as RFC 4180 CSV with a formula guard,
 * the period rules, the audit row for each generation and who may read them.
 *
 * Fixtures are inserted straight into the tables (illustrative values) so each report has a known answer.
 */
const devCode = () => process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9196${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');

interface Tokens {
  accessToken: string;
}
type Row = Record<string, string | number | null>;

describe('Finance reports: Phase 5 (e2e)', () => {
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

  let financeA: Tokens;
  let financeB: Tokens;
  let quality: Tokens;
  let patient: Tokens;
  let financeAUserId: string;
  let partner: string;
  const partnerName = `E2E Reports Fleet ${randomUUID().slice(0, 8)}`;
  const invoiceNumber = `E2E/${randomInt(100_000, 999_999)}`;
  // Starts with "=", so a spreadsheet would run it as a formula; unique so the suite can be run again.
  const formulaRef = `=${randomInt(100_000, 999_999)}`;
  /** Platform revenue already in the BLS row before this suite adds its own (other suites share the database). */
  let revenueBefore = { entries: 0, revenue_paise: 0 };

  const period = () => `from=${today()}&to=${today()}`;
  const report = (key: string, query = period(), token = financeA) =>
    http().get(`/api/v1/finance/reports/${key}?${query}`).set(auth(token));
  const audits = (key: string) =>
    db.query<{ actor_user_id: string | null; metadata: Record<string, unknown> }[]>(
      `SELECT actor_user_id, metadata FROM audit_logs
        WHERE action = 'finance.report_generated' AND metadata->>'report' = $1 ORDER BY sequence`,
      [key],
    );

  const booking = async (reference: string): Promise<string> => {
    const [{ id }] = await db.query<{ id: string }[]>(
      `INSERT INTO bookings (reference, channel, requested_by_user_id, service_category_code,
         pickup_location, pickup_address, destination_location, destination_address,
         status, idempotency_key, request_hash)
       VALUES ($1, 'PATIENT', $2, 'BLS', ST_GeogFromText('POINT(78.4867 17.385)'), 'E2E pickup',
         ST_GeogFromText('POINT(78.3489 17.44)'), 'E2E destination', 'COMPLETED', $3, repeat('a', 64))
       RETURNING id`,
      [reference, financeAUserId, `e2e-${randomUUID()}`],
    );
    return id;
  };

  beforeAll(async () => {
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
    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const phones = { sa: newPhone(), a: newPhone(), b: newPhone(), q: newPhone() };
    await memberships.addMember(platform.id, phones.sa, ['SUPER_ADMIN'], null);
    financeAUserId = (await memberships.addMember(platform.id, phones.a, ['FINANCE'], null)).userId;
    await memberships.addMember(platform.id, phones.b, ['FINANCE'], null);
    await memberships.addMember(platform.id, phones.q, ['COMPLIANCE_QUALITY'], null);
    const superAdmin = await login(phones.sa);
    financeA = await login(phones.a);
    financeB = await login(phones.b);
    quality = await login(phones.q);
    patient = await login(newPhone());

    partner = (
      await http()
        .post('/api/v1/organizations')
        .set(auth(superAdmin))
        .send({
          name: partnerName,
          type: 'FLEET_PARTNER',
          reason: 'E2E: set-up of a test organisation',
        })
        .expect(201)
    ).body.id as string;

    const baseline = await report('revenue-by-category').expect(200);
    const bls = (baseline.body.rows as Row[]).find((r) => r.service_category === 'BLS');
    revenueBefore = {
      entries: Number(bls?.entries ?? 0),
      revenue_paise: Number(bls?.revenue_paise ?? 0),
    };

    // GST: one invoice (taxable 1,000.00, tax 50.00).
    const invoiced = await booking(`E2R${randomInt(1000, 9999)}`);
    const [{ id: quoteId }] = await db.query<{ id: string }[]>(
      `INSERT INTO fare_quotes (booking_id, version, kind, inputs, lines, taxable_paise, tax_paise,
         pass_through_paise, rounding_paise, total_paise)
       VALUES ($1, 1, 'FINAL', '{}'::jsonb, '[]'::jsonb, 100000, 5000, 0, 0, 105000) RETURNING id`,
      [invoiced],
    );
    await db.query(
      `INSERT INTO invoices (number, booking_id, quote_id, payer_type, partner_organization_id,
         taxable_paise, tax_paise, pass_through_paise, total_paise)
       VALUES ($1, $2, $3, 'PATIENT', $4, 100000, 5000, 0, 105000)`,
      [invoiceNumber, invoiced, quoteId, partner],
    );
    // Revenue and payable for the same booking: a balanced posting.
    await db.query(
      `INSERT INTO ledger_entries (booking_id, organization_id, account, amount_paise, entry_type)
       VALUES ($1, NULL, 'CUSTOMER_RECEIVABLE', 105000, 'INVOICE'),
              ($1, NULL, 'PLATFORM_REVENUE', 10000, 'INVOICE'),
              ($1, $2, 'PARTNER_PAYABLE', 90000, 'INVOICE'),
              ($1, NULL, 'TAX_PAYABLE', 5000, 'INVOICE')`,
      [invoiced, partner],
    );
    // A failed payment whose text starts with characters a spreadsheet would run as a formula.
    const failed = await booking(formulaRef);
    await db.query(
      `INSERT INTO payments (booking_id, method, provider, provider_reference, amount_paise, status, failure_reason)
       VALUES ($1, 'GATEWAY', 'test', $2, 25000, 'FAILED', $3)`,
      [failed, `gw_fail_${randomUUID()}`, '+cmd|"calc" , twice'],
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('who may read them', () => {
    it('refuses everyone without a finance role, and everyone not signed in', async () => {
      for (const who of [patient, quality]) {
        await http().get('/api/v1/finance/reports').set(auth(who)).expect(403);
        await report('gst', period(), who).expect(403);
        await report('gst', `${period()}&format=csv`, who).expect(403);
      }
      await http().get('/api/v1/finance/reports').expect(401);
      await http().get(`/api/v1/finance/reports/gst?${period()}`).expect(401);
      expect(await audits('gst')).toHaveLength(0); // a refused request generates nothing
    });
  });

  describe('the list and the period', () => {
    it('lists the four reports', async () => {
      const res = await http().get('/api/v1/finance/reports').set(auth(financeB)).expect(200);
      contract.assertResponse('get', '/api/v1/finance/reports', 200, res.body);
      expect(res.body.map((r: { key: string }) => r.key)).toEqual([
        'gst',
        'revenue-by-category',
        'partner-payables',
        'payment-failures',
      ]);
    });

    it('refuses a report that does not exist and a period that makes no sense', async () => {
      await report('no-such-report').expect(404);
      await report('gst', 'from=2026-12-01').expect(400); // no end
      await report('gst', 'from=soon&to=today').expect(400);
      await report('gst', 'from=2026-02-30&to=2026-03-01').expect(400); // not a real date
      await report('gst', 'from=2026-12-02&to=2026-12-01').expect(400); // ends before it starts
      await report('gst', 'from=2024-01-01&to=2026-01-01').expect(400); // more than 366 days
      await report('gst', `${period()}&format=xml`).expect(400);
      // 366 days exactly is allowed.
      await report('gst', 'from=2025-01-01&to=2026-01-01').expect(200);
    });
  });

  describe('JSON', () => {
    it('GST: every invoice in the period with its taxable amount and tax, in whole paise', async () => {
      const res = await report('gst').expect(200);
      contract.assertResponse('get', '/api/v1/finance/reports/{key}', 200, res.body);
      expect(res.body).toMatchObject({
        key: 'gst',
        from: today(),
        to: today(),
        complete: true,
        placeholder: expect.any(Boolean),
      });
      expect(res.body.columns.map((c: { key: string }) => c.key)).toEqual([
        'invoice_number',
        'issued_on',
        'booking_reference',
        'payer_type',
        'taxable_paise',
        'tax_paise',
        'pass_through_paise',
        'total_paise',
      ]);
      const row = (res.body.rows as Row[]).find((r) => r.invoice_number === invoiceNumber);
      expect(row).toMatchObject({
        issued_on: today(),
        payer_type: 'PATIENT',
        taxable_paise: 100_000,
        tax_paise: 5_000,
        pass_through_paise: 0,
        total_paise: 105_000,
      });
    });

    it('GST for a period with no invoices is an empty, complete report', async () => {
      const res = await report('gst', 'from=2001-01-01&to=2001-01-31').expect(200);
      expect(res.body).toMatchObject({ rows: [], complete: true });
    });

    it('revenue by category: platform revenue posted to the ledger', async () => {
      const res = await report('revenue-by-category').expect(200);
      contract.assertResponse('get', '/api/v1/finance/reports/{key}', 200, res.body);
      const row = (res.body.rows as Row[]).find((r) => r.service_category === 'BLS');
      expect(row).toMatchObject({
        entries: revenueBefore.entries + 1,
        revenue_paise: revenueBefore.revenue_paise + 10_000,
      });
    });

    it('partner payables: movement in the period and the balance owed at its end', async () => {
      const res = await report('partner-payables').expect(200);
      const row = (res.body.rows as Row[]).find((r) => r.partner === partnerName);
      expect(row).toMatchObject({ movement_paise: 90_000, balance_at_end_paise: 90_000 });
      // Before the entry existed, nothing was owed.
      const before = await report('partner-payables', 'from=2001-01-01&to=2001-01-31').expect(200);
      expect((before.body.rows as Row[]).find((r) => r.partner === partnerName)).toBeUndefined();
    });

    it('payment failures: failed gateway payments with the reason', async () => {
      const res = await report('payment-failures').expect(200);
      const row = (res.body.rows as Row[]).find((r) => r.booking_reference === formulaRef);
      expect(row).toMatchObject({
        failed_on: today(),
        method: 'GATEWAY',
        amount_paise: 25_000,
        failure_reason: '+cmd|"calc" , twice',
      });
    });

    it('audits every generation: who, which report, which period, how many rows', async () => {
      const entries = await audits('gst');
      expect(entries.length).toBeGreaterThanOrEqual(2);
      const latest = entries[entries.length - 1];
      expect(latest.actor_user_id).toBe(financeAUserId);
      expect(latest.metadata).toMatchObject({
        report: 'gst',
        format: 'json',
        rowCount: expect.any(Number),
        complete: true,
      });
    });
  });

  describe('CSV', () => {
    const csv = async (key: string, token = financeA) =>
      report(key, `${period()}&format=csv`, token).expect(200);

    it('is a download with CRLF line ends and a header row of column keys', async () => {
      const res = await csv('gst');
      expect(res.headers['content-type']).toMatch(/^text\/csv/);
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="finance-gst-${today()}-${today()}.csv"`,
      );
      const text = res.text;
      expect(text.endsWith('\r\n')).toBe(true);
      const lines = text.split('\r\n');
      expect(lines[0]).toBe(
        'invoice_number,issued_on,booking_reference,payer_type,taxable_paise,tax_paise,pass_through_paise,total_paise',
      );
      const mine = lines.find((l) => l.startsWith(`${invoiceNumber},`));
      expect(mine).toBeDefined();
      expect(mine!.split(',').slice(4)).toEqual(['100000', '5000', '0', '105000']);
    });

    it('quotes cells with commas and quotes, and stops text from running as a formula', async () => {
      const text = (await csv('payment-failures')).text;
      const row = text.split('\r\n').find((l) => l.includes(formulaRef.slice(1)));
      expect(row).toBeDefined();
      // The booking reference starts with "=", the reason with "+": both are prefixed with an apostrophe.
      expect(row!.startsWith(`${today()},'${formulaRef},GATEWAY,25000,`)).toBe(true);
      // The reason has a quote and a comma, so it is quoted with the quote doubled.
      expect(row!.endsWith(`"'+cmd|""calc"" , twice"`)).toBe(true);
    });

    it('is audited like the JSON report', async () => {
      const before = (await audits('partner-payables')).length;
      await csv('partner-payables', financeB);
      const entries = await audits('partner-payables');
      expect(entries).toHaveLength(before + 1);
      expect(entries[entries.length - 1].metadata).toMatchObject({
        format: 'csv',
        report: 'partner-payables',
      });
    });
  });
});
