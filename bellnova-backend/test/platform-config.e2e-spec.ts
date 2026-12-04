import type { INestApplication } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { PlatformConfigService } from '../src/modules/platform-config/platform-config.service';
import type { createContractValidator as CreateContractValidator } from './support/openapi-contract';

const devCode = (): string => process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9198${randomInt(10_000_000, 99_999_999)}`;

interface Tokens {
  accessToken: string;
}
interface ChangeRequest {
  id: string;
  status: string;
  proposedByUserId: string;
  decidedByUserId: string | null;
  decisionReason: string | null;
  subject: string;
}

/**
 * Admin / Finance Console, Phase 3: zones, categories and settings change only through change requests
 * (A-09; E3.11 to E3.15, D-13, D-14). This suite turns maker-checker on for its own app instance.
 */
describe('Platform configuration (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let contract: ReturnType<typeof CreateContractValidator>;
  const http = () => request(app.getHttpServer());
  const auth = (t: Tokens) => ({ Authorization: `Bearer ${t.accessToken}` });
  const login = async (phone: string): Promise<Tokens> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    return (
      await http().post('/api/v1/auth/otp/verify').send({ phone, code: devCode() }).expect(200)
    ).body as Tokens;
  };
  const get = (path: string, who: Tokens) => http().get(`/api/v1${path}`).set(auth(who));
  const post = (path: string, who: Tokens, body: object = {}) =>
    http().post(`/api/v1${path}`).set(auth(who)).send(body);

  let maker: Tokens; // Super Admin who proposes
  let checker: Tokens; // a different Super Admin
  let officer: Tokens;
  let finance: Tokens;
  let outsider: Tokens;
  let makerUserId: string;
  const suffix = randomInt(1e5, 9e5);
  const sign = { reason: 'Operations review agreed the change', signOffReference: `MIN-${suffix}` };

  const propose = (target: string, action: string, payload: object, who: Tokens = maker) =>
    post('/config/change-requests', who, { target, action, payload, ...sign });
  const decide = (
    id: string,
    decision: 'APPROVE' | 'REJECT',
    reason: string,
    who: Tokens = checker,
  ) => post(`/config/change-requests/${id}/decision`, who, { decision, reason });
  const zones = async () =>
    (await get('/config/service-zones', maker).expect(200)).body as {
      id: string;
      name: string;
      status: string;
    }[];
  const setting = async (key: string) =>
    (
      (await get('/config/settings', maker).expect(200)).body as {
        key: string;
        value: unknown;
        isPlaceholder: boolean;
      }[]
    ).find((s) => s.key === key);
  const audits = (action: string, entityId: string) =>
    db.query<{ reason: string | null; actor_user_id: string; metadata: Record<string, unknown> }[]>(
      `SELECT reason, actor_user_id, metadata FROM audit_logs WHERE action = $1 AND entity_id = $2 ORDER BY sequence`,
      [action, entityId],
    );

  beforeAll(async () => {
    // Configuration is validated when AppModule is first imported, so set the flag first and import after.
    process.env.MAKER_CHECKER_ENABLED = 'true';
    /* eslint-disable @typescript-eslint/no-require-imports */
    const { createTestApp } = require('./create-test-app') as typeof import('./create-test-app');
    const { MembershipsService } =
      require('../src/modules/organizations/memberships.service') as typeof import('../src/modules/organizations/memberships.service');
    const { Organization } =
      require('../src/modules/organizations/organization.entity') as typeof import('../src/modules/organizations/organization.entity');
    const { createContractValidator } =
      require('./support/openapi-contract') as typeof import('./support/openapi-contract');
    /* eslint-enable @typescript-eslint/no-require-imports */
    app = (await createTestApp()) as INestApplication<App>;
    db = app.get(DataSource);
    contract = createContractValidator(app);
    const memberships = app.get(MembershipsService);
    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const phones = {
      maker: newPhone(),
      checker: newPhone(),
      officer: newPhone(),
      finance: newPhone(),
    };
    makerUserId = (await memberships.addMember(platform.id, phones.maker, ['SUPER_ADMIN'], null))
      .userId;
    await memberships.addMember(platform.id, phones.checker, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, phones.officer, ['COMPLIANCE_QUALITY'], null);
    await memberships.addMember(platform.id, phones.finance, ['FINANCE'], null);
    maker = await login(phones.maker);
    checker = await login(phones.checker);
    officer = await login(phones.officer);
    finance = await login(phones.finance);
    outsider = await login(newPhone());
  });

  afterAll(async () => {
    delete process.env.MAKER_CHECKER_ENABLED;
    // The categories added here would show up in other suites' catalogue checks on a shared database.
    await db.query("DELETE FROM service_categories WHERE code LIKE 'TEST_CAT_%'");
    await app.close();
  });

  describe('reading', () => {
    it('lists the dispatch settings (finance settings are on F-03); a setting without a value is a placeholder, and nothing reads them yet', async () => {
      const res = await get('/config/settings', maker).expect(200);
      contract.assertResponse('get', '/api/v1/config/settings', 200, res.body);
      const items = res.body as { key: string; value?: unknown; isPlaceholder: boolean }[];
      expect(items.map((s) => s.key)).toEqual([
        'DISPATCH_RANKING_WEIGHTS',
        'OFFER_RESPONSE_TIMEOUT_SECONDS',
      ]);
      for (const item of items) {
        expect(item).toMatchObject({ openQuestion: 'OQ-020', inEffect: false });
        // Nothing ships with a business value: only an approved change request gives a setting a value.
        expect(item.isPlaceholder).toBe(item.value === undefined);
      }
    });

    it('lists zones and change requests with the documented shapes', async () => {
      const z = await get('/config/service-zones', maker).expect(200);
      contract.assertResponse('get', '/api/v1/config/service-zones', 200, z.body);
      const r = await get('/config/change-requests', maker).expect(200);
      contract.assertResponse('get', '/api/v1/config/change-requests', 200, r.body);
      expect(r.body).toMatchObject({ page: 1, pageSize: 25 });
    });
  });

  describe('proposing', () => {
    it('refuses an invalid change with the problems listed, and nothing without a reason or sign-off', async () => {
      const bad = await propose('ZONE', 'CREATE', { name: 'A', geometry: 'polygon' }).expect(400);
      expect(JSON.stringify(bad.body)).toContain('name must be 2 to 160 characters');
      expect(JSON.stringify(bad.body)).toContain('geometry is not a field of this change');
      await post('/config/change-requests', maker, {
        target: 'ZONE',
        action: 'CREATE',
        payload: { name: 'Valid Zone' },
        signOffReference: 'x',
      }).expect(400);
      await post('/config/change-requests', maker, {
        target: 'ZONE',
        action: 'CREATE',
        payload: { name: 'Valid Zone' },
        reason: 'x',
      }).expect(400);
      await post('/config/change-requests', maker, {
        target: 'ZONE',
        action: 'CREATE',
        payload: { name: 'Valid Zone' },
        reason: '   ',
        signOffReference: 'x',
      }).expect(400);
      await propose('SETTING', 'CREATE', { key: 'X', value: 1 }).expect(400);
      await propose('SETTING', 'UPDATE', { key: 'FARE_PER_KM', value: 1 }).expect(400);
      await propose('SETTING', 'UPDATE', {
        key: 'OFFER_RESPONSE_TIMEOUT_SECONDS',
        value: 0,
      }).expect(400);
      await propose('PLANET', 'CREATE', {}).expect(400);
    });

    it('records the proposal as PENDING_APPROVAL with a reason and does not apply it', async () => {
      const name = `North Zone ${suffix}`;
      const res = await propose('ZONE', 'CREATE', { name }).expect(201);
      contract.assertResponse('post', '/api/v1/config/change-requests', 201, res.body);
      expect(res.body).toMatchObject({
        target: 'ZONE',
        action: 'CREATE',
        subject: name,
        status: 'PENDING_APPROVAL',
        proposedByUserId: makerUserId,
        signOffReference: sign.signOffReference,
        decidedByUserId: null,
      });
      expect((await zones()).some((z) => z.name === name)).toBe(false);
      const [audit] = await audits('config.change_proposed', res.body.id as string);
      expect(audit).toMatchObject({ reason: sign.reason, actor_user_id: makerUserId });
      expect(audit.metadata).toMatchObject({ target: 'ZONE', subject: name });
    });

    it('lists pending requests first and filters by status', async () => {
      const pending = await get('/config/change-requests?status=PENDING_APPROVAL', maker).expect(
        200,
      );
      expect(
        (pending.body.items as ChangeRequest[]).every((r) => r.status === 'PENDING_APPROVAL'),
      ).toBe(true);
      expect(pending.body.total).toBeGreaterThanOrEqual(1);
      await get('/config/change-requests?status=SOON', maker).expect(400);
    });
  });

  describe('deciding with maker-checker on (D-14)', () => {
    let zoneName: string;
    let requestId: string;

    beforeAll(async () => {
      zoneName = `East Zone ${suffix}`;
      requestId = (await propose('ZONE', 'CREATE', { name: zoneName }).expect(201)).body
        .id as string;
    });

    it('refuses the proposer deciding their own change (403) and changes nothing', async () => {
      await decide(requestId, 'APPROVE', 'Looks fine to me', maker).expect(403);
      await decide(requestId, 'REJECT', 'Changed my mind', maker).expect(403);
      expect((await zones()).some((z) => z.name === zoneName)).toBe(false);
      const row = await db.query<{ status: string }[]>(
        'SELECT status FROM config_change_requests WHERE id = $1',
        [requestId],
      );
      expect(row[0].status).toBe('PENDING_APPROVAL');
    });

    it('needs a reason to decide', async () => {
      await post(`/config/change-requests/${requestId}/decision`, checker, {
        decision: 'APPROVE',
      }).expect(400);
      await decide(requestId, 'APPROVE', '   ').expect(400);
      await post(`/config/change-requests/${requestId}/decision`, checker, {
        decision: 'MAYBE',
        reason: 'x',
      }).expect(400);
    });

    it('lets a different person approve: the change is applied and audited with the reason', async () => {
      const res = await decide(requestId, 'APPROVE', 'Checked against the sign-off').expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/config/change-requests/{id}/decision',
        200,
        res.body,
      );
      const request = res.body as ChangeRequest;
      expect(request).toMatchObject({
        status: 'APPROVED',
        decisionReason: 'Checked against the sign-off',
      });
      expect(request.decidedByUserId).not.toBe(makerUserId);
      expect((await zones()).find((z) => z.name === zoneName)).toMatchObject({
        status: 'PUBLISHED',
      });
      const [audit] = await audits('config.change_approved', requestId);
      expect(audit.reason).toBe('Checked against the sign-off');
      expect(audit.metadata).toMatchObject({
        target: 'ZONE',
        subject: zoneName,
        proposedByUserId: makerUserId,
        selfDecided: false,
      });
    });

    it('refuses a second decision on the same request (409)', async () => {
      await decide(requestId, 'REJECT', 'Too late').expect(409);
      await decide(requestId, 'APPROVE', 'Again').expect(409);
    });

    it('answers 404 for an unknown request', async () => {
      await decide('0b6c1e0e-7a7e-4f5f-9d5b-0e0e0e0e0e0e', 'APPROVE', 'x').expect(404);
    });

    it('rejects with a reason: nothing is applied', async () => {
      const name = `Rejected Zone ${suffix}`;
      const proposed = (await propose('ZONE', 'CREATE', { name }).expect(201))
        .body as ChangeRequest;
      const res = await decide(proposed.id, 'REJECT', 'Overlaps an existing zone').expect(200);
      expect(res.body).toMatchObject({
        status: 'REJECTED',
        decisionReason: 'Overlaps an existing zone',
      });
      expect((await zones()).some((z) => z.name === name)).toBe(false);
      const [audit] = await audits('config.change_rejected', proposed.id);
      expect(audit.reason).toBe('Overlaps an existing zone');
    });
  });

  describe('zones', () => {
    it('refuses a duplicate name when proposing, in any letter case', async () => {
      const name = `West Zone ${suffix}`;
      const first = (await propose('ZONE', 'CREATE', { name }).expect(201)).body as ChangeRequest;
      await decide(first.id, 'APPROVE', 'Agreed').expect(200);
      await propose('ZONE', 'CREATE', { name: name.toLowerCase() }).expect(409);
    });

    it('renames and retires a zone through requests; an unknown zone is refused', async () => {
      const name = `South Zone ${suffix}`;
      const created = (await propose('ZONE', 'CREATE', { name }).expect(201)).body as ChangeRequest;
      await decide(created.id, 'APPROVE', 'Agreed').expect(200);
      const zone = (await zones()).find((z) => z.name === name) as { id: string };

      const renamed = (
        await propose('ZONE', 'UPDATE', { id: zone.id, name: `${name} (central)` }).expect(201)
      ).body as ChangeRequest;
      await decide(renamed.id, 'APPROVE', 'Renamed').expect(200);
      const retired = (
        await propose('ZONE', 'UPDATE', { id: zone.id, status: 'RETIRED' }).expect(201)
      ).body as ChangeRequest;
      await decide(retired.id, 'APPROVE', 'Retired').expect(200);
      expect((await zones()).find((z) => z.id === zone.id)).toEqual({
        id: zone.id,
        name: `${name} (central)`,
        status: 'RETIRED',
      });

      await propose('ZONE', 'UPDATE', {
        id: '0b6c1e0e-7a7e-4f5f-9d5b-0e0e0e0e0e0e',
        status: 'RETIRED',
      }).expect(409);
    });

    it('applies nothing when the data changed after the proposal (409), and the request stays pending', async () => {
      const name = `Race Zone ${suffix}`;
      const a = (await propose('ZONE', 'CREATE', { name }).expect(201)).body as ChangeRequest;
      const b = (await propose('ZONE', 'CREATE', { name }).expect(201)).body as ChangeRequest;
      await decide(a.id, 'APPROVE', 'First').expect(200);
      await decide(b.id, 'APPROVE', 'Second').expect(409);
      expect((await zones()).filter((z) => z.name === name)).toHaveLength(1);
      const row = await db.query<{ status: string; decided_by: string | null }[]>(
        'SELECT status, decided_by FROM config_change_requests WHERE id = $1',
        [b.id],
      );
      expect(row[0]).toEqual({ status: 'PENDING_APPROVAL', decided_by: null });
      // It can still be rejected.
      await decide(b.id, 'REJECT', 'Duplicate of the first').expect(200);
    });
  });

  describe('service categories', () => {
    it('adds a category and then switches it off, only through approved requests', async () => {
      const key = `TEST_CAT_${suffix}`;
      await propose('CATEGORY', 'CREATE', { key: key.toLowerCase(), name: 'Bad key' }).expect(400);
      const created = (
        await propose('CATEGORY', 'CREATE', {
          key,
          name: 'Test category',
          description: 'Added by the e2e suite',
          sortOrder: 90,
        }).expect(201)
      ).body as ChangeRequest;
      expect(
        await db.query('SELECT 1 FROM service_categories WHERE code = $1', [key]),
      ).toHaveLength(0);
      await decide(created.id, 'APPROVE', 'Agreed').expect(200);
      const [row] = await db.query<{ name: string; is_active: boolean; sort_order: number }[]>(
        'SELECT name, is_active, sort_order FROM service_categories WHERE code = $1',
        [key],
      );
      expect(row).toEqual({ name: 'Test category', is_active: true, sort_order: 90 });
      await propose('CATEGORY', 'CREATE', { key, name: 'Duplicate' }).expect(409);

      const off = (await propose('CATEGORY', 'UPDATE', { key, isActive: false }).expect(201))
        .body as ChangeRequest;
      await decide(off.id, 'APPROVE', 'Not offered yet').expect(200);
      const [after] = await db.query<{ name: string; is_active: boolean }[]>(
        'SELECT name, is_active FROM service_categories WHERE code = $1',
        [key],
      );
      expect(after).toEqual({ name: 'Test category', is_active: false });
      await propose('CATEGORY', 'UPDATE', { key: 'NO_SUCH_CATEGORY', isActive: false }).expect(409);
    });
  });

  describe('settings', () => {
    it('changes a setting on approval, which clears its placeholder flag', async () => {
      const seconds = randomInt(10, 600);
      const proposed = (
        await propose('SETTING', 'UPDATE', {
          key: 'OFFER_RESPONSE_TIMEOUT_SECONDS',
          value: seconds,
        }).expect(201)
      ).body as ChangeRequest;
      const before = await setting('OFFER_RESPONSE_TIMEOUT_SECONDS');
      expect(before?.value).not.toBe(seconds);
      await decide(proposed.id, 'APPROVE', 'Operations signed off the value').expect(200);
      expect(await setting('OFFER_RESPONSE_TIMEOUT_SECONDS')).toMatchObject({
        value: seconds,
        isPlaceholder: false,
      });
    });

    it('stores named weights and refuses malformed ones', async () => {
      await propose('SETTING', 'UPDATE', {
        key: 'DISPATCH_RANKING_WEIGHTS',
        value: { Proximity: 1 },
      }).expect(400);
      await propose('SETTING', 'UPDATE', {
        key: 'DISPATCH_RANKING_WEIGHTS',
        value: { proximity: -2 },
      }).expect(400);
      const proposed = (
        await propose('SETTING', 'UPDATE', {
          key: 'DISPATCH_RANKING_WEIGHTS',
          value: { proximity: 2, rating: 1 },
        }).expect(201)
      ).body as ChangeRequest;
      await decide(proposed.id, 'APPROVE', 'Signed off').expect(200);
      expect(await setting('DISPATCH_RANKING_WEIGHTS')).toMatchObject({
        value: { proximity: 2, rating: 1 },
        isPlaceholder: false,
      });
    });
  });

  describe('with maker-checker off (local development)', () => {
    afterEach(() => jest.restoreAllMocks());

    it('lets the proposer decide and says so in the audit row', async () => {
      jest.spyOn(app.get(PlatformConfigService), 'makerCheckerEnabled').mockReturnValue(false);
      const name = `Self Zone ${suffix}`;
      const proposed = (await propose('ZONE', 'CREATE', { name }).expect(201))
        .body as ChangeRequest;
      await decide(proposed.id, 'APPROVE', 'Single-person local check', maker).expect(200);
      expect((await zones()).some((z) => z.name === name)).toBe(true);
      const [audit] = await audits('config.change_approved', proposed.id);
      expect(audit.metadata).toMatchObject({ selfDecided: true });
    });
  });

  describe('authorization matrix (every Phase 3 configuration route)', () => {
    const reads = ['/config/service-zones', '/config/settings', '/config/change-requests'];

    it('lets Super Admin and the compliance officer read; keeps finance, outsiders and anonymous out', async () => {
      for (const route of reads) {
        await get(route, maker).expect(200);
        await get(route, checker).expect(200);
        await get(route, officer).expect(200);
        await get(route, finance).expect(403);
        await get(route, outsider).expect(403);
        await http().get(`/api/v1${route}`).expect(401);
      }
    });

    it('lets only Super Admin propose and decide (the officer can read but not write)', async () => {
      const body = { target: 'ZONE', action: 'CREATE', payload: { name: 'Nope Zone' }, ...sign };
      await post('/config/change-requests', officer, body).expect(403);
      await post('/config/change-requests', finance, body).expect(403);
      await post('/config/change-requests', outsider, body).expect(403);
      await http().post('/api/v1/config/change-requests').send(body).expect(401);

      const pending = (
        await propose('ZONE', 'CREATE', { name: `Guarded Zone ${suffix}` }).expect(201)
      ).body as ChangeRequest;
      const decision = { decision: 'APPROVE', reason: 'x' };
      for (const who of [officer, finance, outsider]) {
        await post(`/config/change-requests/${pending.id}/decision`, who, decision).expect(403);
      }
      await http()
        .post(`/api/v1/config/change-requests/${pending.id}/decision`)
        .send(decision)
        .expect(401);
      const row = await db.query<{ status: string }[]>(
        'SELECT status FROM config_change_requests WHERE id = $1',
        [pending.id],
      );
      expect(row[0].status).toBe('PENDING_APPROVAL');
    });
  });

  it('writes an audit row with a reason for every proposal and decision made here', async () => {
    const rows = await db.query<{ action: string; reason: string | null }[]>(
      `SELECT action, reason FROM audit_logs WHERE action LIKE 'config.change_%'`,
    );
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.every((r) => Boolean(r.reason))).toBe(true);
  });
});
