import type { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { EventProcessorService } from '../src/modules/notifications/event-processor.service';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';
import { createTestApp } from './create-test-app';

/**
 * Staff access management (Admin console Phase 1: A-08, AU-03, AU-12; P1-05, P1-07, P1-08, P1-09).
 * MFA is off in this suite (the default for e2e); mfa.e2e-spec.ts covers two-step.
 */
const DEV_CODE = process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9199${randomInt(10_000_000, 99_999_999)}`;

describe('Identity and access management (e2e)', () => {
  let app: INestApplication<App>;
  let http: () => ReturnType<typeof request>;
  let dataSource: DataSource;
  let platformId: string;
  let sa: { Authorization: string };
  let finance: { Authorization: string };
  let saUserId: string;
  let financeUserId: string;
  const saPhone = newPhone();
  const financePhone = newPhone();

  const login = async (phone: string): Promise<string> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    const res = await http()
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code: DEV_CODE })
      .expect(200);
    return res.body.accessToken as string;
  };

  beforeAll(async () => {
    app = await createTestApp();
    http = () => request(app.getHttpServer());
    dataSource = app.get(DataSource);
    platformId = (
      await dataSource.getRepository(Organization).findOneOrFail({ where: { type: 'PLATFORM' } })
    ).id;
    const memberships = app.get(MembershipsService);
    saUserId = (
      await memberships.addMember(platformId, saPhone, ['SUPER_ADMIN'], null, { reason: 'iam e2e' })
    ).userId;
    financeUserId = (
      await memberships.addMember(platformId, financePhone, ['FINANCE'], null, {
        reason: 'iam e2e',
      })
    ).userId;
    sa = { Authorization: `Bearer ${await login(saPhone)}` };
    finance = { Authorization: `Bearer ${await login(financePhone)}` };
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('authorization (generated: every new endpoint)', () => {
    const someId = randomUUID();
    const routes: {
      method: 'get' | 'post' | 'put';
      path: string;
      body?: object;
      permission: boolean;
    }[] = [
      { method: 'get', path: '/api/v1/iam/staff', permission: true },
      {
        method: 'post',
        path: `/api/v1/iam/staff/${someId}/mfa-reset`,
        body: { reason: 'x reason' },
        permission: true,
      },
      { method: 'get', path: '/api/v1/iam/roles', permission: true },
      {
        method: 'put',
        path: '/api/v1/iam/roles/FINANCE/permissions',
        body: { permissionCodes: [], reason: 'x reason' },
        permission: true,
      },
      { method: 'get', path: '/api/v1/iam/access-requests', permission: true },
      {
        method: 'post',
        path: `/api/v1/iam/access-requests/${someId}/decision`,
        body: { decision: 'REJECT', reason: 'x reason' },
        permission: true,
      },
      {
        method: 'post',
        path: '/api/v1/iam/access-requests',
        body: { screenId: 'A-08' },
        permission: false,
      },
      { method: 'get', path: '/api/v1/meta/environment', permission: false },
      {
        method: 'post',
        path: '/api/v1/auth/mfa/backup-codes',
        body: { code: '123456' },
        permission: false,
      },
    ];

    it.each(routes)('$method $path → 401 without a token', async (r) => {
      await http()
        [r.method](r.path)
        .send(r.body ?? {})
        .expect(401);
    });

    it.each(routes.filter((r) => r.permission))(
      '$method $path → 403 for a Finance user',
      async (r) => {
        await http()
          [r.method](r.path)
          .set(finance)
          .send(r.body ?? {})
          .expect(403);
      },
    );
  });

  describe('staff list (A-08)', () => {
    it('lists platform staff with masked numbers, roles and two-step status, with paging and filters', async () => {
      const res = await http()
        .get('/api/v1/iam/staff?role=FINANCE&pageSize=100')
        .set(sa)
        .expect(200);
      expect(res.body.page).toBe(1);
      expect(res.body.pageSize).toBe(100);
      const me = (
        res.body.items as {
          userId: string;
          phone: string;
          roles: string[];
          twoStepEnrolled: boolean;
        }[]
      ).find((s) => s.userId === financeUserId);
      expect(me).toBeDefined();
      expect(me?.phone).toMatch(/^\+91\*+\d{4}$/);
      expect(me?.roles).toEqual(['FINANCE']);
      expect(me?.twoStepEnrolled).toBe(false);
      const bySuffix = await http()
        .get(`/api/v1/iam/staff?q=${financePhone.slice(-8)}`)
        .set(sa)
        .expect(200);
      expect(bySuffix.body.items.map((s: { userId: string }) => s.userId)).toContain(financeUserId);
      await http().get('/api/v1/iam/staff?pageSize=500').set(sa).expect(400);
    });

    it('shows a member who never signed in as INVITED', async () => {
      const invited = newPhone();
      await http()
        .post(`/api/v1/organizations/${platformId}/memberships`)
        .set(sa)
        .send({ phone: invited, roles: ['DISPATCHER'] })
        .expect(201);
      const res = await http()
        .get(`/api/v1/iam/staff?status=INVITED&q=${invited.slice(-8)}`)
        .set(sa)
        .expect(200);
      expect(res.body.items[0]).toMatchObject({ status: 'INVITED', roles: ['DISPATCHER'] });
    });

    it('records an invite notification (SMS + in-app) for the new person', async () => {
      const phone = newPhone();
      const created = await http()
        .post(`/api/v1/organizations/${platformId}/memberships`)
        .set(sa)
        .send({ phone, roles: ['DISPATCHER'] })
        .expect(201);
      await app.get(EventProcessorService).processOnce({});
      const rows = await dataSource.query<{ channel: string; body: string }[]>(
        `SELECT channel, body FROM notifications WHERE event_code = 'STAFF_INVITED' AND recipient_user_id = $1 ORDER BY channel`,
        [created.body.userId],
      );
      expect(rows.map((r) => r.channel)).toEqual(['IN_APP', 'SMS']);
      expect(rows[0].body).toContain('Bellnova Operations');
      expect(rows[0].body).not.toContain(phone);
    });

    it('requires a reason to change roles, and audits it', async () => {
      const phone = newPhone();
      const m = await http()
        .post(`/api/v1/organizations/${platformId}/memberships`)
        .set(sa)
        .send({ phone, roles: ['DISPATCHER'] })
        .expect(201);
      const path = `/api/v1/organizations/${platformId}/memberships/${m.body.id as string}`;
      await http()
        .patch(path)
        .set(sa)
        .send({ roles: ['SHIFT_SUPERVISOR'] })
        .expect(400);
      await http()
        .patch(path)
        .set(sa)
        .send({ roles: ['SHIFT_SUPERVISOR'], reason: 'Promoted to supervisor' })
        .expect(200);
      const [audit] = await dataSource.query<{ reason: string }[]>(
        `SELECT reason FROM audit_logs WHERE action = 'membership.updated' AND entity_id = $1 ORDER BY sequence DESC LIMIT 1`,
        [m.body.id],
      );
      expect(audit.reason).toBe('Promoted to supervisor');
    });
  });

  describe('role matrix (A-08)', () => {
    it('returns roles and permissions; SUPER_ADMIN is not editable', async () => {
      const res = await http().get('/api/v1/iam/roles').set(sa).expect(200);
      const superAdmin = res.body.roles.find((r: { code: string }) => r.code === 'SUPER_ADMIN');
      expect(superAdmin.editable).toBe(false);
      expect(superAdmin.permissions).toContain('platform.roles.manage');
      expect(res.body.permissions.map((p: { code: string }) => p.code)).toContain(
        'platform.roles.manage',
      );
    });

    it('validates and audits a permission change, then restores it', async () => {
      const before = (await http().get('/api/v1/iam/roles').set(sa).expect(200)).body.roles.find(
        (r: { code: string }) => r.code === 'FINANCE',
      ).permissions as string[];
      const put = (code: string, body: object) =>
        http().put(`/api/v1/iam/roles/${code}/permissions`).set(sa).send(body);

      await put('SUPER_ADMIN', { permissionCodes: [], reason: 'try it' }).expect(409);
      await put('FINANCE', { permissionCodes: before }).expect(400);
      await put('FINANCE', {
        permissionCodes: ['platform.not_a_permission'],
        reason: 'typo test',
      }).expect(400);
      await put('HOSPITAL_ADMIN', {
        permissionCodes: ['platform.finance.read'],
        reason: 'wrong scope',
      }).expect(400);

      const added = [...before, 'platform.audit.read'];
      const res = await put('FINANCE', {
        permissionCodes: added,
        reason: 'Finance reviews audit trail (test)',
      }).expect(200);
      expect(res.body.permissions).toContain('platform.audit.read');
      const [audit] = await dataSource.query<{ reason: string; metadata: { added: string[] } }[]>(
        `SELECT reason, metadata FROM audit_logs WHERE action = 'role.permissions_replaced' AND entity_id = 'FINANCE' ORDER BY sequence DESC LIMIT 1`,
      );
      expect(audit.reason).toBe('Finance reviews audit trail (test)');
      expect(audit.metadata.added).toEqual(['platform.audit.read']);

      // The shared test database is never reset: put FINANCE back exactly as it was.
      await put('FINANCE', { permissionCodes: before, reason: 'Restore after e2e test' }).expect(
        200,
      );
    });
  });

  describe('access requests (AU-12) and recovery (AU-03)', () => {
    it('lets anyone signed in ask for a screen once, and a Super Admin decide', async () => {
      await http()
        .post('/api/v1/iam/access-requests')
        .set(finance)
        .send({ screenId: 'nope' })
        .expect(400);
      const created = await http()
        .post('/api/v1/iam/access-requests')
        .set(finance)
        .send({ screenId: 'A-08', reason: 'I manage finance staff' })
        .expect(201);
      await http()
        .post('/api/v1/iam/access-requests')
        .set(finance)
        .send({ screenId: 'A-08' })
        .expect(409);

      const list = await http()
        .get('/api/v1/iam/access-requests?kind=ACCESS&status=PENDING&pageSize=100')
        .set(sa)
        .expect(200);
      expect(list.body.items.map((i: { id: string }) => i.id)).toContain(created.body.id);

      const decide = `/api/v1/iam/access-requests/${created.body.id as string}/decision`;
      await http().post(decide).set(sa).send({ decision: 'APPROVE' }).expect(400);
      await http()
        .post(decide)
        .set(sa)
        .send({ decision: 'REJECT', reason: 'Ask your Super Admin directly' })
        .expect(204);
      await http()
        .post(decide)
        .set(sa)
        .send({ decision: 'APPROVE', reason: 'changed mind' })
        .expect(409);
    });

    it('answers recovery requests identically for unknown numbers', async () => {
      const unknown = await http()
        .post('/api/v1/auth/recovery-requests')
        .send({ phone: newPhone(), reason: 'Lost my phone' })
        .expect(202);
      const known = await http()
        .post('/api/v1/auth/recovery-requests')
        .send({ phone: financePhone, reason: 'Lost my phone' })
        .expect(202);
      expect(unknown.body).toEqual(known.body);
    });

    it('approving a recovery request resets two-step with reason RECOVERY', async () => {
      const list = await http()
        .get('/api/v1/iam/access-requests?kind=RECOVERY&status=PENDING&pageSize=100')
        .set(sa)
        .expect(200);
      const mine = (list.body.items as { id: string; userId: string | null }[]).find(
        (i) => i.userId === financeUserId,
      );
      expect(mine).toBeDefined();
      await http()
        .post(`/api/v1/iam/access-requests/${mine?.id as string}/decision`)
        .set(sa)
        .send({ decision: 'APPROVE', reason: 'Identity confirmed by phone call' })
        .expect(204);
      const [row] = await dataSource.query<{ reset_required: boolean; reset_reason: string }[]>(
        'SELECT reset_required, reset_reason FROM user_mfa WHERE user_id = $1',
        [financeUserId],
      );
      expect(row).toEqual({ reset_required: true, reset_reason: 'RECOVERY' });
      // The reset ended the Finance user's sessions.
      await http().get('/api/v1/users/me').set(finance).expect(401);
      finance = { Authorization: `Bearer ${await login(financePhone)}` };
    });
  });

  describe('two-step reset (A-08)', () => {
    it('refuses resetting yourself and needs a reason', async () => {
      await http()
        .post(`/api/v1/iam/staff/${saUserId}/mfa-reset`)
        .set(sa)
        .send({ reason: 'self' })
        .expect(403);
      await http()
        .post(`/api/v1/iam/staff/${financeUserId}/mfa-reset`)
        .set(sa)
        .send({})
        .expect(400);
    });
  });

  describe('environment badge', () => {
    it('reports the mock tier and which adapters are mocks, without secrets', async () => {
      const res = await http().get('/api/v1/meta/environment').set(finance).expect(200);
      expect(res.body.tier).toBe('mock');
      expect(res.body.adapters.otp).toBe('mock');
      expect(res.body).toMatchObject({
        mfaEnforced: false,
        makerCheckerEnabled: false,
        idleTimeoutMinutes: 30,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/secret|password|key/i);
    });
  });
});
