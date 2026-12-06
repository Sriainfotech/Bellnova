import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import type { createContractValidator } from './support/openapi-contract';

/**
 * Gateway reconciliation, Phase 5 (F-08): import a gateway settlement file once, match its rows to captured
 * payments, raise the three kinds of exception, resolve each with an action and a reason, and move money only
 * through new ledger adjustments. Maker-checker is ON, so an adjustment waits for a second person.
 *
 * Open exceptions are counted across all files, so this suite needs a fresh *_test database.
 */
const devCode = () => process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9196${randomInt(10_000_000, 99_999_999)}`;
const HEADER = 'provider_reference,amount_paise,settled_on';

interface Tokens {
  accessToken: string;
}
interface Exception {
  id: string;
  kind: string;
  providerReference: string;
  status: string;
  allowedActions: string[];
  bookingId: string | null;
  fileAmountPaise: number;
  paymentAmountPaise: number | null;
}

describe('Gateway reconciliation: Phase 5 (e2e)', () => {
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
  let requester: string;

  const run = randomUUID().slice(0, 8);
  const ref = (name: string) => `gw_${run}_${name}`;
  const booking: Record<string, { id: string; reference: string }> = {};

  /** A booking and one payment against it, as the gateway flow would have left them. */
  const fixture = async (name: string, status: string, amountPaise: number, short: string) => {
    const reference = `E2E${short}${randomInt(100, 999)}`;
    const [{ id }] = await db.query<{ id: string }[]>(
      `INSERT INTO bookings (reference, channel, requested_by_user_id, service_category_code,
         pickup_location, pickup_address, destination_location, destination_address,
         status, idempotency_key, request_hash)
       VALUES ($1, 'PATIENT', $2, 'BLS', ST_GeogFromText('POINT(78.4867 17.385)'), 'E2E pickup',
         ST_GeogFromText('POINT(78.3489 17.44)'), 'E2E destination', 'COMPLETED', $3, repeat('a', 64))
       RETURNING id`,
      [reference, requester, `e2e-${randomUUID()}`],
    );
    await db.query(
      `INSERT INTO payments (booking_id, method, provider, provider_reference, amount_paise, status, captured_at)
       VALUES ($1, 'GATEWAY', 'test', $2, $3, $4::varchar, CASE WHEN $4::varchar = 'SUCCEEDED' THEN now() END)`,
      [id, ref(name), amountPaise, status],
    );
    booking[name] = { id, reference };
  };

  const csv = (rows: [string, number | string, string?][]) =>
    [HEADER, ...rows.map(([r, a, d]) => `${r},${a},${d ?? '2026-12-02'}`)].join('\r\n') + '\r\n';
  const upload = (fileName: string, content: string, token = financeA) =>
    http()
      .post('/api/v1/finance/reconciliation/imports')
      .set(auth(token))
      .send({ fileName, content });
  const resolve = (id: string, body: object, token = financeA) =>
    http()
      .post(`/api/v1/finance/reconciliation/exceptions/${id}/resolve`)
      .set(auth(token))
      .send(body);
  const audits = (action: string, entityId: string) =>
    db.query<
      { reason: string | null; actor_user_id: string | null; metadata: Record<string, unknown> }[]
    >(
      `SELECT reason, actor_user_id, metadata FROM audit_logs WHERE action = $1 AND entity_id = $2 ORDER BY sequence`,
      [action, entityId],
    );

  let content: string;
  let exceptions: Record<string, Exception> = {};

  beforeAll(async () => {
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
    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const phones = { a: newPhone(), b: newPhone(), q: newPhone() };
    financeAUserId = (await memberships.addMember(platform.id, phones.a, ['FINANCE'], null)).userId;
    await memberships.addMember(platform.id, phones.b, ['FINANCE'], null);
    await memberships.addMember(platform.id, phones.q, ['COMPLIANCE_QUALITY'], null);
    requester = financeAUserId;
    financeA = await login(phones.a);
    financeB = await login(phones.b);
    quality = await login(phones.q);
    patient = await login(newPhone());

    await fixture('ok1', 'SUCCEEDED', 100_000, 'A');
    await fixture('ok2', 'SUCCEEDED', 52_500, 'B');
    await fixture('mismatch1', 'SUCCEEDED', 80_000, 'C');
    await fixture('mismatch2', 'SUCCEEDED', 60_000, 'D');
    await fixture('pending', 'AUTHORISED', 40_000, 'E');
    content = csv([
      [ref('ok1'), 100_000],
      [ref('ok2'), 52_500],
      [ref('mismatch1'), 79_000], // the gateway settled less than was captured
      [ref('mismatch2'), 60_500],
      [ref('pending'), 40_000], // settled by the gateway, not captured here
      [ref('ghost1'), 25_000], // no such payment
      [ref('ghost2'), 18_000],
    ]);
  });

  afterAll(async () => {
    delete process.env.MAKER_CHECKER_ENABLED;
    await app?.close();
  });

  describe('who may do what', () => {
    const someId = randomUUID();
    it('refuses everyone without a finance role, and everyone not signed in', async () => {
      for (const who of [patient, quality]) {
        await http().get('/api/v1/finance/reconciliation/imports').set(auth(who)).expect(403);
        await http().get('/api/v1/finance/reconciliation/exceptions').set(auth(who)).expect(403);
        await upload('x.csv', csv([['a', 1]]), who).expect(403);
        await resolve(someId, { action: 'ACKNOWLEDGE', reason: 'x' }, who).expect(403);
      }
      await http().get('/api/v1/finance/reconciliation/imports').expect(401);
      await http().get('/api/v1/finance/reconciliation/exceptions').expect(401);
      await http().post('/api/v1/finance/reconciliation/imports').send({}).expect(401);
      await http()
        .post(`/api/v1/finance/reconciliation/exceptions/${someId}/resolve`)
        .send({})
        .expect(401);
    });
  });

  describe('import', () => {
    it('refuses a file it cannot read, naming the problem, and records nothing', async () => {
      await upload('', content).expect(400);
      await upload('x.csv', '').expect(400);
      await upload('x.csv', 'wrong,header\r\na,1\r\n').expect(400);
      await upload('x.csv', `${HEADER}\r\n`).expect(400); // no rows
      await upload('x.csv', csv([['r1', '12.50']])).expect(400); // not whole paise
      await upload(
        'x.csv',
        csv([
          ['r1', 100],
          ['r1', 100],
        ]),
      ).expect(400); // duplicate reference
      await upload('x.csv', csv([['r1', 100, 'tomorrow']])).expect(400);
      const bad = await upload('x.csv', csv([['r1', '-5']])).expect(400);
      expect(String(bad.body.message)).toMatch(/line 2/i);
      const [{ count }] = await db.query<{ count: string }[]>(
        `SELECT count(*)::text AS count FROM recon_imports`,
      );
      expect(count).toBe('0');
    });

    it('matches what it can and raises one exception per row that does not match', async () => {
      const res = await upload('gateway_2026-12-02.csv', content).expect(201);
      contract.assertResponse('post', '/api/v1/finance/reconciliation/imports', 201, res.body);
      expect(res.body.import).toMatchObject({
        fileName: 'gateway_2026-12-02.csv',
        rowCount: 7,
        matchedCount: 2,
        exceptionCount: 5,
        openExceptions: 5,
      });
      const list = res.body.exceptions as Exception[];
      expect(list.map((e) => e.kind).sort()).toEqual(
        [
          'AMOUNT_MISMATCH',
          'AMOUNT_MISMATCH',
          'NOT_CAPTURED',
          'UNKNOWN_REFERENCE',
          'UNKNOWN_REFERENCE',
        ].sort(),
      );
      exceptions = Object.fromEntries(list.map((e) => [e.providerReference, e]));
      expect(exceptions[ref('mismatch1')]).toMatchObject({
        fileAmountPaise: 79_000,
        paymentAmountPaise: 80_000,
        bookingId: booking.mismatch1.id,
        status: 'OPEN',
      });
      expect(exceptions[ref('ghost1')]).toMatchObject({
        paymentAmountPaise: null,
        bookingId: null,
      });
      expect(exceptions[ref('ghost1')].allowedActions).toEqual(
        expect.arrayContaining(['LINK_TO_BOOKING', 'ESCALATE_TO_GATEWAY']),
      );
      expect(exceptions[ref('ok1')]).toBeUndefined();

      const [audit] = await audits('recon.imported', res.body.import.id);
      expect(audit.actor_user_id).toBe(financeAUserId);
      expect(audit.metadata).toMatchObject({ rowCount: 7, exceptionCount: 5 });
    });

    it('the same file twice is a conflict, under any name', async () => {
      await upload('gateway_2026-12-02.csv', content).expect(409);
      await upload('renamed.csv', content, financeB).expect(409);
      const imports = await http()
        .get('/api/v1/finance/reconciliation/imports')
        .set(auth(financeB))
        .expect(200);
      contract.assertResponse('get', '/api/v1/finance/reconciliation/imports', 200, imports.body);
      expect(imports.body.total).toBe(1);
      expect(imports.body.items[0]).toMatchObject({ rowCount: 7, openExceptions: 5 });
    });

    it('lists open exceptions first, filtered and counted', async () => {
      const res = await http()
        .get('/api/v1/finance/reconciliation/exceptions?status=OPEN')
        .set(auth(financeB))
        .expect(200);
      contract.assertResponse('get', '/api/v1/finance/reconciliation/exceptions', 200, res.body);
      expect(res.body.open).toBe(5);
      expect(res.body.total).toBe(5);
      await http()
        .get('/api/v1/finance/reconciliation/exceptions?status=NOPE')
        .set(auth(financeB))
        .expect(400);
      const resolved = await http()
        .get('/api/v1/finance/reconciliation/exceptions?status=RESOLVED')
        .set(auth(financeB))
        .expect(200);
      expect(resolved.body.total).toBe(0);
    });
  });

  describe('resolve', () => {
    it('needs a valid action, a reason, and an action that fits the exception', async () => {
      const mismatch = exceptions[ref('mismatch1')];
      await resolve(mismatch.id, {}).expect(400);
      await resolve(mismatch.id, { action: 'ACKNOWLEDGE' }).expect(400); // no reason
      await resolve(mismatch.id, { action: 'ACKNOWLEDGE', reason: '   ' }).expect(400);
      await resolve(mismatch.id, { action: 'WAVE_IT_THROUGH', reason: 'x' }).expect(400);
      await resolve(mismatch.id, { action: 'LINK_TO_BOOKING', reason: 'x' }).expect(409); // wrong kind
      await resolve(exceptions[ref('ghost1')].id, { action: 'ADJUST_LEDGER', reason: 'x' }).expect(
        409,
      );
      await resolve(randomUUID(), { action: 'ACKNOWLEDGE', reason: 'x' }).expect(404);
      // Nothing above resolved anything.
      const open = await http()
        .get('/api/v1/finance/reconciliation/exceptions?status=OPEN')
        .set(auth(financeA))
        .expect(200);
      expect(open.body.open).toBe(5);
    });

    it('links an unknown reference to a booking, and refuses a booking that does not exist', async () => {
      const ghost = exceptions[ref('ghost1')];
      await resolve(ghost.id, { action: 'LINK_TO_BOOKING', reason: 'x' }).expect(400); // no reference
      await resolve(ghost.id, {
        action: 'LINK_TO_BOOKING',
        reason: 'x',
        bookingReference: 'NOSUCH00001',
      }).expect(404);
      const res = await resolve(ghost.id, {
        action: 'LINK_TO_BOOKING',
        reason: 'E2E: matches the pickup the desk described',
        bookingReference: booking.ok1.reference,
      }).expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/reconciliation/exceptions/{id}/resolve',
        200,
        res.body,
      );
      expect(res.body.exception).toMatchObject({
        status: 'RESOLVED',
        resolutionAction: 'LINK_TO_BOOKING',
        bookingId: booking.ok1.id,
        bookingReference: booking.ok1.reference,
      });
      expect(res.body.adjustmentOutcome).toBeNull();
      await resolve(ghost.id, { action: 'ACKNOWLEDGE', reason: 'again' }).expect(409); // already resolved
      const [audit] = await audits('recon.exception_resolved', ghost.id);
      expect(audit.reason).toBe('E2E: matches the pickup the desk described');
      expect(audit.actor_user_id).toBe(financeAUserId);
      expect(audit.metadata).toMatchObject({
        kind: 'UNKNOWN_REFERENCE',
        resolution: 'LINK_TO_BOOKING',
      });
    });

    it('escalates, disputes and acknowledges without touching the ledger', async () => {
      const entries = async () =>
        (
          await db.query<{ count: string }[]>(`SELECT count(*)::text AS count FROM ledger_entries`)
        )[0].count;
      const before = await entries();
      await resolve(exceptions[ref('ghost2')].id, {
        action: 'ESCALATE_TO_GATEWAY',
        reason: 'E2E: asked the gateway who paid this',
      }).expect(200);
      await resolve(exceptions[ref('pending')].id, {
        action: 'DISPUTE_WITH_GATEWAY',
        reason: 'E2E: gateway settled a payment we never captured',
      }).expect(200);
      await resolve(exceptions[ref('mismatch2')].id, {
        action: 'ACKNOWLEDGE',
        reason: 'E2E: a gateway rounding difference we accept',
      }).expect(200);
      expect(await entries()).toBe(before);
    });

    it('adjusts the ledger only through new, balanced entries, and a second person approves them', async () => {
      const mismatch = exceptions[ref('mismatch1')];
      const lines = [
        { account: 'CASH_AND_BANK', amountPaise: -1_000 },
        { account: 'PLATFORM_REVENUE', amountPaise: -1_000 },
      ];
      await resolve(mismatch.id, { action: 'ADJUST_LEDGER', reason: 'x' }).expect(400); // no lines
      await resolve(mismatch.id, {
        action: 'ADJUST_LEDGER',
        reason: 'x',
        lines: [{ account: 'CASH_AND_BANK', amountPaise: -1_000 }],
      }).expect(400); // one line
      await resolve(mismatch.id, {
        action: 'ADJUST_LEDGER',
        reason: 'x',
        lines: [
          { account: 'CASH_AND_BANK', amountPaise: -1_000 },
          { account: 'PLATFORM_REVENUE', amountPaise: -900 },
        ],
      }).expect(400); // does not balance
      // A refused adjustment does not leave the exception half-resolved.
      const stillOpen = await http()
        .get('/api/v1/finance/reconciliation/exceptions?status=OPEN')
        .set(auth(financeA))
        .expect(200);
      expect(stillOpen.body.items.map((e: Exception) => e.id)).toContain(mismatch.id);

      const before = await db.query<{ count: string }[]>(
        `SELECT count(*)::text AS count FROM ledger_entries WHERE booking_id = $1`,
        [booking.mismatch1.id],
      );
      const res = await resolve(mismatch.id, {
        action: 'ADJUST_LEDGER',
        reason: 'E2E: book the 1,000 paise the gateway kept',
        lines,
      }).expect(200);
      expect(res.body.exception).toMatchObject({
        status: 'RESOLVED',
        resolutionAction: 'ADJUST_LEDGER',
        resolutionAdjustmentId: expect.any(String),
      });
      expect(res.body.adjustmentOutcome).toBe('PENDING'); // maker-checker is on
      const adjustmentId = res.body.exception.resolutionAdjustmentId as string;

      // Nothing is posted until a different person approves.
      const posted = () =>
        db.query<{ count: string }[]>(
          `SELECT count(*)::text AS count FROM ledger_entries WHERE adjustment_id = $1`,
          [adjustmentId],
        );
      expect((await posted())[0].count).toBe('0');
      await http()
        .post(`/api/v1/finance/ledger/adjustments/${adjustmentId}/approve`)
        .set(auth(financeA))
        .send({ reason: 'E2E: approving my own' })
        .expect(403);
      await http()
        .post(`/api/v1/finance/ledger/adjustments/${adjustmentId}/approve`)
        .set(auth(financeB))
        .send({ reason: 'E2E: checked against the gateway statement' })
        .expect(200);
      expect((await posted())[0].count).toBe('2');
      const after = await db.query<{ count: string }[]>(
        `SELECT count(*)::text AS count FROM ledger_entries WHERE booking_id = $1`,
        [booking.mismatch1.id],
      );
      expect(Number(after[0].count)).toBe(Number(before[0].count) + 2); // new rows only

      const recon = await http()
        .get('/api/v1/finance/reconciliation')
        .set(auth(financeA))
        .expect(200);
      expect(recon.body.ledgerBalanced).toBe(true);
    });

    it('leaves no open exception once each one has an answer', async () => {
      const open = await http()
        .get('/api/v1/finance/reconciliation/exceptions?status=OPEN')
        .set(auth(financeB))
        .expect(200);
      expect(open.body).toMatchObject({ open: 0, total: 0, items: [] });
      const all = await http()
        .get('/api/v1/finance/reconciliation/exceptions')
        .set(auth(financeB))
        .expect(200);
      expect(all.body.total).toBe(5);
      expect((all.body.items as Exception[]).every((e) => e.status === 'RESOLVED')).toBe(true);
      const imports = await http()
        .get('/api/v1/finance/reconciliation/imports')
        .set(auth(financeB))
        .expect(200);
      expect(imports.body.items[0].openExceptions).toBe(0);
    });
  });
});
