import { Controller, Get, type INestApplication } from '@nestjs/common';
import { randomInt, randomUUID as randomUuid } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { computeAuditHash } from '../src/modules/audit/audit-hash';
import type { AuditLog } from '../src/modules/audit/audit-log.entity';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';
import { createTestApp } from './create-test-app';
import { createContractValidator } from './support/openapi-contract';

/** A route that (deliberately) declares no access policy. */
@Controller('e2e-no-policy')
class NoPolicyController {
  @Get()
  get(): { ok: true } {
    return { ok: true };
  }
}

const DEV_CODE = process.env.DEV_OTP_CODE as string;
/** Fictitious, per-run unique numbers in the +91 99xx range. */
const newPhone = (): string => `+9199${randomInt(10_000_000, 99_999_999)}`;

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

describe('Identity, organisation isolation, RBAC and audit (e2e)', () => {
  let app: INestApplication<App>;
  let http: () => ReturnType<typeof request>;
  let dataSource: DataSource;

  const login = async (phone: string): Promise<Tokens> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    const res = await http()
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code: DEV_CODE, deviceName: 'e2e' })
      .expect(200);
    return res.body as Tokens;
  };
  const bearer = (t: Tokens) => ({ Authorization: `Bearer ${t.accessToken}` });

  // Actors
  const superAdminPhone = newPhone();
  const hospitalAdminPhone = newPhone();
  const deskAgentPhone = newPhone();
  const otherHospitalMemberPhone = newPhone();
  const fleetOwnerPhone = newPhone();
  let superAdmin: Tokens;
  let hospitalAdmin: Tokens;
  let fleetOwner: Tokens;
  let hospitalA: string;
  let hospitalB: string;
  let fleetA: string;
  let deskAgentMembershipId: string;
  let otherHospitalMembershipId: string;

  beforeAll(async () => {
    app = await createTestApp([NoPolicyController]);
    http = () => request(app.getHttpServer());
    dataSource = app.get(DataSource);

    // Seed one Super Admin directly (what the bootstrap CLI does for a new environment).
    const platform = await dataSource
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    await app
      .get(MembershipsService)
      .addMember(platform.id, superAdminPhone, ['SUPER_ADMIN'], null, { reason: 'e2e seed' });
    superAdmin = await login(superAdminPhone);

    const create = async (name: string, type: string) =>
      (
        await http()
          .post('/api/v1/organizations')
          .set(bearer(superAdmin))
          .send({ name, type, reason: 'E2E: set-up of a test organisation' })
          .expect(201)
      ).body.id as string;
    hospitalA = await create('E2E Hospital A', 'HOSPITAL');
    hospitalB = await create('E2E Hospital B', 'HOSPITAL');
    fleetA = await create('E2E Fleet A', 'FLEET_PARTNER');

    await http()
      .post(`/api/v1/organizations/${hospitalA}/memberships`)
      .set(bearer(superAdmin))
      .send({ phone: hospitalAdminPhone, roles: ['HOSPITAL_ADMIN'] })
      .expect(201);
    otherHospitalMembershipId = (
      await http()
        .post(`/api/v1/organizations/${hospitalB}/memberships`)
        .set(bearer(superAdmin))
        .send({ phone: otherHospitalMemberPhone, roles: ['HOSPITAL_DESK_AGENT'] })
        .expect(201)
    ).body.id as string;
    await http()
      .post(`/api/v1/organizations/${fleetA}/memberships`)
      .set(bearer(superAdmin))
      .send({ phone: fleetOwnerPhone, roles: ['FLEET_OWNER'] })
      .expect(201);

    hospitalAdmin = await login(hospitalAdminPhone);
    fleetOwner = await login(fleetOwnerPhone);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('OTP authentication', () => {
    it('rejects a malformed phone number', async () => {
      await http().post('/api/v1/auth/otp/request').send({ phone: '9876543210' }).expect(400);
    });

    it('rejects a wrong code and then accepts the right one', async () => {
      const phone = newPhone();
      await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
      const wrong = DEV_CODE === '000000' ? '111111' : '000000';
      const res = await http()
        .post('/api/v1/auth/otp/verify')
        .send({ phone, code: wrong })
        .expect(401);
      expect(res.body.message).toBe('Invalid or expired code');
      await http().post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE }).expect(200);
    });

    it('does not accept the same code twice', async () => {
      const phone = newPhone();
      await login(phone);
      await http().post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE }).expect(401);
    });

    it('locks the challenge after the maximum number of wrong attempts', async () => {
      const phone = newPhone();
      await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
      const wrong = DEV_CODE === '000000' ? '111111' : '000000';
      for (let i = 0; i < Number(process.env.OTP_MAX_VERIFY_ATTEMPTS ?? 5); i += 1) {
        await http().post('/api/v1/auth/otp/verify').send({ phone, code: wrong }).expect(401);
      }
      await http().post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE }).expect(401);
    });

    it('returns my profile for a valid access token', async () => {
      const res = await http().get('/api/v1/users/me').set(bearer(hospitalAdmin)).expect(200);
      expect(res.body.phone).toBe(hospitalAdminPhone);
      expect(res.body.memberships).toEqual([
        expect.objectContaining({
          organizationId: hospitalA,
          organizationType: 'HOSPITAL',
          roles: ['HOSPITAL_ADMIN'],
        }),
      ]);
      // A hospital user holds no platform permission.
      expect(res.body.platformPermissions).toEqual([]);
    });

    it.each([
      ['no token', undefined],
      ['a malformed token', 'Bearer not-a-jwt'],
      [
        'a token signed with another secret',
        'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl',
      ],
    ])('rejects %s with 401', async (_label, header) => {
      const req = http().get('/api/v1/users/me');
      if (header) req.set('Authorization', header);
      const res = await req.expect(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('rotates refresh tokens and revokes the session when an old one is reused', async () => {
      const first = await login(newPhone());
      const rotated = (
        await http()
          .post('/api/v1/auth/refresh')
          .send({ refreshToken: first.refreshToken })
          .expect(200)
      ).body as Tokens;
      expect(rotated.refreshToken).not.toBe(first.refreshToken);
      await http().get('/api/v1/users/me').set(bearer(rotated)).expect(200);

      // Replaying the old token signals theft: the whole session is revoked.
      await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken })
        .expect(401);
      await http().get('/api/v1/users/me').set(bearer(rotated)).expect(401);
      await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rotated.refreshToken })
        .expect(401);
    });

    it('logout invalidates the access token immediately', async () => {
      const tokens = await login(newPhone());
      await http().post('/api/v1/auth/logout').set(bearer(tokens)).expect(204);
      await http().get('/api/v1/users/me').set(bearer(tokens)).expect(401);
    });

    it("cannot revoke another user's session", async () => {
      const victim = await login(newPhone());
      const sessions = await http().get('/api/v1/auth/sessions').set(bearer(victim)).expect(200);
      const victimSessionId = sessions.body[0].id as string;
      await http()
        .delete(`/api/v1/auth/sessions/${victimSessionId}`)
        .set(bearer(fleetOwner))
        .expect(404);
      await http().get('/api/v1/users/me').set(bearer(victim)).expect(200);
    });
  });

  describe('deny by default', () => {
    it('rejects an authenticated request to a route without an access policy', async () => {
      await http().get('/api/v1/e2e-no-policy').set(bearer(superAdmin)).expect(403);
    });

    it('requires authentication before evaluating the policy', async () => {
      await http().get('/api/v1/e2e-no-policy').expect(401);
    });
  });

  describe('organisation isolation', () => {
    it('lets a member read their own organisation', async () => {
      const res = await http()
        .get(`/api/v1/organizations/${hospitalA}`)
        .set(bearer(hospitalAdmin))
        .expect(200);
      expect(res.body).toMatchObject({ id: hospitalA, type: 'HOSPITAL' });
    });

    it.each([
      ['another hospital', () => `/api/v1/organizations/${hospitalB}`],
      ["another hospital's members", () => `/api/v1/organizations/${hospitalB}/memberships`],
      ['a fleet partner', () => `/api/v1/organizations/${fleetA}`],
      [
        'a non-existent organisation',
        () => '/api/v1/organizations/4b0c8a52-6a0f-4b8e-9c3e-1f2d3c4b5a69',
      ],
      ['a malformed organisation id', () => '/api/v1/organizations/not-a-uuid'],
    ])('returns the same 403 for %s', async (_label, path) => {
      const res = await http().get(path()).set(bearer(hospitalAdmin)).expect(403);
      expect(res.body.message).toBe('You do not have permission to perform this action');
    });

    it("prevents a fleet owner from reading a hospital's data", async () => {
      await http()
        .get(`/api/v1/organizations/${hospitalA}/memberships`)
        .set(bearer(fleetOwner))
        .expect(403);
    });

    it('cannot add members to another organisation', async () => {
      await http()
        .post(`/api/v1/organizations/${hospitalB}/memberships`)
        .set(bearer(hospitalAdmin))
        .send({ phone: newPhone(), roles: ['HOSPITAL_DESK_AGENT'] })
        .expect(403);
    });

    it('ignores no client-supplied organisation id: extra body fields are rejected', async () => {
      const res = await http()
        .post(`/api/v1/organizations/${hospitalA}/memberships`)
        .set(bearer(hospitalAdmin))
        .send({ phone: newPhone(), roles: ['HOSPITAL_DESK_AGENT'], organizationId: hospitalB })
        .expect(400);
      expect(res.body.details).toContain('property organizationId should not exist');
    });

    it("cannot edit another organisation's membership through its own organisation", async () => {
      await http()
        .patch(`/api/v1/organizations/${hospitalA}/memberships/${otherHospitalMembershipId}`)
        .set(bearer(hospitalAdmin))
        .send({ status: 'SUSPENDED', reason: 'attempted cross-tenant change' })
        .expect(404);
    });

    it('only creates organisations with the platform permission', async () => {
      await http()
        .post('/api/v1/organizations')
        .set(bearer(hospitalAdmin))
        .send({ name: 'Rogue Org', type: 'HOSPITAL', reason: 'E2E: set-up of a test organisation' })
        .expect(403);
    });
  });

  describe('role-based access control', () => {
    it('lets a hospital admin add a desk agent', async () => {
      const res = await http()
        .post(`/api/v1/organizations/${hospitalA}/memberships`)
        .set(bearer(hospitalAdmin))
        .send({ phone: deskAgentPhone, roles: ['HOSPITAL_DESK_AGENT'] })
        .expect(201);
      deskAgentMembershipId = res.body.id as string;
      expect(res.body.roles).toEqual(['HOSPITAL_DESK_AGENT']);
      const maskedPhone = res.body.phone as string;
      expect(maskedPhone).not.toBe(deskAgentPhone); // masked
      expect(maskedPhone.endsWith(deskAgentPhone.slice(-4))).toBe(true);
    });

    it.each([
      ['a platform role', ['DISPATCHER']],
      ['super admin', ['SUPER_ADMIN']],
      ['a fleet role', ['FLEET_OWNER']],
      ['the personal patient role', ['PATIENT']],
      ['an unknown role', ['ROOT']],
    ])('refuses to grant %s in a hospital', async (_label, roles) => {
      await http()
        .post(`/api/v1/organizations/${hospitalA}/memberships`)
        .set(bearer(hospitalAdmin))
        .send({ phone: newPhone(), roles })
        .expect(400);
    });

    it('denies member management to a desk agent', async () => {
      const deskAgent = await login(deskAgentPhone);
      await http().get(`/api/v1/organizations/${hospitalA}`).set(bearer(deskAgent)).expect(200);
      await http()
        .get(`/api/v1/organizations/${hospitalA}/memberships`)
        .set(bearer(deskAgent))
        .expect(403);
    });

    it('forbids changing your own membership', async () => {
      const me = await http().get('/api/v1/users/me').set(bearer(hospitalAdmin)).expect(200);
      await http()
        .patch(
          `/api/v1/organizations/${hospitalA}/memberships/${me.body.memberships[0].membershipId}`,
        )
        .set(bearer(hospitalAdmin))
        .send({ roles: ['HOSPITAL_ADMIN', 'HOSPITAL_DESK_AGENT'], reason: 'Covering the desk' })
        .expect(403);
    });

    it('requires a reason to suspend, and suspension removes access', async () => {
      await http()
        .patch(`/api/v1/organizations/${hospitalA}/memberships/${deskAgentMembershipId}`)
        .set(bearer(hospitalAdmin))
        .send({ status: 'SUSPENDED' })
        .expect(400);

      await http()
        .patch(`/api/v1/organizations/${hospitalA}/memberships/${deskAgentMembershipId}`)
        .set(bearer(hospitalAdmin))
        .send({ status: 'SUSPENDED', reason: 'Left the discharge desk team' })
        .expect(200);

      const deskAgent = await login(deskAgentPhone);
      await http().get(`/api/v1/organizations/${hospitalA}`).set(bearer(deskAgent)).expect(403);
    });

    it('allows one person to hold memberships in several organisations (OQ-012 default)', async () => {
      await http()
        .post(`/api/v1/organizations/${fleetA}/memberships`)
        .set(bearer(superAdmin))
        .send({ phone: hospitalAdminPhone, roles: ['DRIVER_EMT'] })
        .expect(201);
      // Roles do not leak between organisations: a driver cannot manage fleet members.
      await http()
        .get(`/api/v1/organizations/${fleetA}/memberships`)
        .set(bearer(hospitalAdmin))
        .expect(403);
      await http().get(`/api/v1/organizations/${fleetA}`).set(bearer(hospitalAdmin)).expect(200);
    });

    it('lets a Super Admin reach any organisation, recorded as a platform override', async () => {
      await http()
        .get(`/api/v1/organizations/${hospitalB}/memberships`)
        .set(bearer(superAdmin))
        .expect(200);

      const audit = await http()
        .get(`/api/v1/organizations/${hospitalB}/audit-logs`)
        .set(bearer(superAdmin))
        .expect(200);
      const override = (audit.body.items as { action: string; platformOverride: boolean }[]).find(
        (i) => i.action === 'access.platform_override',
      );
      expect(override).toMatchObject({ platformOverride: true });
    });
  });

  describe('audit trail', () => {
    it('records sensitive actions with actor, entity, organisation, reason and correlation ID', async () => {
      const res = await http()
        .get(`/api/v1/organizations/${hospitalA}/audit-logs`)
        .set(bearer(superAdmin))
        .set('x-correlation-id', 'e2e-audit-read-01')
        .expect(200);
      const items = res.body.items as Record<string, unknown>[];
      const actions = items.map((i) => i.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'organization.created',
          'membership.created',
          'membership.updated',
        ]),
      );

      const suspension = items.find(
        (i) => i.action === 'membership.updated' && i.entityId === deskAgentMembershipId,
      );
      expect(suspension).toMatchObject({
        organizationId: hospitalA,
        reason: 'Left the discharge desk team',
        metadata: expect.objectContaining({ previousStatus: 'ACTIVE', status: 'SUSPENDED' }),
      });
      expect(suspension?.actorUserId).toEqual(expect.any(String));
      expect(suspension?.correlationId).toEqual(expect.any(String));
    });

    it('never stores phone numbers, OTP codes or tokens', async () => {
      const rows = await dataSource.query<Record<string, unknown>[]>('SELECT * FROM audit_logs');
      const dump = JSON.stringify(rows);
      for (const secret of [
        superAdminPhone,
        hospitalAdminPhone,
        deskAgentPhone,
        superAdmin.accessToken,
        superAdmin.refreshToken,
      ]) {
        expect(dump).not.toContain(secret);
      }
      expect(dump).not.toContain(`"${DEV_CODE}"`);
    });

    it('denies audit access without the audit permission', async () => {
      await http()
        .get(`/api/v1/organizations/${hospitalA}/audit-logs`)
        .set(bearer(hospitalAdmin))
        .expect(403);
      await http().get('/api/v1/audit-logs/integrity').set(bearer(hospitalAdmin)).expect(403);
    });

    describe('platform-wide search (E3.16)', () => {
      interface Item {
        sequence: string;
        action: string;
        entityType: string;
        entityId: string | null;
        organizationId: string | null;
        reason: string | null;
        occurredAt: string;
        actorUserId: string | null;
        actorName: string | null;
        actorRoles: string[];
        organizationName: string | null;
      }
      const search = async (query: string, who: Tokens = superAdmin) =>
        (await http().get(`/api/v1/audit-logs${query}`).set(bearer(who)).expect(200)).body as {
          items: Item[];
          nextBeforeSequence: string | null;
        };
      let superAdminUserId: string;

      beforeAll(async () => {
        const [row] = await dataSource.query<{ id: string }[]>(
          'SELECT id FROM users WHERE phone_e164 = $1',
          [superAdminPhone],
        );
        superAdminUserId = row.id;
      });

      it('returns newest first with the actor, role and organisation name, in the documented shape', async () => {
        const res = await http()
          .get('/api/v1/audit-logs?limit=20')
          .set(bearer(superAdmin))
          .expect(200);
        createContractValidator(app).assertResponse('get', '/api/v1/audit-logs', 200, res.body);
        const items = (res.body as { items: Item[] }).items;
        expect(items.length).toBeGreaterThan(3);
        const sequences = items.map((i) => BigInt(i.sequence));
        expect(sequences).toEqual([...sequences].sort((a, b) => (a < b ? 1 : -1)));
        const created = items.find((i) => i.action === 'membership.created' && i.actorUserId);
        expect(created?.actorRoles).toContain('SUPER_ADMIN');
        const org = items.find((i) => i.organizationId === hospitalA);
        expect(org?.organizationName).toEqual(expect.any(String));
      });

      it('filters by actor, action prefix, entity and organisation', async () => {
        const byActor = await search(`?actor=${superAdminUserId}&limit=100`);
        expect(byActor.items.length).toBeGreaterThan(0);
        expect(byActor.items.every((i) => i.actorUserId === superAdminUserId)).toBe(true);

        const byAction = await search('?action=membership.&limit=100');
        expect(byAction.items.length).toBeGreaterThan(0);
        expect(byAction.items.every((i) => i.action.startsWith('membership.'))).toBe(true);
        const exact = await search('?action=membership.updated&limit=100');
        expect(exact.items.every((i) => i.action === 'membership.updated')).toBe(true);

        const byEntity = await search(
          `?entityType=membership&entityId=${deskAgentMembershipId}&limit=100`,
        );
        expect(byEntity.items.map((i) => i.action)).toEqual(
          expect.arrayContaining(['membership.created', 'membership.updated']),
        );
        expect(byEntity.items.every((i) => i.entityId === deskAgentMembershipId)).toBe(true);

        const byOrg = await search(`?organizationId=${hospitalA}&limit=100`);
        expect(byOrg.items.length).toBeGreaterThan(0);
        expect(byOrg.items.every((i) => i.organizationId === hospitalA)).toBe(true);

        // Filters combine with AND: the person who made the change, in that organisation, for that action.
        const suspension = byEntity.items.find((i) => i.action === 'membership.updated');
        const combined = await search(
          `?organizationId=${hospitalA}&action=membership.updated&actor=${suspension?.actorUserId as string}`,
        );
        expect(combined.items.map((i) => i.entityId)).toContain(deskAgentMembershipId);
        expect(combined.items.every((i) => i.actorUserId === suspension?.actorUserId)).toBe(true);
        const none = await search(
          `?organizationId=${hospitalA}&action=membership.updated&actor=${randomUuid()}`,
        );
        expect(none.items).toEqual([]);
      });

      it('filters by dates: a plain "to" date includes that whole day', async () => {
        const day = new Date().toISOString().slice(0, 10);
        const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
        const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
        const today = await search(`?organizationId=${hospitalA}&from=${day}&to=${day}&limit=100`);
        expect(today.items.length).toBeGreaterThan(0);
        expect((await search(`?from=${tomorrow}`)).items).toEqual([]);
        expect((await search(`?to=${yesterday}&organizationId=${hospitalA}`)).items).toEqual([]);
        const moment = await search(
          `?organizationId=${hospitalA}&to=${new Date(Date.now() + 60_000).toISOString()}`,
        );
        expect(moment.items.length).toBeGreaterThan(0);
      });

      it('searches words in the reason, action and entity type, treating % and _ literally', async () => {
        const byReason = await search('?q=discharge%20desk&limit=100');
        expect(byReason.items.some((i) => i.entityId === deskAgentMembershipId)).toBe(true);
        const byAction = await search('?q=membership.created&limit=100');
        expect(byAction.items.length).toBeGreaterThan(0);
        expect((await search(`?q=${encodeURIComponent('%')}`)).items).toEqual([]);
        // "_" is a letter to look for, not "any one character": every hit really contains one.
        const underscore = await search(`?q=${encodeURIComponent('_')}&limit=100`);
        expect(underscore.items.length).toBeGreaterThan(0);
        expect(
          underscore.items.every((i) =>
            [i.action, i.entityType, i.reason ?? '', i.actorName ?? ''].some((t) =>
              t.includes('_'),
            ),
          ),
        ).toBe(true);
        expect((await search('?q=zzz-no-such-words-zzz')).items).toEqual([]);
      });

      it('pages by sequence without gaps or repeats', async () => {
        const seen: string[] = [];
        let before: string | null = null;
        for (let page = 0; page < 3; page += 1) {
          const res: { items: Item[]; nextBeforeSequence: string | null } = await search(
            `?limit=2${before ? `&beforeSequence=${before}` : ''}`,
          );
          expect(res.items).toHaveLength(2);
          expect(res.nextBeforeSequence).toBe(res.items[1].sequence);
          seen.push(...res.items.map((i) => i.sequence));
          before = res.nextBeforeSequence;
        }
        expect(new Set(seen).size).toBe(6);
        const numeric = seen.map((x) => BigInt(x));
        expect(numeric).toEqual([...numeric].sort((a, b) => (a < b ? 1 : -1)));
        const all = await search('?limit=100');
        expect(all.items.slice(0, 6).map((i) => i.sequence)).toEqual(seen);
      });

      it('has no next page when the results are fewer than the limit', async () => {
        const res = await search(`?organizationId=${hospitalA}&limit=100`);
        expect(res.nextBeforeSequence).toBeNull();
      });

      it('refuses malformed filters', async () => {
        for (const bad of [
          '?actor=not-a-uuid',
          '?organizationId=1234',
          '?from=yesterday',
          '?to=31-12-2026',
          '?limit=0',
          '?limit=101',
          '?beforeSequence=abc',
        ]) {
          await http().get(`/api/v1/audit-logs${bad}`).set(bearer(superAdmin)).expect(400);
        }
      });

      it('is for people with the platform audit permission only', async () => {
        await http().get('/api/v1/audit-logs').set(bearer(hospitalAdmin)).expect(403);
        await http().get('/api/v1/audit-logs').set(bearer(fleetOwner)).expect(403);
        await http().get('/api/v1/audit-logs').expect(401);
      });
    });

    it('reports an intact hash chain', async () => {
      const res = await http()
        .get('/api/v1/audit-logs/integrity')
        .set(bearer(superAdmin))
        .expect(200);
      expect(res.body.valid).toBe(true);
      expect(res.body.checked).toBeGreaterThan(0);
    });

    it.each([
      ['UPDATE', "UPDATE audit_logs SET reason = 'tampered'"],
      ['DELETE', 'DELETE FROM audit_logs'],
      ['TRUNCATE', 'TRUNCATE audit_logs'],
    ])('blocks %s at the database level', async (_op, sql) => {
      await expect(dataSource.query(sql)).rejects.toThrow(/append-only/);
    });

    it('detects a modified record through the hash chain', async () => {
      // Simulate a privileged attacker who disables the trigger, inside a
      // transaction that is rolled back afterwards.
      const runner = dataSource.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      try {
        await runner.query(
          'ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_block_update_delete',
        );
        await runner.query(
          `UPDATE audit_logs SET reason = 'covered up'
            WHERE sequence = (SELECT max(sequence) FROM audit_logs WHERE reason IS NOT NULL)`,
        );
        const rows = await runner.manager
          .getRepository<AuditLog>('AuditLog')
          .createQueryBuilder('a')
          .orderBy('a.sequence', 'ASC')
          .getMany();

        let previous: string | null = null;
        let broken = false;
        for (const row of rows) {
          if (row.previousHash !== previous || row.hash !== computeAuditHash(previous, row)) {
            broken = true;
            break;
          }
          previous = row.hash;
        }
        expect(broken).toBe(true);
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }

      const res = await http()
        .get('/api/v1/audit-logs/integrity')
        .set(bearer(superAdmin))
        .expect(200);
      expect(res.body.valid).toBe(true);
    });
  });
});
