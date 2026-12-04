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
const newPhone = (): string => `+9198${randomInt(10_000_000, 99_999_999)}`;

interface Tokens {
  accessToken: string;
}

/**
 * Admin / Finance Console, Phase 3: hospitals and their departments (A-03, A-03.2; E3.05 to E3.10).
 * A hospital created in the console starts SETUP_PENDING, gets departments and an admin by mobile number,
 * and goes live only when an admin exists (D-12).
 */
describe('Hospitals (e2e)', () => {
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
  const get = (path: string, who: Tokens) => http().get(`/api/v1${path}`).set(auth(who));
  const post = (path: string, who: Tokens, body: object = {}) =>
    http().post(`/api/v1${path}`).set(auth(who)).send(body);

  let superAdmin: Tokens;
  let officer: Tokens;
  let outsider: Tokens; // signed in, member of nothing
  let hospitalAdmin: Tokens;
  let hospitalId: string;
  let adminMembershipId: string;
  const hospitalName = `E2E Setup Hospital ${randomInt(1e5, 9e5)}`;
  const adminPhone = newPhone();
  const reasons = { activate: 'Portal admin added and checked', suspend: 'Licence under review' };

  const auditRows = async (action: string, entityId: string) =>
    db.query<{ reason: string | null; metadata: Record<string, unknown> }[]>(
      `SELECT reason, metadata FROM audit_logs WHERE action = $1 AND entity_id = $2 ORDER BY sequence`,
      [action, entityId],
    );

  beforeAll(async () => {
    app = (await createTestApp()) as INestApplication<App>;
    db = app.get(DataSource);
    contract = createContractValidator(app);
    const memberships = app.get(MembershipsService);
    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const [saPhone, officerPhone, outsiderPhone] = [newPhone(), newPhone(), newPhone()];
    await memberships.addMember(platform.id, saPhone, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, officerPhone, ['COMPLIANCE_QUALITY'], null);
    superAdmin = await login(saPhone);
    officer = await login(officerPhone);
    outsider = await login(outsiderPhone);
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates a hospital in SETUP_PENDING and audits it', async () => {
    const res = await post('/organizations', superAdmin, {
      name: hospitalName,
      type: 'HOSPITAL',
      status: 'SETUP_PENDING',
      reason: 'E2E: new hospital being set up',
    }).expect(201);
    expect(res.body).toMatchObject({
      name: hospitalName,
      type: 'HOSPITAL',
      status: 'SETUP_PENDING',
    });
    contract.assertResponse('post', '/api/v1/organizations', 201, res.body);
    hospitalId = res.body.id as string;
    const [audit] = await auditRows('organization.created', hospitalId);
    expect(audit.metadata).toMatchObject({ organizationType: 'HOSPITAL', status: 'SETUP_PENDING' });
    expect(audit.reason).toBe('E2E: new hospital being set up');
  });

  it('needs a reason to create an organisation', async () => {
    for (const reason of [undefined, '', '   ']) {
      await post('/organizations', superAdmin, {
        name: `E2E No Reason ${randomInt(1e5, 9e5)}`,
        type: 'HOSPITAL',
        reason,
      }).expect(400);
    }
  });

  it('still creates ACTIVE organisations when no status is sent (existing callers)', async () => {
    const res = await post('/organizations', superAdmin, {
      name: `E2E Plain Hospital ${randomInt(1e5, 9e5)}`,
      type: 'HOSPITAL',
      reason: 'E2E: set-up of a test organisation',
    }).expect(201);
    expect(res.body.status).toBe('ACTIVE');
  });

  it('refuses a status that is not allowed at creation', async () => {
    await post('/organizations', superAdmin, {
      name: 'x',
      type: 'HOSPITAL',
      status: 'SUSPENDED',
      reason: 'E2E: set-up of a test organisation',
    }).expect(400);
  });

  describe('departments', () => {
    it('adds departments, tidies names and rejects a duplicate in any letter case', async () => {
      const first = await post(`/organizations/${hospitalId}/departments`, superAdmin, {
        name: '  Emergency   Medicine ',
      }).expect(201);
      expect(first.body.name).toBe('Emergency Medicine');
      await post(`/organizations/${hospitalId}/departments`, superAdmin, {
        name: 'Cardiology',
      }).expect(201);
      await post(`/organizations/${hospitalId}/departments`, superAdmin, {
        name: 'emergency medicine',
      }).expect(409);
      await post(`/organizations/${hospitalId}/departments`, superAdmin, { name: '   ' }).expect(
        400,
      );
      const [audit] = await auditRows('hospital.department_added', first.body.id as string);
      expect(audit.reason).toBeTruthy();
      expect(audit.metadata).toMatchObject({ departmentName: 'Emergency Medicine' });
    });

    it('lists them in name order', async () => {
      const res = await get(`/organizations/${hospitalId}/departments`, superAdmin).expect(200);
      expect((res.body as { name: string }[]).map((d) => d.name)).toEqual([
        'Cardiology',
        'Emergency Medicine',
      ]);
      contract.assertResponse(
        'get',
        '/api/v1/organizations/{organizationId}/departments',
        200,
        res.body,
      );
    });

    it('keeps departments to hospitals and answers 404 for an unknown organisation', async () => {
      const fleet = await post('/organizations', superAdmin, {
        name: `E2E Fleet ${randomInt(1e5, 9e5)}`,
        type: 'FLEET_PARTNER',
        reason: 'E2E: set-up of a test organisation',
      }).expect(201);
      await post(`/organizations/${fleet.body.id as string}/departments`, superAdmin, {
        name: 'Cardiology',
      }).expect(400);
      await post('/organizations/0b6c1e0e-7a7e-4f5f-9d5b-0e0e0e0e0e0e/departments', superAdmin, {
        name: 'Cardiology',
      }).expect(404);
    });
  });

  describe('going live', () => {
    it('lists the hospital as setup pending with its departments and no admin', async () => {
      const res = await get(
        `/admin/hospitals?status=SETUP_PENDING&q=${encodeURIComponent(hospitalName.slice(4, 20))}`,
        superAdmin,
      ).expect(200);
      contract.assertResponse('get', '/api/v1/admin/hospitals', 200, res.body);
      expect(res.body).toMatchObject({ page: 1, pageSize: 25 });
      const item = (res.body.items as { id: string }[]).find((h) => h.id === hospitalId);
      expect(item).toMatchObject({
        name: hospitalName,
        status: 'SETUP_PENDING',
        admins: [],
        departments: [{ name: 'Cardiology' }, { name: 'Emergency Medicine' }],
      });
      // A pending hospital is not in the active list.
      const active = await get('/admin/hospitals?status=ACTIVE&pageSize=100', superAdmin).expect(
        200,
      );
      expect((active.body.items as { id: string }[]).some((h) => h.id === hospitalId)).toBe(false);
    });

    it('refuses to activate without an active hospital admin (409), and needs a reason (400)', async () => {
      const refused = await post(`/organizations/${hospitalId}/status`, superAdmin, {
        status: 'ACTIVE',
        reason: reasons.activate,
      }).expect(409);
      expect(JSON.stringify(refused.body)).toContain('hospital admin');
      await post(`/organizations/${hospitalId}/status`, superAdmin, { status: 'ACTIVE' }).expect(
        400,
      );
      await post(`/organizations/${hospitalId}/status`, superAdmin, {
        status: 'ACTIVE',
        reason: '   ',
      }).expect(400);
    });

    it('adds a hospital admin by mobile number while pending; they cannot use the portal yet', async () => {
      const res = await post(`/organizations/${hospitalId}/memberships`, superAdmin, {
        phone: adminPhone,
        roles: ['HOSPITAL_ADMIN'],
        reason: 'E2E: first portal admin of the new hospital',
      }).expect(201);
      adminMembershipId = res.body.id as string;
      const [audit] = await auditRows('membership.created', adminMembershipId);
      expect(audit.reason).toBe('E2E: first portal admin of the new hospital');
      hospitalAdmin = await login(adminPhone);
      await get(`/organizations/${hospitalId}`, hospitalAdmin).expect(403);
    });

    it('shows the admin in the list with a masked number', async () => {
      const res = await get(
        `/admin/hospitals?q=${encodeURIComponent(hospitalName)}`,
        superAdmin,
      ).expect(200);
      const item = (res.body.items as { id: string; admins: Record<string, unknown>[] }[]).find(
        (h) => h.id === hospitalId,
      );
      expect(item?.admins).toEqual([
        {
          membershipId: adminMembershipId,
          displayName: null,
          phone: expect.stringMatching(/^\+91\*+\d{4}$/),
          status: 'ACTIVE',
        },
      ]);
      expect(JSON.stringify(res.body)).not.toContain(adminPhone);
    });

    it('returns one hospital with its admin masked, 404 for anything that is not a hospital', async () => {
      const res = await get(`/admin/hospitals/${hospitalId}`, superAdmin).expect(200);
      contract.assertResponse('get', '/api/v1/admin/hospitals/{organizationId}', 200, res.body);
      expect(res.body).toMatchObject({ id: hospitalId, name: hospitalName });
      expect(res.body.admins).toHaveLength(1);
      expect(res.body.admins[0].phone).toMatch(/^\+91\*+\d{4}$/);
      expect(JSON.stringify(res.body)).not.toContain(adminPhone);
      await get(`/admin/hospitals/${randomUUID()}`, superAdmin).expect(404);
      await get('/admin/hospitals/not-a-uuid', superAdmin).expect(400);
      await get(`/admin/hospitals/${hospitalId}`, outsider).expect(403);
    });

    it('activates with a reason, audits it and lets the admin in', async () => {
      const res = await post(`/organizations/${hospitalId}/status`, superAdmin, {
        status: 'ACTIVE',
        reason: reasons.activate,
      }).expect(200);
      expect(res.body.status).toBe('ACTIVE');
      contract.assertResponse(
        'post',
        '/api/v1/organizations/{organizationId}/status',
        200,
        res.body,
      );
      const [audit] = await auditRows('organization.status_changed', hospitalId);
      expect(audit.reason).toBe(reasons.activate);
      expect(audit.metadata).toMatchObject({ previousStatus: 'SETUP_PENDING', status: 'ACTIVE' });
      await get(`/organizations/${hospitalId}`, hospitalAdmin).expect(200);
    });

    it('refuses a change to the status the hospital already has', async () => {
      await post(`/organizations/${hospitalId}/status`, superAdmin, {
        status: 'ACTIVE',
        reason: 'again',
      }).expect(409);
    });

    it('suspends with a reason (the admin is locked out) and reactivates', async () => {
      await post(`/organizations/${hospitalId}/status`, superAdmin, {
        status: 'SUSPENDED',
        reason: reasons.suspend,
      }).expect(200);
      await get(`/organizations/${hospitalId}`, hospitalAdmin).expect(403);
      const suspended = await get(
        '/admin/hospitals?status=SUSPENDED&pageSize=100',
        superAdmin,
      ).expect(200);
      expect((suspended.body.items as { id: string }[]).some((h) => h.id === hospitalId)).toBe(
        true,
      );

      await post(`/organizations/${hospitalId}/status`, superAdmin, {
        status: 'ACTIVE',
        reason: 'Licence confirmed',
      }).expect(200);
      await get(`/organizations/${hospitalId}`, hospitalAdmin).expect(200);
      const rows = await auditRows('organization.status_changed', hospitalId);
      expect(rows.map((r) => r.metadata.status)).toEqual(['ACTIVE', 'SUSPENDED', 'ACTIVE']);
      expect(rows.every((r) => Boolean(r.reason))).toBe(true);
    });

    it('never suspends the Bellnova platform organisation', async () => {
      const platform = await db
        .getRepository(Organization)
        .findOneOrFail({ where: { type: 'PLATFORM' } });
      await post(`/organizations/${platform.id}/status`, superAdmin, {
        status: 'SUSPENDED',
        reason: 'x',
      }).expect(409);
    });

    it('does not let a suspended hospital take new members', async () => {
      await post(`/organizations/${hospitalId}/status`, superAdmin, {
        status: 'SUSPENDED',
        reason: 'Pause for the check',
      }).expect(200);
      await post(`/organizations/${hospitalId}/memberships`, superAdmin, {
        phone: newPhone(),
        roles: ['HOSPITAL_DESK_AGENT'],
      }).expect(409);
      await post(`/organizations/${hospitalId}/status`, superAdmin, {
        status: 'ACTIVE',
        reason: 'Check finished',
      }).expect(200);
    });
  });

  describe('listing', () => {
    it('pages the list and reports the total', async () => {
      const all = await get('/admin/hospitals?pageSize=100', superAdmin).expect(200);
      const total = all.body.total as number;
      expect(total).toBeGreaterThanOrEqual(2);
      const pageOne = await get('/admin/hospitals?page=1&pageSize=1', superAdmin).expect(200);
      expect(pageOne.body).toMatchObject({ page: 1, pageSize: 1, total });
      expect(pageOne.body.items).toHaveLength(1);
      const pageTwo = await get('/admin/hospitals?page=2&pageSize=1', superAdmin).expect(200);
      expect(pageTwo.body.items[0].id).not.toBe(pageOne.body.items[0].id);
    });

    it('treats % and _ in the search literally', async () => {
      const res = await get(`/admin/hospitals?q=${encodeURIComponent('%')}`, superAdmin).expect(
        200,
      );
      expect(res.body.items).toEqual([]);
    });

    it('rejects an unknown status filter', async () => {
      await get('/admin/hospitals?status=GONE', superAdmin).expect(400);
    });

    it('lists hospitals only, never fleet partners or the platform', async () => {
      const res = await get('/admin/hospitals?pageSize=100', superAdmin).expect(200);
      const names = (res.body.items as { name: string }[]).map((h) => h.name);
      expect(names).not.toContain('Bellnova Operations');
      expect(names.some((n) => n.startsWith('E2E Fleet'))).toBe(false);
    });
  });

  describe('authorization matrix (every Phase 3 hospital route)', () => {
    it('lets Super Admin and the compliance officer read; keeps everyone else out', async () => {
      const reads = [
        '/admin/hospitals',
        `/admin/hospitals/${hospitalId}`,
        `/organizations/${hospitalId}/departments`,
      ];
      for (const route of reads) {
        await get(route, superAdmin).expect(200);
        await get(route, outsider).expect(403);
        await http().get(`/api/v1${route}`).expect(401);
      }
      await get('/admin/hospitals', officer).expect(200);
      await get(`/organizations/${hospitalId}/departments`, officer).expect(200);
    });

    it("keeps a hospital's departments away from another tenant's admin", async () => {
      const other = await post('/organizations', superAdmin, {
        name: `E2E Other Hospital ${randomInt(1e5, 9e5)}`,
        type: 'HOSPITAL',
        reason: 'E2E: set-up of a test organisation',
      }).expect(201);
      const otherAdminPhone = newPhone();
      await post(`/organizations/${other.body.id as string}/memberships`, superAdmin, {
        phone: otherAdminPhone,
        roles: ['HOSPITAL_ADMIN'],
      }).expect(201);
      const otherAdmin = await login(otherAdminPhone);
      await get(`/organizations/${hospitalId}/departments`, otherAdmin).expect(403);
      await get(`/organizations/${other.body.id as string}/departments`, otherAdmin).expect(200);
      // Its own admin may read departments but not change them or the status.
      await get(`/organizations/${hospitalId}/departments`, hospitalAdmin).expect(200);
    });

    it('keeps creation, status and department writes to people who manage organisations', async () => {
      const writes: [string, object][] = [
        ['/organizations', { name: 'Nope', type: 'HOSPITAL' }],
        [`/organizations/${hospitalId}/status`, { status: 'SUSPENDED', reason: 'x' }],
        [`/organizations/${hospitalId}/departments`, { name: 'Nope' }],
      ];
      for (const [path, body] of writes) {
        await post(path, officer, body).expect(403);
        await post(path, outsider, body).expect(403);
        await post(path, hospitalAdmin, body).expect(403);
        await http().post(`/api/v1${path}`).send(body).expect(401);
      }
      const rows = await db.query<{ status: string }[]>(
        'SELECT status FROM organizations WHERE id = $1',
        [hospitalId],
      );
      expect(rows[0].status).toBe('ACTIVE');
    });
  });
});
