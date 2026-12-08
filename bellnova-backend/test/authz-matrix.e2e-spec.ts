import { RequestMethod, VERSION_NEUTRAL, type ExecutionContext } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, VERSION_METADATA } from '@nestjs/common/constants';
import type { INestApplication } from '@nestjs/common';
import { DiscoveryService, ModulesContainer } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { randomInt, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import {
  ACCESS_POLICY_KEY,
  type AccessPolicy,
} from '../src/modules/access-control/access.decorators';
import type { AuthorizationGuard } from '../src/modules/access-control/authorization.guard';
import { VIEW_ACCESS } from '../src/modules/analytics/analytics-rules';

/**
 * Authorisation matrix, Phase 6 release gate (P6-06, P6-07).
 *
 * Every HTTP operation of the running application is enumerated from the controllers themselves (not from a list kept
 * by hand), so a new route is covered the moment it exists, and a route without a policy fails here. For each operation
 * and each persona the real AuthorizationGuard decides, and the answer is compared with what the role and permission
 * tables say it must be. Denied requests are also sent over HTTP: anonymous callers must get 401, a signed-in person
 * with no role must get 403, and none of them may reach a handler.
 *
 * Set AUTHZ_MATRIX_OUT=<file> to write the matrix as Markdown (docs/security/AUTHZ_MATRIX.md is produced this way).
 */
const devCode = () => process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9196${randomInt(10_000_000, 99_999_999)}`;

interface Operation {
  method: string;
  /** Express style, e.g. /api/v1/organizations/:organizationId. */
  path: string;
  /** OpenAPI style, e.g. /api/v1/organizations/{organizationId}. */
  openApiPath: string;
  controller: object;
  handler: (...args: never[]) => unknown;
  policy: AccessPolicy | undefined;
  label: string;
}

interface Persona {
  key: string;
  /** The role code, or null for a person with no role. */
  role: string | null;
  scope: 'PLATFORM' | 'FLEET_PARTNER' | 'HOSPITAL' | 'NONE';
  /** The organisation the person belongs to, null for platform staff (their org is the platform) and for no role. */
  orgKey: 'fleetA' | 'fleetB' | 'hospitalH' | 'hospitalI' | 'platform' | null;
  userId: string;
}

const METHOD_NAMES: Record<number, string> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.DELETE]: 'DELETE',
  [RequestMethod.PATCH]: 'PATCH',
  [RequestMethod.OPTIONS]: 'OPTIONS',
  [RequestMethod.HEAD]: 'HEAD',
  [RequestMethod.ALL]: 'ALL',
};

const first = (value: unknown): string => {
  const v = Array.isArray(value) ? (value[0] as unknown) : value;
  return typeof v === 'string' ? v : '';
};

function joinPath(...parts: string[]): string {
  return (
    '/' +
    parts
      .flatMap((p) => p.split('/'))
      .filter((p) => p !== '')
      .join('/')
  );
}

/** Public routes that exist on purpose, with why. A new public route must be added here by a reviewer. */
const EXPECTED_PUBLIC: Record<string, string> = {
  'GET /api/health/live': 'liveness probe, no data',
  'GET /api/health/ready': 'readiness probe, no data',
  'POST /api/v1/auth/otp/request':
    'sign-in step 1; answers the same whether or not the number exists',
  'POST /api/v1/auth/otp/verify': 'sign-in step 2; needs the one-time code',
  'POST /api/v1/auth/refresh': 'exchanges a refresh token for a new session',
  'POST /api/v1/auth/mfa/verify':
    'sign-in step 3; needs the challenge from step 2 and an authenticator code',
  'POST /api/v1/auth/mfa/enrol': 'two-step set-up; needs the challenge from step 2',
  'POST /api/v1/auth/mfa/confirm':
    'two-step set-up; needs the challenge from step 2 and a valid first code',
  'POST /api/v1/auth/recovery-requests':
    'a staff member who cannot sign in asks for a reset; always answers 202',
  'POST /api/v1/payments/webhooks/:provider':
    'payment gateway callback; authenticated by signature',
};

/** Operations that are real but deliberately left out of the OpenAPI document. */
const EXPECTED_NOT_IN_OPENAPI = ['POST /api/v1/payments/webhooks/{provider}'];

describe('Authorisation matrix: Phase 6 release gate (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let guard: AuthorizationGuard;
  let operations: Operation[] = [];
  let openApiOperations: Set<string>;
  const personas: Persona[] = [];
  const orgs = {} as Record<'platform' | 'fleetA' | 'fleetB' | 'hospitalH' | 'hospitalI', string>;
  /** role code -> permission codes, straight from the tables. */
  const rolePermissions = new Map<string, Set<string>>();
  let noRoleToken: string;

  const http = () => request(app.getHttpServer());

  const login = async (phone: string): Promise<string> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    const res = await http()
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code: devCode() })
      .expect(200);
    return (res.body as { accessToken: string }).accessToken;
  };

  /** A concrete URL for an Express path: the organisation parameter gets a real organisation, others a random id. */
  const concrete = (path: string, organizationId: string): string =>
    path.replace(/:([A-Za-z]+)/g, (_m, name: string) =>
      name === 'organizationId' ? organizationId : randomUUID(),
    );

  const decide = async (
    op: Operation,
    userId: string,
    organizationId: string,
  ): Promise<boolean> => {
    const params: Record<string, string> = {};
    for (const name of op.path.matchAll(/:([A-Za-z]+)/g)) {
      params[name[1]] = name[1] === 'organizationId' ? organizationId : randomUUID();
    }
    const req = {
      method: op.method,
      route: { path: op.path },
      params,
      auth: { userId, sessionId: 'authz-matrix' },
    };
    const context = {
      getType: () => 'http',
      getHandler: () => op.handler,
      getClass: () => op.controller.constructor,
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    try {
      return await guard.canActivate(context);
    } catch {
      return false;
    }
  };

  /** What the tables say: may this persona perform this operation on this organisation? */
  const expected = (op: Operation, p: Persona, organizationId: string): boolean => {
    const policy = op.policy;
    if (!policy) return false;
    if (policy.kind === 'public' || policy.kind === 'authenticated') return true;
    const permissions = p.role
      ? (rolePermissions.get(`${p.scope}:${p.role}`) ?? new Set())
      : new Set<string>();
    if (policy.scope === 'platform')
      return p.scope === 'PLATFORM' && permissions.has(policy.permission);
    const member =
      p.orgKey !== null && p.orgKey !== 'platform' && orgs[p.orgKey] === organizationId;
    if (member && permissions.has(policy.permission)) return true;
    return (
      policy.platformPermission !== undefined &&
      p.scope === 'PLATFORM' &&
      permissions.has(policy.platformPermission)
    );
  };

  beforeAll(async () => {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const { createTestApp } = require('./create-test-app') as typeof import('./create-test-app');
    const { MembershipsService } =
      require('../src/modules/organizations/memberships.service') as typeof import('../src/modules/organizations/memberships.service');
    const { Organization } =
      require('../src/modules/organizations/organization.entity') as typeof import('../src/modules/organizations/organization.entity');
    const { AuthorizationGuard: Guard } =
      require('../src/modules/access-control/authorization.guard') as typeof import('../src/modules/access-control/authorization.guard');
    /* eslint-enable @typescript-eslint/no-require-imports */
    app = (await createTestApp()) as INestApplication<App>;
    db = app.get(DataSource);
    guard = app.get(Guard);
    const memberships = app.get(MembershipsService);

    // 1. Every operation, from the controllers.
    // DiscoveryModule is not imported by the application, so build the same view from the modules container.
    const discovery = new DiscoveryService(app.get(ModulesContainer));
    for (const wrapper of discovery.getControllers()) {
      const metatype = wrapper.metatype as (new (...a: never[]) => object) | null;
      if (!metatype || !wrapper.instance) continue;
      const controllerPath = first(Reflect.getMetadata(PATH_METADATA, metatype));
      const controllerVersion = Reflect.getMetadata(VERSION_METADATA, metatype) as unknown;
      for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
        const handler = (metatype.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function' || name === 'constructor') continue;
        const methodCode = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
        if (methodCode === undefined) continue;
        const paths: string[] = [].concat(Reflect.getMetadata(PATH_METADATA, handler) ?? '/');
        const handlerVersion = Reflect.getMetadata(VERSION_METADATA, handler) as unknown;
        const version = handlerVersion ?? controllerVersion ?? '1';
        const prefix = version === VERSION_NEUTRAL ? ['api'] : ['api', `v${first(version) || '1'}`];
        for (const handlerPath of paths) {
          const path = joinPath(...prefix, controllerPath, handlerPath);
          const method = METHOD_NAMES[methodCode];
          operations.push({
            method,
            path,
            openApiPath: path.replace(/:([A-Za-z]+)/g, '{$1}'),
            controller: wrapper.instance as object,
            handler: handler as Operation['handler'],
            policy:
              Reflect.getMetadata(ACCESS_POLICY_KEY, handler) ??
              (Reflect.getMetadata(ACCESS_POLICY_KEY, metatype) as AccessPolicy | undefined),
            label: `${method} ${path}`,
          });
        }
      }
    }
    operations = operations.sort((a, b) => a.label.localeCompare(b.label));

    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('authz-matrix').build(),
    );
    openApiOperations = new Set(
      Object.entries(document.paths).flatMap(([path, item]) =>
        Object.keys(item as object)
          .filter((m) => ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'].includes(m))
          .map((m) => `${m.toUpperCase()} ${path}`),
      ),
    );

    // 2. What each role may do, from the tables.
    const rows = await db.query<{ scope: string; code: string; permission_code: string }[]>(
      `SELECT r.scope, r.code, rp.permission_code
         FROM roles r JOIN role_permissions rp ON rp.role_id = r.id`,
    );
    for (const row of rows) {
      const key = `${row.scope}:${row.code}`;
      if (!rolePermissions.has(key)) rolePermissions.set(key, new Set());
      rolePermissions.get(key)?.add(row.permission_code);
    }

    // 3. Four tenants and one person for every role that exists.
    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    orgs.platform = platform.id;
    const adminPhone = newPhone();
    const admin = await memberships.addMember(platform.id, adminPhone, ['SUPER_ADMIN'], null);
    const adminToken = await login(adminPhone);
    const create = async (name: string, type: string) =>
      (
        await http()
          .post('/api/v1/organizations')
          .set({ Authorization: `Bearer ${adminToken}` })
          .send({ name, type, reason: 'E2E: authorisation matrix tenant' })
          .expect(201)
      ).body.id as string;
    const tag = randomUUID().slice(0, 6);
    orgs.fleetA = await create(`Matrix Fleet A ${tag}`, 'FLEET_PARTNER');
    orgs.fleetB = await create(`Matrix Fleet B ${tag}`, 'FLEET_PARTNER');
    orgs.hospitalH = await create(`Matrix Hospital H ${tag}`, 'HOSPITAL');
    orgs.hospitalI = await create(`Matrix Hospital I ${tag}`, 'HOSPITAL');

    const add = async (
      scope: Persona['scope'],
      role: string,
      orgKey: NonNullable<Persona['orgKey']>,
    ) => {
      const phone = newPhone();
      const m = await memberships.addMember(orgs[orgKey], phone, [role], null);
      personas.push({
        key: `${role}${orgKey === 'platform' ? '' : `@${orgKey}`}`,
        role,
        scope,
        orgKey,
        userId: m.userId,
      });
    };
    personas.push({
      key: 'SUPER_ADMIN',
      role: 'SUPER_ADMIN',
      scope: 'PLATFORM',
      orgKey: 'platform',
      userId: admin.userId,
    });
    for (const role of ['COMPLIANCE_QUALITY', 'DISPATCHER', 'FINANCE', 'SHIFT_SUPERVISOR']) {
      await add('PLATFORM', role, 'platform');
    }
    await add('FLEET_PARTNER', 'FLEET_OWNER', 'fleetA');
    await add('FLEET_PARTNER', 'DRIVER_EMT', 'fleetA');
    await add('FLEET_PARTNER', 'FLEET_OWNER', 'fleetB');
    await add('HOSPITAL', 'HOSPITAL_ADMIN', 'hospitalH');
    await add('HOSPITAL', 'HOSPITAL_DESK_AGENT', 'hospitalH');
    await add('HOSPITAL', 'HOSPITAL_ADMIN', 'hospitalI');

    noRoleToken = await login(newPhone());
    const me = await http()
      .get('/api/v1/users/me')
      .set({ Authorization: `Bearer ${noRoleToken}` })
      .expect(200);
    personas.push({
      key: 'no role',
      role: null,
      scope: 'NONE',
      orgKey: null,
      userId: (me.body as { id: string }).id,
    });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  describe('the operations', () => {
    it('are found on the running application, and every one has an access policy', () => {
      expect(operations.length).toBeGreaterThan(100);
      const unguarded = operations.filter((o) => !o.policy).map((o) => o.label);
      expect(unguarded).toEqual([]);
    });

    it('are exactly the operations of the OpenAPI document (nothing hidden, nothing missing)', () => {
      const discovered = new Set(operations.map((o) => `${o.method} ${o.openApiPath}`));
      expect([...discovered].filter((o) => !openApiOperations.has(o)).sort()).toEqual(
        EXPECTED_NOT_IN_OPENAPI,
      );
      expect([...openApiOperations].filter((o) => !discovered.has(o)).sort()).toEqual([]);
    });

    it('are public only where it was decided, and nowhere else', () => {
      const publicOnes = operations
        .filter((o) => o.policy?.kind === 'public')
        .map((o) => o.label)
        .sort();
      expect(publicOnes).toEqual(Object.keys(EXPECTED_PUBLIC).sort());
    });
  });

  describe('the guard, for every operation and every persona', () => {
    it('allows exactly what the role and permission tables say, and nothing more', async () => {
      const mismatches: string[] = [];
      let decisions = 0;
      for (const op of operations) {
        const organizationRoute = op.path.includes(':organizationId');
        const targets = organizationRoute ? [orgs.fleetA, orgs.hospitalH] : [orgs.fleetA];
        for (const organizationId of targets) {
          for (const persona of personas) {
            const actual = await decide(op, persona.userId, organizationId);
            decisions += 1;
            if (actual !== expected(op, persona, organizationId)) {
              mismatches.push(
                `${op.label} as ${persona.key}${organizationRoute ? ` on ${organizationId === orgs.fleetA ? 'fleetA' : 'hospitalH'}` : ''}: guard says ${actual}`,
              );
            }
          }
        }
      }
      expect(decisions).toBeGreaterThan(operations.length * personas.length - 1);
      expect(mismatches).toEqual([]);
    }, 300_000);

    it('keeps a tenant out of every other tenant (no operation lets a member of one reach another)', async () => {
      const leaks: string[] = [];
      const crossTenant = personas.filter(
        (p) => p.scope === 'FLEET_PARTNER' || p.scope === 'HOSPITAL',
      );
      for (const op of operations) {
        if (!op.path.includes(':organizationId') || op.policy?.kind !== 'permission') continue;
        for (const persona of crossTenant) {
          for (const organizationId of Object.values(orgs).filter(
            (id) => id !== orgs.platform && id !== orgs[persona.orgKey as keyof typeof orgs],
          )) {
            if (await decide(op, persona.userId, organizationId)) {
              leaks.push(`${op.label}: ${persona.key} reached ${organizationId}`);
            }
          }
        }
      }
      expect(leaks).toEqual([]);
    }, 300_000);

    it('gives a person with no role nothing beyond the routes open to every signed-in person', async () => {
      const noRole = personas.find((p) => p.key === 'no role') as Persona;
      const allowed: string[] = [];
      for (const op of operations) {
        if (await decide(op, noRole.userId, orgs.fleetA)) allowed.push(op.label);
      }
      const open = operations
        .filter((o) => o.policy?.kind === 'public' || o.policy?.kind === 'authenticated')
        .map((o) => o.label);
      expect(allowed.sort()).toEqual(open.sort());
    }, 120_000);

    it('keeps finance and money powers away from dispatchers, supervisors and every tenant role', async () => {
      const moneyOps = operations.filter(
        (o) =>
          o.policy?.kind === 'permission' &&
          o.policy.scope === 'platform' &&
          /^platform\.finance\./.test(o.policy.permission),
      );
      expect(moneyOps.length).toBeGreaterThan(10);
      for (const key of [
        'DISPATCHER',
        'SHIFT_SUPERVISOR',
        'COMPLIANCE_QUALITY',
        'FLEET_OWNER@fleetA',
        'HOSPITAL_ADMIN@hospitalH',
      ]) {
        const persona = personas.find((p) => p.key === key) as Persona;
        for (const op of moneyOps) {
          const policy = op.policy as Extract<AccessPolicy, { kind: 'permission' }>;
          const should =
            rolePermissions.get(`${persona.scope}:${persona.role}`)?.has(policy.permission) ??
            false;
          expect(await decide(op, persona.userId, orgs.fleetA)).toBe(should);
        }
      }
    }, 120_000);
  });

  describe('over HTTP, where a refusal must come before any handler runs', () => {
    const guarded = () => operations.filter((o) => o.policy?.kind !== 'public');

    it('answers 401 to an anonymous caller on every route that is not public', async () => {
      const wrong: string[] = [];
      for (const op of guarded()) {
        const res = await http()[op.method.toLowerCase() as 'get'](concrete(op.path, orgs.fleetA));
        if (res.status !== 401) wrong.push(`${op.label} -> ${res.status}`);
      }
      expect(wrong).toEqual([]);
    }, 300_000);

    it('answers 403 to a signed-in person with no role on every route that needs a permission', async () => {
      const wrong: string[] = [];
      for (const op of guarded().filter((o) => o.policy?.kind === 'permission')) {
        const res = await http()
          [op.method.toLowerCase() as 'get'](concrete(op.path, orgs.fleetA))
          .set({ Authorization: `Bearer ${noRoleToken}` });
        if (res.status !== 403) wrong.push(`${op.label} -> ${res.status}`);
      }
      expect(wrong).toEqual([]);
    }, 300_000);

    it('answers 403 to a fleet owner of another tenant on every organisation route of this tenant', async () => {
      const phone = newPhone();
      const { MembershipsService } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('../src/modules/organizations/memberships.service') as typeof import('../src/modules/organizations/memberships.service');
      await app.get(MembershipsService).addMember(orgs.fleetB, phone, ['FLEET_OWNER'], null);
      const token = await login(phone);
      const wrong: string[] = [];
      for (const op of guarded().filter(
        (o) =>
          o.path.includes(':organizationId') &&
          o.policy?.kind === 'permission' &&
          (o.policy as { platformPermission?: string }).platformPermission === undefined,
      )) {
        const res = await http()
          [op.method.toLowerCase() as 'get'](concrete(op.path, orgs.fleetA))
          .set({ Authorization: `Bearer ${token}` });
        if (res.status !== 403) wrong.push(`${op.label} -> ${res.status}`);
      }
      expect(wrong).toEqual([]);
    }, 300_000);
  });

  it('writes the matrix when asked (AUTHZ_MATRIX_OUT)', async () => {
    const out = process.env.AUTHZ_MATRIX_OUT;
    if (!out) return;
    const short = (key: string) => key.replace('@', ' @');
    const lines: string[] = [
      '# Authorisation matrix',
      '',
      'Generated by `test/authz-matrix.e2e-spec.ts` (run with `AUTHZ_MATRIX_OUT=<file>`); do not edit by hand. The real',
      'AuthorizationGuard decided every cell. For an organisation route the cell is for a member of that organisation.',
      '',
      'This is the route-level decision. Some operations add a finer check inside the service, and those are tested in',
      'their own suites: the analytics views (table at the end), maker-checker (the approver may not be the proposer) and',
      'the organisation rule for compliance reviewers. Read the two together.',
      '',
      `Operations: ${operations.length}. Personas: ${personas.map((p) => short(p.key)).join(', ')}.`,
      '',
      '| Operation | Policy | Allowed |',
      '| --- | --- | --- |',
    ];
    for (const op of operations) {
      const policy = op.policy;
      const text =
        policy?.kind === 'public'
          ? 'public'
          : policy?.kind === 'authenticated'
            ? 'any signed-in person'
            : policy?.scope === 'platform'
              ? `platform: ${policy.permission}`
              : `organisation: ${policy?.permission}${policy?.platformPermission ? ` (or platform: ${policy.platformPermission})` : ''}`;
      const allowed: string[] = [];
      for (const persona of personas) {
        const target =
          op.path.includes(':organizationId') && persona.orgKey && persona.orgKey !== 'platform'
            ? orgs[persona.orgKey]
            : orgs.fleetA;
        if (await decide(op, persona.userId, target)) allowed.push(short(persona.key));
      }
      const everyone =
        allowed.length === personas.length ? 'everyone' : allowed.join(', ') || 'nobody';
      lines.push(`| \`${op.label}\` | ${text} | ${everyone} |`);
    }
    lines.push(
      '',
      '## Analytics views: the second check',
      '',
      'Every analytics route needs `platform.analytics.read`; the service then lets each role open only its views',
      '(`analytics-rules.ts`, tested in `analytics.e2e-spec.ts`). A role refused a view gets 403.',
      '',
      '| Screen | View | Roles | Also needs |',
      '| --- | --- | --- | --- |',
    );
    for (const [view, rule] of Object.entries(VIEW_ACCESS)) {
      lines.push(
        `| ${rule.screenId} | ${view} | ${rule.roles.join(', ')} | ${rule.permissions.join(', ') || 'nothing more'} |`,
      );
    }
    writeFileSync(out, lines.join('\n') + '\n', 'utf8');
  }, 300_000);
});
