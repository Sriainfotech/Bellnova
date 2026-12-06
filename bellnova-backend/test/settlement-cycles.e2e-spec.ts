import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { todayIn } from '../src/modules/fleet/compliance-rules';
import type { createContractValidator } from './support/openapi-contract';

/**
 * Settlement cycles, Phase 5 (F-07): open, calculate (idempotent, suspended partner held), adjustments and
 * holds with reasons, four-eyes approval, payout through the mock bank adapter (502 on refusal, replay safe),
 * ledger effect, the partner statement and authorisation. Maker-checker is ON and the mock bank is configured
 * for this whole suite (both are read at start-up).
 *
 * One cycle covers today, so this suite needs a fresh *_test database (see CLAUDE.md, Gotchas).
 */
const devCode = () => process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9196${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');

interface Tokens {
  accessToken: string;
}

describe('Settlement cycles: Phase 5 (e2e)', () => {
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
  const key = () => `e2e-cyc-${randomUUID()}`;

  let superAdmin: Tokens;
  let financeA: Tokens; // calculates
  let financeB: Tokens; // approves
  let quality: Tokens;
  let patient: Tokens;
  let owner1: Tokens;
  let owner2: Tokens;
  let financeAUserId: string;
  let financeBUserId: string;
  let p1: string; // paid in the cycle, has an adjustment
  let p2: string; // suspended: held automatically
  let p3: string; // nothing due: skipped
  let cycleId: string;
  let p1Batch: string;
  let p2Batch: string;

  const P1_DUE = [100_000, 50_000];
  const P2_DUE = [30_000];
  const ADJUSTMENT = -5_000;

  const audits = (action: string, entityId?: string) =>
    db.query<
      { reason: string | null; actor_user_id: string | null; metadata: Record<string, unknown> }[]
    >(
      `SELECT reason, actor_user_id, metadata FROM audit_logs
        WHERE action = $1 ${entityId ? 'AND entity_id = $2' : ''} ORDER BY sequence`,
      entityId ? [action, entityId] : [action],
    );
  const detail = async (id = cycleId, token = financeA) =>
    (await http().get(`/api/v1/finance/settlement-cycles/${id}`).set(auth(token)).expect(200)).body;
  const line = (cycle: { batches: { id: string }[] }, batchId: string) =>
    cycle.batches.find((b) => b.id === batchId);
  const cycleMaker = async (column: string): Promise<string | null> => {
    const [row] = await db.query<Record<string, string | null>[]>(
      `SELECT ${column} AS who FROM settlement_cycles WHERE id = $1`,
      [cycleId],
    );
    return row.who;
  };
  const ledgerSum = async (org: string, account: string, entryType?: string): Promise<number> => {
    const [row] = await db.query<{ total: string }[]>(
      `SELECT COALESCE(sum(amount_paise), 0)::text AS total FROM ledger_entries
        WHERE organization_id = $1 AND account = $2 ${entryType ? `AND entry_type = '${entryType}'` : ''}`,
      [org, account],
    );
    return Number(row.total);
  };
  /** A balanced pair of ledger entries: what the partner is owed (illustrative test values). */
  const owe = async (org: string, amounts: number[]) => {
    for (const amount of amounts) {
      await db.query(
        `INSERT INTO ledger_entries (organization_id, account, amount_paise, entry_type)
         VALUES (NULL, 'CUSTOMER_RECEIVABLE', $2, 'INVOICE'), ($1, 'PARTNER_PAYABLE', $2, 'INVOICE')`,
        [org, amount],
      );
    }
  };

  beforeAll(async () => {
    // Configuration is validated when AppModule is first imported, so set the flags first and import after.
    process.env.MAKER_CHECKER_ENABLED = 'true';
    process.env.PAYOUT_PROVIDER = 'test';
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
    financeBUserId = (await memberships.addMember(platform.id, phones.b, ['FINANCE'], null)).userId;
    await memberships.addMember(platform.id, phones.q, ['COMPLIANCE_QUALITY'], null);
    superAdmin = await login(phones.sa);
    financeA = await login(phones.a);
    financeB = await login(phones.b);
    quality = await login(phones.q);
    patient = await login(newPhone());

    const createOrg = async (name: string) =>
      (
        await http()
          .post('/api/v1/organizations')
          .set(auth(superAdmin))
          .send({ name, type: 'FLEET_PARTNER', reason: 'E2E: set-up of a test organisation' })
          .expect(201)
      ).body.id as string;
    p1 = await createOrg('E2E Cycle Fleet One');
    p2 = await createOrg('E2E Cycle Fleet Two');
    p3 = await createOrg('E2E Cycle Fleet Three');
    const ownerPhones = [newPhone(), newPhone()];
    for (const [org, phone] of [
      [p1, ownerPhones[0]],
      [p2, ownerPhones[1]],
    ] as const) {
      await http()
        .post(`/api/v1/organizations/${org}/memberships`)
        .set(auth(superAdmin))
        .send({ phone, roles: ['FLEET_OWNER'] })
        .expect(201);
    }
    owner1 = await login(ownerPhones[0]);
    owner2 = await login(ownerPhones[1]);

    // Illustrative agreement: weekly cycle, nothing is held back (placeholder, not a signed-off value).
    for (const org of [p1, p2, p3]) {
      await http()
        .post(`/api/v1/finance/partners/${org}/agreements`)
        .set(auth(financeA))
        .send({
          platformFeePercent: 10,
          platformFeeFixedPaise: 0,
          settlementCycle: 'WEEKLY',
          settlementDelayDays: 0,
          effectiveFrom: today(),
        })
        .expect(201);
    }
    await owe(p1, P1_DUE);
    await owe(p2, P2_DUE);
    await db.query(`UPDATE organizations SET status = 'SUSPENDED' WHERE id = $1`, [p2]);
  });

  afterAll(async () => {
    delete process.env.MAKER_CHECKER_ENABLED;
    delete process.env.PAYOUT_PROVIDER;
    await app?.close();
  });

  // ---------------------------------------------------------------------------------------------

  describe('who may do what', () => {
    const someId = randomUUID();
    const reads = [
      '/api/v1/finance/settlement-cycles',
      `/api/v1/finance/settlement-cycles/${someId}`,
    ];
    const writes: [string, object][] = [
      ['/api/v1/finance/settlement-cycles', {}],
      [`/api/v1/finance/settlement-cycles/${someId}/calculate`, {}],
      [`/api/v1/finance/settlement-cycles/${someId}/approve`, {}],
      [`/api/v1/finance/settlement-cycles/${someId}/paid`, {}],
      [`/api/v1/finance/settlements/${someId}/approve`, {}],
      [`/api/v1/finance/settlements/${someId}/paid`, { payoutReference: 'x' }],
      [`/api/v1/finance/settlements/${someId}/hold`, { held: true, reason: 'x' }],
      [`/api/v1/finance/settlements/${someId}/adjustments`, { amountPaise: 1, reason: 'x' }],
    ];

    it('refuses everyone without a finance role, and everyone not signed in', async () => {
      for (const who of [patient, owner1, quality]) {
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
      for (const path of reads) await http().get(path).expect(401);
      for (const [path, body] of writes) await http().post(path).send(body).expect(401);
    });
  });

  describe('open a cycle', () => {
    it('refuses dates that make no sense and never defaults one', async () => {
      const open = (body: object) =>
        http().post('/api/v1/finance/settlement-cycles').set(auth(financeA)).send(body);
      await open({}).expect(400);
      await open({ periodStart: today(), periodEnd: today() }).expect(400); // payout date missing
      await open({ periodStart: 'soon', periodEnd: today(), payoutDate: today() }).expect(400);
      await open({
        periodStart: '2999-01-01',
        periodEnd: '2999-01-31',
        payoutDate: '2999-02-01',
      }).expect(400); // ends in the future
      await open({ periodStart: today(), periodEnd: '2000-01-01', payoutDate: today() }).expect(
        400,
      );
    });

    it('opens one cycle for the period, and a second one over the same days is a conflict', async () => {
      const res = await http()
        .post('/api/v1/finance/settlement-cycles')
        .set(auth(financeA))
        .send({ periodStart: today(), periodEnd: today(), payoutDate: today() })
        .expect(201);
      contract.assertResponse('post', '/api/v1/finance/settlement-cycles', 201, res.body);
      expect(res.body).toMatchObject({
        status: 'OPEN',
        batchCount: 0,
        payoutAdapterMode: 'mock',
        batches: [],
      });
      cycleId = res.body.id as string;

      await http()
        .post('/api/v1/finance/settlement-cycles')
        .set(auth(financeB))
        .send({ periodStart: today(), periodEnd: today(), payoutDate: today() })
        .expect(409);

      const list = await http()
        .get('/api/v1/finance/settlement-cycles?status=OPEN')
        .set(auth(financeB))
        .expect(200);
      contract.assertResponse('get', '/api/v1/finance/settlement-cycles', 200, list.body);
      expect(list.body.items.map((c: { id: string }) => c.id)).toContain(cycleId);
      await http()
        .get(`/api/v1/finance/settlement-cycles/${randomUUID()}`)
        .set(auth(financeA))
        .expect(404);
      const [opened] = await audits('settlement_cycle.opened', cycleId);
      expect(opened.actor_user_id).toBe(financeAUserId);
    });

    it('cannot be approved or paid before it is calculated', async () => {
      await http()
        .post(`/api/v1/finance/settlement-cycles/${cycleId}/approve`)
        .set(auth(financeB))
        .set('Idempotency-Key', key())
        .send({})
        .expect(409);
      await http()
        .post(`/api/v1/finance/settlement-cycles/${cycleId}/paid`)
        .set(auth(financeB))
        .set('Idempotency-Key', key())
        .send({})
        .expect(409);
    });
  });

  describe('calculate', () => {
    it('makes one DRAFT batch per partner with something due; a suspended partner starts on hold', async () => {
      const res = await http()
        .post(`/api/v1/finance/settlement-cycles/${cycleId}/calculate`)
        .set(auth(financeA))
        .expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/settlement-cycles/{id}/calculate',
        200,
        res.body,
      );
      expect(res.body.cycle.status).toBe('CALCULATED');
      // The name is null here (test users have no display name); the id is what four-eyes uses.
      expect(await cycleMaker('calculated_by_user_id')).toBe(financeAUserId);

      const batches = res.body.cycle.batches as {
        id: string;
        organizationId: string;
        status: string;
        held: boolean;
        holdReason: string | null;
        totalPayablePaise: number;
        entryCount: number;
      }[];
      const one = batches.find((b) => b.organizationId === p1)!;
      const two = batches.find((b) => b.organizationId === p2)!;
      expect(one).toMatchObject({
        status: 'DRAFT',
        held: false,
        totalPayablePaise: P1_DUE.reduce((s, n) => s + n, 0),
        entryCount: 2,
      });
      expect(two).toMatchObject({
        status: 'DRAFT',
        held: true,
        holdReason: expect.stringMatching(/suspended/i),
        totalPayablePaise: P2_DUE[0],
      });
      expect(batches.find((b) => b.organizationId === p3)).toBeUndefined();
      expect(res.body.skipped).toEqual(
        expect.arrayContaining([expect.objectContaining({ organizationId: p3 })]),
      );
      p1Batch = one.id;
      p2Batch = two.id;
    });

    it('repeating it creates nothing twice', async () => {
      const before = await detail();
      const again = await http()
        .post(`/api/v1/finance/settlement-cycles/${cycleId}/calculate`)
        .set(auth(financeB))
        .expect(200);
      expect(again.body.createdBatches).toBe(0);
      expect(again.body.cycle.batches).toHaveLength(before.batches.length);
      const [{ count }] = await db.query<{ count: string }[]>(
        `SELECT count(*)::text AS count FROM settlement_batches WHERE cycle_id = $1 AND organization_id = $2`,
        [cycleId, p1],
      );
      expect(count).toBe('1');
      // The calculator stays the person who first calculated it.
      expect(await cycleMaker('calculated_by_user_id')).toBe(financeAUserId);
    });
  });

  describe('holds and adjustments', () => {
    const hold = (batch: string, body: object, token = financeA) =>
      http().post(`/api/v1/finance/settlements/${batch}/hold`).set(auth(token)).send(body);
    const adjust = (batch: string, body: object, token = financeA) =>
      http().post(`/api/v1/finance/settlements/${batch}/adjustments`).set(auth(token)).send(body);

    it('needs a reason, both to hold and to release', async () => {
      await hold(p1Batch, { held: true }).expect(400);
      await hold(p1Batch, { held: true, reason: '   ' }).expect(400);
      await hold(p2Batch, { held: false }).expect(400);
      const held = await hold(p1Batch, { held: true, reason: 'E2E: query on a trip' }).expect(200);
      contract.assertResponse('post', '/api/v1/finance/settlements/{batchId}/hold', 200, held.body);
      expect(held.body).toMatchObject({ held: true, holdReason: 'E2E: query on a trip' });
      await hold(p1Batch, { held: true, reason: 'again' }).expect(409);
      const released = await hold(p1Batch, { held: false, reason: 'E2E: query closed' }).expect(
        200,
      );
      expect(released.body).toMatchObject({ held: false, holdReason: null });
      await hold(p1Batch, { held: false, reason: 'again' }).expect(409);
      await hold(randomUUID(), { held: true, reason: 'x' }).expect(404);

      const [heldAudit] = await audits('settlement.held', p1Batch);
      expect(heldAudit.reason).toBe('E2E: query on a trip');
      expect(heldAudit.actor_user_id).toBe(financeAUserId);
      expect((await audits('settlement.released', p1Batch))[0].reason).toBe('E2E: query closed');
    });

    it('adds a signed adjustment with a reason, and refuses one that leaves nothing to pay', async () => {
      await adjust(p1Batch, { amountPaise: ADJUSTMENT }).expect(400); // no reason
      await adjust(p1Batch, { amountPaise: 0, reason: 'x' }).expect(400);
      await adjust(p1Batch, { amountPaise: 1.5, reason: 'x' }).expect(400);
      await adjust(p1Batch, { amountPaise: -150_000, reason: 'x' }).expect(400); // nothing left to pay
      const res = await adjust(p1Batch, {
        amountPaise: ADJUSTMENT,
        reason: 'E2E: recovery of an earlier overpayment',
      }).expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/settlements/{batchId}/adjustments',
        200,
        res.body,
      );
      expect(res.body).toMatchObject({
        adjustmentPaise: ADJUSTMENT,
        totalPayablePaise: 150_000,
        payoutPaise: 150_000 + ADJUSTMENT,
      });
      expect(res.body.adjustments).toHaveLength(1);
      // Nothing is posted to the ledger until the batch is approved.
      expect(await ledgerSum(p1, 'PARTNER_PAYABLE', 'SETTLEMENT_ADJUSTMENT')).toBe(0);
      const [audit] = await audits('settlement.adjusted', p1Batch);
      expect(audit.reason).toBe('E2E: recovery of an earlier overpayment');
    });
  });

  describe('approve and pay', () => {
    const cyclePost = (action: 'approve' | 'paid', token: Tokens, k: string | null) => {
      const req = http()
        .post(`/api/v1/finance/settlement-cycles/${cycleId}/${action}`)
        .set(auth(token));
      return (k ? req.set('Idempotency-Key', k) : req).send({});
    };

    it('needs an Idempotency-Key, and the person who calculated it cannot approve (four-eyes)', async () => {
      await cyclePost('approve', financeB, null).expect(400);
      await cyclePost('approve', financeA, key()).expect(403);
      expect((await detail()).status).toBe('CALCULATED');
    });

    it('a batch on hold cannot be approved on its own, and a creator cannot approve their own batch', async () => {
      await http()
        .post(`/api/v1/finance/settlements/${p2Batch}/approve`)
        .set(auth(financeB))
        .set('Idempotency-Key', key())
        .send({})
        .expect(409);
      await http()
        .post(`/api/v1/finance/settlements/${p1Batch}/approve`)
        .set(auth(financeA))
        .set('Idempotency-Key', key())
        .send({})
        .expect(403);
    });

    it('a second person approves every batch that is not on hold, and replays are safe', async () => {
      const k = key();
      const res = await cyclePost('approve', financeB, k).expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/finance/settlement-cycles/{id}/approve',
        200,
        res.body,
      );
      expect(res.headers['idempotent-replay']).toBeUndefined();
      expect(res.body.status).toBe('APPROVED');
      expect(await cycleMaker('approved_by_user_id')).toBe(financeBUserId);
      expect(line(res.body, p1Batch)).toMatchObject({ status: 'APPROVED', held: false });
      expect(line(res.body, p2Batch)).toMatchObject({ status: 'DRAFT', held: true });

      const replay = await cyclePost('approve', financeB, k).expect(200);
      expect(replay.headers['idempotent-replay']).toBe('true');
      expect(replay.body.id).toBe(cycleId);
      await cyclePost('approve', financeB, key()).expect(409); // already approved

      // The adjustment is now in the ledger as new entries, against the partner.
      expect(await ledgerSum(p1, 'PARTNER_PAYABLE', 'SETTLEMENT_ADJUSTMENT')).toBe(ADJUSTMENT);
      const [audit] = await audits('settlement_cycle.approved', cycleId);
      expect(audit.actor_user_id).toBe(financeBUserId);
      // Other suites' partners share this database, so there may be more batches than ours.
      expect(audit.metadata.approvedBatches).toBeGreaterThanOrEqual(1);
      expect(audit.metadata.heldBatches).toBe(1);
      expect(audit.metadata.selfDecided).toBeUndefined();
    });

    it('a bank that refuses answers 502 and changes nothing', async () => {
      const { BANK_PAYOUT } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('../src/modules/billing/adapters/bank-payout.adapter') as typeof import('../src/modules/billing/adapters/bank-payout.adapter');
      const { PayoutError } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('../src/modules/billing/adapters/bank-payout.adapter') as typeof import('../src/modules/billing/adapters/bank-payout.adapter');
      const bank = app.get<{ pay: () => Promise<unknown> }>(BANK_PAYOUT, { strict: false });
      const spy = jest.spyOn(bank, 'pay').mockRejectedValueOnce(new PayoutError('bank down'));
      await cyclePost('paid', financeA, null).expect(400); // no key
      await cyclePost('paid', financeA, key()).expect(502);
      spy.mockRestore();
      expect((await detail()).status).toBe('APPROVED');
      expect(await ledgerSum(p1, 'PARTNER_PAYABLE', 'SETTLEMENT_PAYOUT')).toBe(0);
    });

    it('pays through the mock bank once: records its reference, closes the payable, leaves the held batch', async () => {
      const k = key();
      const res = await cyclePost('paid', financeA, k).expect(200);
      contract.assertResponse('post', '/api/v1/finance/settlement-cycles/{id}/paid', 200, res.body);
      expect(res.body).toMatchObject({
        status: 'PAID',
        payoutAdapterMode: 'mock',
        bankReference: expect.stringMatching(/^MOCKBANK-/),
        bankAdapter: expect.any(String),
      });
      expect(line(res.body, p1Batch)).toMatchObject({
        status: 'PAID',
        payoutPaise: 150_000 + ADJUSTMENT,
        payoutReference: expect.any(String),
      });
      expect(line(res.body, p2Batch)).toMatchObject({ status: 'DRAFT', held: true });

      const replay = await cyclePost('paid', financeA, k).expect(200);
      expect(replay.headers['idempotent-replay']).toBe('true');
      expect(replay.body.bankReference).toBe(res.body.bankReference);
      await cyclePost('paid', financeA, key()).expect(409); // already paid

      // Paid once: the payable is closed to zero and the payout is one pair of entries.
      expect(await ledgerSum(p1, 'PARTNER_PAYABLE')).toBe(0);
      expect(await ledgerSum(p1, 'PARTNER_PAYABLE', 'SETTLEMENT_PAYOUT')).toBe(
        -(150_000 + ADJUSTMENT),
      );
      expect(await ledgerSum(p2, 'PARTNER_PAYABLE')).toBe(P2_DUE[0]); // not paid: it is on hold

      const recon = await http()
        .get('/api/v1/finance/reconciliation')
        .set(auth(financeA))
        .expect(200);
      expect(recon.body.ledgerBalanced).toBe(true);

      const [audit] = await audits('settlement_cycle.paid', cycleId);
      expect(audit.actor_user_id).toBe(financeAUserId);
      expect(audit.metadata).toMatchObject({ bankMode: 'mock' });
      expect(audit.metadata.paidBatches).toBeGreaterThanOrEqual(1);
    });
  });

  describe('a held batch is handled on its own', () => {
    it('is released with a reason, approved by a second person and marked paid with a typed reference', async () => {
      // The partner is reinstated first (a suspended organisation's own members are locked out).
      await db.query(`UPDATE organizations SET status = 'ACTIVE' WHERE id = $1`, [p2]);
      await http()
        .post(`/api/v1/finance/settlements/${p2Batch}/hold`)
        .set(auth(financeA))
        .send({ held: false, reason: 'E2E: partner reinstated' })
        .expect(200);
      const approve = (token: Tokens, k: string) =>
        http()
          .post(`/api/v1/finance/settlements/${p2Batch}/approve`)
          .set(auth(token))
          .set('Idempotency-Key', k)
          .send({});
      await approve(financeA, key()).expect(403); // the creator is financeA
      const k = key();
      await approve(financeB, k).expect(200);
      expect((await approve(financeB, k).expect(200)).headers['idempotent-replay']).toBe('true');

      const paidKey = key();
      const pay = (ref: string, k2: string) =>
        http()
          .post(`/api/v1/finance/settlements/${p2Batch}/paid`)
          .set(auth(financeA))
          .set('Idempotency-Key', k2)
          .send({ payoutReference: ref });
      await pay('', paidKey).expect(400);
      await http()
        .post(`/api/v1/finance/settlements/${p2Batch}/paid`)
        .set(auth(financeA))
        .send({ payoutReference: 'UTR-1' })
        .expect(400); // no key
      await pay('E2E-UTR-2', paidKey).expect(200);
      expect((await pay('E2E-UTR-2', paidKey).expect(200)).headers['idempotent-replay']).toBe(
        'true',
      );
      expect(await ledgerSum(p2, 'PARTNER_PAYABLE')).toBe(0);
    });
  });

  describe('the partner statement (E5.12 is only ever added to)', () => {
    it('shows the Fleet Owner its own batches, cycle, bank reference and adjustment', async () => {
      const path = (org: string) => `/api/v1/organizations/${org}/settlements/statement`;
      const res = await http().get(path(p1)).set(auth(owner1)).expect(200);
      contract.assertResponse(
        'get',
        '/api/v1/organizations/{organizationId}/settlements/statement',
        200,
        res.body,
      );
      // Earlier fields keep their names; Phase 5 only adds.
      expect(Object.keys(res.body).sort()).toEqual(
        ['adjustments', 'balancePaise', 'batches', 'cycles', 'organizationId', 'unsettled'].sort(),
      );
      expect(res.body.organizationId).toBe(p1);
      expect(res.body.balancePaise).toBe(0);
      expect(res.body.unsettled).toEqual([]);
      const batch = res.body.batches[0];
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
        expect(batch).toHaveProperty(earlier);
      }
      expect(batch).toMatchObject({
        status: 'PAID',
        cycleId,
        held: false,
        adjustmentPaise: ADJUSTMENT,
        payoutPaise: 150_000 + ADJUSTMENT,
      });
      expect(res.body.cycles[0]).toMatchObject({
        id: cycleId,
        status: 'PAID',
        bankReference: expect.stringMatching(/^MOCKBANK-/),
      });
      expect(res.body.adjustments).toEqual([
        expect.objectContaining({ amountPaise: ADJUSTMENT, batchId: p1Batch }),
      ]);
    });

    it('never shows one partner to another, or to people with no finance or partner role', async () => {
      const path = (org: string) => `/api/v1/organizations/${org}/settlements/statement`;
      await http().get(path(p1)).set(auth(owner2)).expect(403);
      await http().get(path(p2)).set(auth(owner1)).expect(403);
      await http().get(path(p1)).set(auth(patient)).expect(403);
      const own2 = await http().get(path(p2)).set(auth(owner2)).expect(200);
      expect(own2.body.organizationId).toBe(p2);
      expect(own2.body.batches.every((b: { id: string }) => b.id === p2Batch)).toBe(true);
      expect(own2.body.adjustments).toEqual([]);
    });

    it('is the same statement for finance (E5.11)', async () => {
      const res = await http()
        .get(`/api/v1/finance/partners/${p1}/statement`)
        .set(auth(financeB))
        .expect(200);
      contract.assertResponse(
        'get',
        '/api/v1/finance/partners/{organizationId}/statement',
        200,
        res.body,
      );
      expect(res.body.batches[0].payoutPaise).toBe(150_000 + ADJUSTMENT);
    });
  });
});
