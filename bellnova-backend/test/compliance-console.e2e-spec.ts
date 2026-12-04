import type { INestApplication } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { DomainEvents, type DomainEvent } from '../src/common/events/domain-events';
import { addDays, todayIn } from '../src/modules/fleet/compliance-rules';
import { ComplianceConsoleService } from '../src/modules/fleet/compliance-console.service';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';
import { createTestApp } from './create-test-app';
import { createContractValidator } from './support/openapi-contract';

const DEV_CODE = process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9198${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

interface Tokens {
  accessToken: string;
}
type EligibilityChanged = Extract<DomainEvent, { type: 'vehicle.eligibility_changed' }>;

/**
 * Admin / Finance Console, Phase 2: partner onboarding and compliance core (golden path GP-2, GP-3, GP-4),
 * the eligibility API and event (contract C-1), masking and reveal, policy versions and access.
 */
describe('Compliance console (e2e)', () => {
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
  const org = (id: string) => `/organizations/${id}`;

  let superAdmin: Tokens;
  let officer: Tokens;
  let finance: Tokens;
  let insider: Tokens; // reviewer who is also a member of fleet B
  let ownerA: Tokens;
  let ownerB: Tokens;
  let fleetA: string;
  let fleetB: string;
  let crewId: string;
  let vehicleId: string;
  const docs: Record<string, string> = {};
  const events: EligibilityChanged[] = [];
  const nameA = `E2E Console Alpha ${randomInt(1e5, 9e5)}`;
  const registration = `TS09CC${randomInt(1000, 9999)}`;
  let requiredEquipment: string[] = [];
  let photographWasRequired = false;

  const addDocument = async (
    who: Tokens,
    orgId: string,
    body: Record<string, unknown>,
    withFile = true,
  ): Promise<string> => {
    const created = await post(`${org(orgId)}/compliance-documents`, who, body).expect(201);
    const id = created.body.id as string;
    if (withFile) {
      await http()
        .post(`/api/v1${org(orgId)}/compliance-documents/${id}/files`)
        .set(auth(who))
        .attach('file', PDF, 'evidence.pdf')
        .expect(201);
    }
    return id;
  };
  const decide = (
    orgId: string,
    documentId: string,
    decision: 'VERIFY' | 'REJECT',
    reason?: string,
  ) =>
    post(`${org(orgId)}/compliance-documents/${documentId}/verification`, officer, {
      decision,
      reason,
    });
  const review = (
    orgId: string,
    subjectType: string,
    subjectId: string,
    decision: string,
    reason?: string,
    who: Tokens = officer,
  ) => post(`${org(orgId)}/compliance/reviews`, who, { subjectType, subjectId, decision, reason });
  const submit = (orgId: string, who: Tokens, subjectType: string, subjectId: string) =>
    post(`${org(orgId)}/compliance/submit`, who, { subjectType, subjectId });
  const eligibility = async () =>
    (await get(`/compliance/vehicles/${vehicleId}/eligibility`, officer).expect(200)).body as {
      status: string;
      reasons: { code: string; documentTypeCode?: string }[];
    };
  const vehicleEvents = () => events.filter((e) => e.vehicleId === vehicleId);
  const eligibilityAudits = async () =>
    Number(
      (
        await db.query<{ n: string }[]>(
          `SELECT count(*) AS n FROM audit_logs
            WHERE action = 'compliance.eligibility_changed' AND entity_id = $1`,
          [vehicleId],
        )
      )[0].n,
    );

  beforeAll(async () => {
    app = (await createTestApp()) as INestApplication<App>;
    db = app.get(DataSource);
    contract = createContractValidator(app);
    app.get(DomainEvents).subscribe('vehicle.eligibility_changed', (e) => {
      events.push(e);
      return Promise.resolve();
    });
    const memberships = app.get(MembershipsService);
    const platform = await db
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const [saPhone, officerPhone, financePhone, insiderPhone] = [
      newPhone(),
      newPhone(),
      newPhone(),
      newPhone(),
    ];
    await memberships.addMember(platform.id, saPhone, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, officerPhone, ['COMPLIANCE_QUALITY'], null);
    await memberships.addMember(platform.id, financePhone, ['FINANCE'], null);
    await memberships.addMember(platform.id, insiderPhone, ['COMPLIANCE_QUALITY'], null);
    superAdmin = await login(saPhone);
    officer = await login(officerPhone);
    finance = await login(financePhone);
    insider = await login(insiderPhone);

    const createOrg = async (name: string) =>
      (
        await post('/organizations', superAdmin, {
          name,
          type: 'FLEET_PARTNER',
          reason: 'E2E: set-up of a test organisation',
        }).expect(201)
      ).body.id as string;
    fleetA = await createOrg(nameA);
    fleetB = await createOrg(`E2E Console Bravo ${randomInt(1e5, 9e5)}`);
    const ownerAPhone = newPhone();
    const ownerBPhone = newPhone();
    await post(`${org(fleetA)}/memberships`, superAdmin, {
      phone: ownerAPhone,
      roles: ['FLEET_OWNER'],
    }).expect(201);
    await post(`${org(fleetB)}/memberships`, superAdmin, {
      phone: ownerBPhone,
      roles: ['FLEET_OWNER'],
    }).expect(201);
    // The insider reviews for the platform and is also a member of fleet B (conflict of interest).
    await post(`${org(fleetB)}/memberships`, superAdmin, {
      phone: insiderPhone,
      roles: ['DRIVER_EMT'],
    }).expect(201);
    crewId = (
      await post(`${org(fleetA)}/memberships`, superAdmin, {
        phone: newPhone(),
        roles: ['DRIVER_EMT'],
      }).expect(201)
    ).body.id as string;
    ownerA = await login(ownerAPhone);
    ownerB = await login(ownerBPhone);

    const catalogue = (await get('/compliance/catalogue', officer).expect(200)).body as {
      serviceCategories: { code: string; requiredEquipmentItemIds: string[] }[];
      documentTypes: { code: string; isRequired: boolean }[];
    };
    requiredEquipment =
      catalogue.serviceCategories.find((c) => c.code === 'BLS')?.requiredEquipmentItemIds ?? [];
    photographWasRequired =
      catalogue.documentTypes.find((t) => t.code === 'VEHICLE_PHOTOGRAPH')?.isRequired ?? false;
  });

  afterAll(async () => {
    if (app) {
      await http()
        .patch('/api/v1/compliance/document-types/VEHICLE_PHOTOGRAPH')
        .set(auth(superAdmin))
        .send({ isRequired: photographWasRequired });
    }
    await app?.close();
  });

  // ---------------------------------------------------------------------------------------------

  describe('access', () => {
    const readRoutes = [
      '/admin/summary',
      '/compliance/partners',
      '/compliance/vehicles',
      '/compliance/crew',
    ];

    it.each(readRoutes)(
      'GET %s: reviewers pass; finance, a fleet owner and anonymous do not',
      async (route) => {
        await get(route, officer).expect(200);
        await get(route, superAdmin).expect(200);
        await get(route, finance).expect(403);
        await get(route, ownerA).expect(403);
        await http().get(`/api/v1${route}`).expect(401);
      },
    );

    it('keeps policy versions for compliance configurers only', async () => {
      await get('/compliance/policy/versions', officer).expect(200);
      await get('/compliance/policy/versions', superAdmin).expect(200);
      await get('/compliance/policy/versions', finance).expect(403);
      await get('/compliance/policy/versions', ownerA).expect(403);
      await post('/compliance/policy/versions', ownerA, { reason: 'x' }).expect(403);
      await post('/compliance/policy/versions', finance, { reason: 'x' }).expect(403);
    });

    it('keeps review-start for reviewers only', async () => {
      await post(`/compliance/partners/${fleetA}/review-start`, finance).expect(403);
      await post(`/compliance/partners/${fleetA}/review-start`, ownerA).expect(403);
    });

    it('rejects a malformed identifier before touching data', async () => {
      await get('/compliance/partners/not-a-uuid', officer).expect(400);
      await get('/compliance/vehicles/not-a-uuid', officer).expect(400);
    });
  });

  describe('GP-2: partner onboarding', () => {
    it('shows a partner the owner submitted as SUBMITTED, with its documents waiting', async () => {
      await http()
        .put(`/api/v1${org(fleetA)}/partner-profile`)
        .set(auth(ownerA))
        .send({
          legalName: 'Alpha Ambulance Services Pvt Ltd',
          registeredAddress: 'Plot 1, Example Road, Hyderabad',
          operatingCity: 'Hyderabad',
        })
        .expect(200);
      docs.incorporation = await addDocument(ownerA, fleetA, {
        subjectType: 'PARTNER',
        subjectId: fleetA,
        documentType: 'PARTNER_INCORPORATION',
        documentNumber: 'INC-E2E-0001',
      });
      docs.ownerId = await addDocument(ownerA, fleetA, {
        subjectType: 'PARTNER',
        subjectId: fleetA,
        documentType: 'PARTNER_OWNER_ID',
        documentNumber: 'OWNERID-E2E-4321',
      });
      await submit(fleetA, ownerA, 'PARTNER', fleetA).expect(200);

      const res = await get(
        `/compliance/partners?status=PENDING&q=${encodeURIComponent(nameA)}`,
        officer,
      ).expect(200);
      contract.assertResponse('get', '/api/v1/compliance/partners', 200, res.body);
      expect(res.body).toMatchObject({ page: 1, pageSize: 25, total: 1 });
      expect(res.body.items[0]).toMatchObject({
        organizationId: fleetA,
        name: nameA,
        status: 'PENDING',
        stage: 'SUBMITTED',
        onboardingSource: 'FLEET_PORTAL',
        documentsPending: 2,
      });
    });

    it('pages and filters the list; a search for a wildcard matches nothing special', async () => {
      const page = await get('/compliance/partners?page=1&pageSize=1', officer).expect(200);
      expect(page.body.items).toHaveLength(1);
      expect(page.body.total).toBeGreaterThanOrEqual(2);
      const none = await get('/compliance/partners?q=%25', officer).expect(200);
      expect(none.body.total).toBe(0);
      await get('/compliance/partners?status=NOPE', officer).expect(400);
      await get('/compliance/partners?pageSize=1000', officer).expect(400);
    });

    it('offers the right decisions: approve is withheld while a document is unverified', async () => {
      const res = await get(`/compliance/partners/${fleetA}`, officer).expect(200);
      contract.assertResponse('get', '/api/v1/compliance/partners/{organizationId}', 200, res.body);
      expect(res.body.stage).toBe('SUBMITTED');
      expect(res.body.canStartReview).toBe(true);
      expect(res.body.review.allowedDecisions).toEqual(['RETURN', 'REJECT', 'SUSPEND']);
      expect(res.body.review.approvalBlockers).toEqual(
        expect.arrayContaining([
          'PARTNER_INCORPORATION: submitted document is not verified',
          'PARTNER_OWNER_ID: submitted document is not verified',
        ]),
      );
      const ownerIdDoc = res.body.documents.find(
        (d: { documentType: string }) => d.documentType === 'PARTNER_OWNER_ID',
      );
      expect(ownerIdDoc).toMatchObject({
        isSensitive: true,
        isMasked: true,
        documentNumber: '••••4321',
      });
    });

    it('marks "review started" without changing the status; a second call keeps the first', async () => {
      const first = await post(`/compliance/partners/${fleetA}/review-start`, officer).expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/compliance/partners/{organizationId}/review-start',
        200,
        first.body,
      );
      const second = await post(`/compliance/partners/${fleetA}/review-start`, officer).expect(200);
      expect(second.body.reviewStartedAt).toBe(first.body.reviewStartedAt);
      const detail = await get(`/compliance/partners/${fleetA}`, officer).expect(200);
      expect(detail.body.stage).toBe('UNDER_REVIEW');
      expect(detail.body.profile.reviewStartedAt).toBe(first.body.reviewStartedAt);
      expect(detail.body.canStartReview).toBe(false);
      const row = await db.query<{ compliance_status: string }[]>(
        'SELECT compliance_status FROM partner_profiles WHERE organization_id = $1',
        [fleetA],
      );
      expect(row[0].compliance_status).toBe('PENDING');
    });

    it('refuses approval until every submitted document is verified, then approves', async () => {
      const blocked = await review(fleetA, 'PARTNER', fleetA, 'APPROVE').expect(400);
      expect(blocked.body.details).toEqual(
        expect.arrayContaining(['PARTNER_INCORPORATION: submitted document is not verified']),
      );
      await decide(fleetA, docs.incorporation, 'VERIFY').expect(200);
      await decide(fleetA, docs.ownerId, 'VERIFY').expect(200);
      const detail = await get(`/compliance/partners/${fleetA}`, officer).expect(200);
      expect(detail.body.review.allowedDecisions).toContain('APPROVE');
      expect(detail.body.review.approvalBlockers).toEqual([]);

      const approved = await review(fleetA, 'PARTNER', fleetA, 'APPROVE').expect(200);
      expect(approved.body.complianceStatus).toBe('APPROVED');
      const after = await get(`/compliance/partners/${fleetA}`, officer).expect(200);
      expect(after.body.stage).toBe('APPROVED');
      expect(after.body.profile.reviewStartedAt).toBeNull();
      const actions = (after.body.history as { action: string }[]).map((h) => h.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'compliance.approve',
          'compliance.review_started',
          'compliance.submitted',
        ]),
      );
    });

    it('records the reviewer role and policy version in the audit row of a decision', async () => {
      const [row] = await db.query<{ metadata: Record<string, unknown> }[]>(
        `SELECT metadata FROM audit_logs
          WHERE action = 'compliance.approve' AND entity_id = $1`,
        [fleetA],
      );
      expect(row.metadata.actorRoles).toEqual(['COMPLIANCE_QUALITY']);
      expect(row.metadata).toHaveProperty('policyVersion');
    });

    it('rejects a partner for good: reason required, terminal, nothing offered afterwards', async () => {
      await http()
        .put(`/api/v1${org(fleetB)}/partner-profile`)
        .set(auth(ownerB))
        .send({
          legalName: 'Bravo Ambulance LLP',
          registeredAddress: 'Unit 2, Sample Street, Pune',
          operatingCity: 'Pune',
        })
        .expect(200);
      await submit(fleetB, ownerB, 'PARTNER', fleetB).expect(200);
      await review(fleetB, 'PARTNER', fleetB, 'REJECT').expect(400);
      const rejected = await review(
        fleetB,
        'PARTNER',
        fleetB,
        'REJECT',
        'Registration not found',
      ).expect(200);
      expect(rejected.body.complianceStatus).toBe('REJECTED');

      const detail = await get(`/compliance/partners/${fleetB}`, officer).expect(200);
      expect(detail.body.stage).toBe('REJECTED');
      expect(detail.body.review.allowedDecisions).toEqual([]);
      await review(fleetB, 'PARTNER', fleetB, 'APPROVE').expect(409);
      await review(fleetB, 'PARTNER', fleetB, 'REINSTATE', 'again').expect(409);
      await submit(fleetB, ownerB, 'PARTNER', fleetB).expect(409);
    });

    it('returns a partner for corrections, shown as CORRECTIONS with its reason', async () => {
      const profile = {
        legalName: 'Charlie Ambulance',
        registeredAddress: 'Road 3, Chennai',
        operatingCity: 'Chennai',
      };
      const orgC = (
        await post('/organizations', superAdmin, {
          name: `E2E Console Charlie ${randomInt(1e5, 9e5)}`,
          type: 'FLEET_PARTNER',
          reason: 'E2E: set-up of a test organisation',
        }).expect(201)
      ).body.id as string;
      const phone = newPhone();
      await post(`${org(orgC)}/memberships`, superAdmin, { phone, roles: ['FLEET_OWNER'] }).expect(
        201,
      );
      const ownerC = await login(phone);
      await http()
        .put(`/api/v1${org(orgC)}/partner-profile`)
        .set(auth(ownerC))
        .send(profile)
        .expect(200);
      await submit(orgC, ownerC, 'PARTNER', orgC).expect(200);
      await review(orgC, 'PARTNER', orgC, 'RETURN', 'Upload a clearer GST certificate').expect(200);
      const detail = await get(`/compliance/partners/${orgC}`, officer).expect(200);
      expect(detail.body.stage).toBe('CORRECTIONS');
      expect(detail.body.profile.statusReason).toBe('Upload a clearer GST certificate');
      await post(`/compliance/partners/${orgC}/review-start`, officer).expect(409); // not PENDING
    });

    it('refuses to review an organisation the reviewer belongs to (403), at every entry point', async () => {
      await post(`/compliance/partners/${fleetB}/review-start`, insider).expect(403);
      await review(fleetB, 'PARTNER', fleetB, 'REINSTATE', 'x', insider).expect(403);
      const detail = await get(`/compliance/partners/${fleetB}`, insider).expect(200);
      expect(detail.body.review.conflictOfInterest).toBe(true);
      expect(detail.body.review.allowedDecisions).toEqual([]);
      expect(detail.body.canStartReview).toBe(false);
    });
  });

  describe('GP-3: vehicle eligibility (contract C-1)', () => {
    it('starts as PENDING_REVIEW with reason codes, and never mentions availability', async () => {
      vehicleId = (
        await post(`${org(fleetA)}/vehicles`, ownerA, {
          registrationNumber: registration,
          serviceCategory: 'BLS',
          make: 'Example',
          model: 'Ambulance',
          manufactureYear: 2025,
        }).expect(201)
      ).body.id as string;

      const res = await get(`/compliance/vehicles/${vehicleId}/eligibility`, officer).expect(200);
      contract.assertResponse(
        'get',
        '/api/v1/compliance/vehicles/{vehicleId}/eligibility',
        200,
        res.body,
      );
      expect(res.body.status).toBe('PENDING_REVIEW');
      const codes = (res.body.reasons as { code: string }[]).map((r) => r.code);
      expect(codes).toEqual(expect.arrayContaining(['VEHICLE_NOT_APPROVED', 'DOCUMENT_MISSING']));
      const text = JSON.stringify(res.body).toLowerCase();
      expect(text).not.toMatch(/availab|online|offline|on[-_ ]?duty/);
      expect(vehicleEvents()).toHaveLength(0);
    });

    it('serves the same body to the partner for its own vehicle only (Fleet Portal scope)', async () => {
      const own = await get(`${org(fleetA)}/vehicles/${vehicleId}/eligibility`, ownerA).expect(200);
      contract.assertResponse(
        'get',
        '/api/v1/organizations/{organizationId}/vehicles/{vehicleId}/eligibility',
        200,
        own.body,
      );
      expect(own.body.status).toBe('PENDING_REVIEW');
      expect(own.body.vehicleId).toBe(vehicleId);
      await get(`${org(fleetA)}/vehicles/${vehicleId}/eligibility`, ownerB).expect(403);
      // Another partner's URL with this vehicle's id finds nothing.
      await get(`${org(fleetB)}/vehicles/${vehicleId}/eligibility`, ownerB).expect(404);
      await get(`${org(fleetA)}/vehicles/${vehicleId}/eligibility`, finance).expect(403);
    });

    it('lists and filters vehicles by computed eligibility, with document progress', async () => {
      const res = await get(
        `/compliance/vehicles?eligibility=PENDING_REVIEW&q=${registration.slice(0, 4)}%20${registration.slice(4)}`,
        officer,
      ).expect(200);
      contract.assertResponse('get', '/api/v1/compliance/vehicles', 200, res.body);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        vehicleId,
        organizationName: nameA,
        registrationNumber: registration,
        eligibility: 'PENDING_REVIEW',
        documentsRequired: 4,
        documentsVerified: 0,
      });
      const other = await get(
        `/compliance/vehicles?eligibility=ELIGIBLE&q=${registration}`,
        officer,
      ).expect(200);
      expect(other.body.total).toBe(0);
      await get('/compliance/vehicles?eligibility=AVAILABLE', officer).expect(400);
    });

    it('becomes ELIGIBLE after documents are verified and the vehicle approved: one event, one audit row', async () => {
      for (const type of ['VEHICLE_RC', 'VEHICLE_PERMIT', 'VEHICLE_FITNESS', 'VEHICLE_INSURANCE']) {
        docs[type] = await addDocument(ownerA, fleetA, {
          subjectType: 'VEHICLE',
          subjectId: vehicleId,
          documentType: type,
          documentNumber: `${type.replace(/_/g, '-')}-CC-1`,
          expiryDate: addDays(today(), 365),
        });
      }
      await http()
        .put(`/api/v1${org(fleetA)}/vehicles/${vehicleId}/equipment`)
        .set(auth(ownerA))
        .send({
          items: requiredEquipment.map((equipmentItemId) => ({ equipmentItemId, isPresent: true })),
        })
        .expect(200);
      await submit(fleetA, ownerA, 'VEHICLE', vehicleId).expect(200);
      for (const type of ['VEHICLE_RC', 'VEHICLE_PERMIT', 'VEHICLE_FITNESS', 'VEHICLE_INSURANCE']) {
        await decide(fleetA, docs[type], 'VERIFY').expect(200);
      }
      expect((await eligibility()).status).toBe('PENDING_REVIEW'); // vehicle still PENDING
      expect(vehicleEvents()).toHaveLength(0);

      // A refused change publishes nothing and writes no audit row (rolled back).
      await review(fleetA, 'VEHICLE', vehicleId, 'REINSTATE', 'not suspended').expect(409);
      expect(vehicleEvents()).toHaveLength(0);

      const detail = await get(`/compliance/vehicles/${vehicleId}`, officer).expect(200);
      contract.assertResponse('get', '/api/v1/compliance/vehicles/{vehicleId}', 200, detail.body);
      expect(detail.body.review.allowedDecisions).toContain('APPROVE');
      expect(detail.body.equipment.every((e: { isPresent: boolean }) => e.isPresent)).toBe(true);

      await review(fleetA, 'VEHICLE', vehicleId, 'APPROVE').expect(200);
      const now = await eligibility();
      expect(now.status).toBe('ELIGIBLE');
      expect(now.reasons).toEqual([]);

      expect(vehicleEvents()).toHaveLength(1);
      expect(vehicleEvents()[0]).toMatchObject({
        type: 'vehicle.eligibility_changed',
        organizationId: fleetA,
        from: 'PENDING_REVIEW',
        to: 'ELIGIBLE',
        reasons: [],
      });
      expect(await eligibilityAudits()).toBe(1);
    });

    it('blocks a suspended vehicle, and the reason is the vehicle itself', async () => {
      await review(fleetA, 'VEHICLE', vehicleId, 'SUSPEND').expect(400); // reason required
      await review(
        fleetA,
        'VEHICLE',
        vehicleId,
        'SUSPEND',
        'Accident, vehicle off the road',
      ).expect(200);
      const blocked = await eligibility();
      expect(blocked.status).toBe('BLOCKED');
      expect(blocked.reasons.map((r) => r.code)).toContain('VEHICLE_BLOCKED');
      const last = vehicleEvents().at(-1);
      expect(last).toMatchObject({ from: 'ELIGIBLE', to: 'BLOCKED' });
      expect(last?.reasons.map((r) => r.code)).toContain('VEHICLE_BLOCKED');

      const detail = await get(`/compliance/vehicles/${vehicleId}`, officer).expect(200);
      expect(detail.body.review.allowedDecisions).toEqual(['REINSTATE']);

      await review(fleetA, 'VEHICLE', vehicleId, 'REINSTATE', 'Repaired and inspected').expect(200);
      expect((await eligibility()).status).toBe('PENDING_REVIEW');
      await review(fleetA, 'VEHICLE', vehicleId, 'APPROVE').expect(200);
      expect((await eligibility()).status).toBe('ELIGIBLE');
      expect(vehicleEvents().map((e) => `${e.from}>${e.to}`)).toEqual([
        'PENDING_REVIEW>ELIGIBLE',
        'ELIGIBLE>BLOCKED',
        'BLOCKED>PENDING_REVIEW',
        'PENDING_REVIEW>ELIGIBLE',
      ]);
      expect(await eligibilityAudits()).toBe(4);
    });

    it('makes every vehicle of a suspended partner INELIGIBLE (partner-wide change)', async () => {
      await review(fleetA, 'PARTNER', fleetA, 'SUSPEND', 'Licence under investigation').expect(200);
      const res = await eligibility();
      expect(res.status).toBe('INELIGIBLE');
      expect(res.reasons.map((r) => r.code)).toContain('PARTNER_NOT_APPROVED');
      expect(vehicleEvents().at(-1)).toMatchObject({ from: 'ELIGIBLE', to: 'INELIGIBLE' });

      await review(fleetA, 'PARTNER', fleetA, 'REINSTATE', 'Cleared').expect(200);
      await review(fleetA, 'PARTNER', fleetA, 'APPROVE').expect(200);
      expect((await eligibility()).status).toBe('ELIGIBLE');
    });

    it('keeps a verified document final: it cannot be rejected afterwards', async () => {
      await decide(fleetA, docs.VEHICLE_RC, 'REJECT', 'Wrong document').expect(409);
      expect((await eligibility()).status).toBe('ELIGIBLE');
    });

    it('lists the partner’s vehicle with its eligibility on the partner detail', async () => {
      const detail = await get(`/compliance/partners/${fleetA}`, officer).expect(200);
      expect(detail.body.vehicles).toEqual([
        expect.objectContaining({
          vehicleId,
          eligibility: 'ELIGIBLE',
          complianceStatus: 'APPROVED',
        }),
      ]);
    });

    it('answers 404 for an unknown vehicle on every vehicle route', async () => {
      const unknown = '00000000-0000-4000-8000-000000000000';
      await get(`/compliance/vehicles/${unknown}`, officer).expect(404);
      await get(`/compliance/vehicles/${unknown}/eligibility`, officer).expect(404);
    });
  });

  describe('GP-4: crew credentials are masked until revealed', () => {
    let govId: string;
    let licence: string;

    it('shows sensitive credentials masked, to the reviewer and to the partner alike', async () => {
      govId = await addDocument(ownerA, fleetA, {
        subjectType: 'CREW',
        subjectId: crewId,
        documentType: 'GOVERNMENT_ID',
        documentNumber: 'GOV-E2E-9876',
      });
      licence = await addDocument(ownerA, fleetA, {
        subjectType: 'CREW',
        subjectId: crewId,
        documentType: 'DRIVING_LICENCE',
        documentNumber: 'DL-E2E-5555',
        expiryDate: addDays(today(), 400),
      });

      const detail = await get(`/compliance/crew/${crewId}`, officer).expect(200);
      contract.assertResponse('get', '/api/v1/compliance/crew/{membershipId}', 200, detail.body);
      const byType = (body: { credentials: { documentType: string }[] }, type: string) =>
        body.credentials.find((c) => c.documentType === type);
      expect(byType(detail.body, 'GOVERNMENT_ID')).toMatchObject({
        documentNumber: '••••9876',
        isSensitive: true,
        isMasked: true,
      });
      expect(byType(detail.body, 'DRIVING_LICENCE')).toMatchObject({
        documentNumber: 'DL-E2E-5555',
        isSensitive: false,
        isMasked: false,
      });
      expect(JSON.stringify(detail.body)).not.toContain('GOV-E2E-9876');
      expect(detail.body.member.phone).toMatch(/\*/);

      const ownerList = await get(
        `${org(fleetA)}/compliance-documents?subjectType=CREW&subjectId=${crewId}`,
        ownerA,
      ).expect(200);
      expect(JSON.stringify(ownerList.body)).not.toContain('GOV-E2E-9876');
    });

    it('locks the file of a sensitive document (423) for everyone until a reveal', async () => {
      const list = await get(`/compliance/crew/${crewId}`, officer).expect(200);
      const credential = list.body.credentials.find(
        (c: { documentType: string }) => c.documentType === 'GOVERNMENT_ID',
      );
      const path = `${org(fleetA)}/compliance-documents/${govId}/files/${credential.files[0].id}`;
      await get(path, officer).expect(423);
      await get(path, ownerA).expect(423);
      const plain = await get(
        `${org(fleetA)}/compliance-documents/${licence}/files/${
          (await get(`/compliance/crew/${crewId}`, officer)).body.credentials.find(
            (c: { documentType: string }) => c.documentType === 'DRIVING_LICENCE',
          ).files[0].id
        }`,
        officer,
      );
      expect(plain.status).toBe(200);
    });

    it('needs a reason and the reveal permission; non-sensitive types have nothing to reveal', async () => {
      const reveal = (id: string, who: Tokens, body: object) =>
        post(`${org(fleetA)}/compliance-documents/${id}/reveal`, who, body);
      await reveal(govId, officer, {}).expect(400);
      await reveal(govId, officer, { reason: '   ' }).expect(400);
      await reveal(govId, finance, { reason: 'Checking' }).expect(403);
      await reveal(govId, ownerA, { reason: 'Checking my own' }).expect(403);
      await http()
        .post(`/api/v1${org(fleetA)}/compliance-documents/${govId}/reveal`)
        .send({ reason: 'x' })
        .expect(401);
      await reveal(licence, officer, { reason: 'Not sensitive' }).expect(409);
    });

    it('reveals for a limited window, audited with the reason, for the revealer only', async () => {
      const res = await post(`${org(fleetA)}/compliance-documents/${govId}/reveal`, officer, {
        reason: 'Matching the ID to the licence',
      }).expect(200);
      contract.assertResponse(
        'post',
        '/api/v1/organizations/{organizationId}/compliance-documents/{documentId}/reveal',
        200,
        res.body,
      );
      expect(res.body.documentNumber).toBe('GOV-E2E-9876');
      const minutes = (new Date(res.body.expiresAt).getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(Number(process.env.DOCUMENT_REVEAL_MINUTES ?? 10) - 1);
      expect(minutes).toBeLessThanOrEqual(Number(process.env.DOCUMENT_REVEAL_MINUTES ?? 10));

      const revealed = await get(`/compliance/crew/${crewId}`, officer).expect(200);
      expect(
        revealed.body.credentials.find(
          (c: { documentType: string }) => c.documentType === 'GOVERNMENT_ID',
        ),
      ).toMatchObject({ documentNumber: 'GOV-E2E-9876', isMasked: false });
      // The partner and another reviewer still see it masked.
      const other = await get(`/compliance/crew/${crewId}`, superAdmin).expect(200);
      expect(JSON.stringify(other.body)).not.toContain('GOV-E2E-9876');
      const ownerView = await get(
        `${org(fleetA)}/compliance-documents?subjectType=CREW&subjectId=${crewId}`,
        ownerA,
      ).expect(200);
      expect(JSON.stringify(ownerView.body)).not.toContain('GOV-E2E-9876');

      const credential = revealed.body.credentials.find(
        (c: { documentType: string }) => c.documentType === 'GOVERNMENT_ID',
      );
      const path = `${org(fleetA)}/compliance-documents/${govId}/files/${credential.files[0].id}`;
      await get(path, officer).expect(200);
      await get(path, superAdmin).expect(423);

      const [audit] = await db.query<
        { reason: string; platform_override: boolean; metadata: Record<string, unknown> }[]
      >(
        `SELECT reason, platform_override, metadata FROM audit_logs
          WHERE action = 'compliance_document.revealed' AND entity_id = $1`,
        [govId],
      );
      expect(audit.reason).toBe('Matching the ID to the licence');
      expect(audit.platform_override).toBe(true);
      expect(audit.metadata.actorRoles).toEqual(['COMPLIANCE_QUALITY']);
      expect(JSON.stringify(audit.metadata)).not.toContain('GOV-E2E-9876');
    });

    it('masks again and locks the file once the reveal has expired', async () => {
      await db.query(
        `UPDATE document_reveals SET expires_at = now() - interval '1 minute' WHERE document_id = $1`,
        [govId],
      );
      const detail = await get(`/compliance/crew/${crewId}`, officer).expect(200);
      const credential = detail.body.credentials.find(
        (c: { documentType: string }) => c.documentType === 'GOVERNMENT_ID',
      );
      expect(credential).toMatchObject({ documentNumber: '••••9876', isMasked: true });
      await get(
        `${org(fleetA)}/compliance-documents/${govId}/files/${credential.files[0].id}`,
        officer,
      ).expect(423);
    });

    it('does not let the reviewer reveal for an organisation they belong to', async () => {
      const ownDoc = await addDocument(
        ownerB,
        fleetB,
        {
          subjectType: 'PARTNER',
          subjectId: fleetB,
          documentType: 'PARTNER_OWNER_ID',
          documentNumber: 'OWNERID-B-1111',
        },
        false,
      );
      await post(`${org(fleetB)}/compliance-documents/${ownDoc}/reveal`, insider, {
        reason: 'Curious',
      }).expect(403);
    });

    it('lists crew by credential progress and approves once credentials are verified', async () => {
      const before = await get(`/compliance/crew?q=${encodeURIComponent(nameA)}`, officer).expect(
        200,
      );
      contract.assertResponse('get', '/api/v1/compliance/crew', 200, before.body);
      expect(before.body.items[0]).toMatchObject({
        membershipId: crewId,
        organizationName: nameA,
        complianceStatus: 'DRAFT',
        credentialsPending: 2,
      });
      await submit(fleetA, ownerA, 'CREW', crewId).expect(200);
      const blocked = await review(fleetA, 'CREW', crewId, 'APPROVE').expect(400);
      expect(blocked.body.details).toEqual(
        expect.arrayContaining(['DRIVING_LICENCE: no verified, unexpired document']),
      );
      await decide(fleetA, licence, 'VERIFY').expect(200);
      await decide(fleetA, govId, 'VERIFY').expect(200);
      await review(fleetA, 'CREW', crewId, 'APPROVE').expect(200);
      const after = await get(
        `/compliance/crew?status=APPROVED&q=${encodeURIComponent(nameA)}`,
        officer,
      ).expect(200);
      expect(after.body.items[0]).toMatchObject({
        complianceStatus: 'APPROVED',
        credentialsVerified: 2,
      });
      await get('/compliance/crew?status=NOPE', officer).expect(400);
    });

    it('answers 404 for a member who is not crew', async () => {
      const [owner] = await db.query<{ id: string }[]>(
        `SELECT m.id FROM organization_memberships m
          JOIN membership_roles mr ON mr.membership_id = m.id
          JOIN roles r ON r.id = mr.role_id AND r.code = 'FLEET_OWNER'
         WHERE m.organization_id = $1`,
        [fleetA],
      );
      await get(`/compliance/crew/${owner.id}`, officer).expect(404);
    });
  });

  describe('dashboard summary', () => {
    it('counts the queues the caller may see', async () => {
      const res = await get('/admin/summary', officer).expect(200);
      contract.assertResponse('get', '/api/v1/admin/summary', 200, res.body);
      expect(Object.keys(res.body).sort()).toEqual([
        'crewPending',
        'documentsPending',
        'expiringWithin30',
        'ineligibleOrBlocked',
        'orgsToReview',
      ]);
      for (const value of Object.values(res.body)) expect(typeof value).toBe('number');
    });

    it('shows counts that match the lists they link to', async () => {
      const summary = (await get('/admin/summary', officer).expect(200)).body as Record<
        string,
        number
      >;
      const total = async (route: string): Promise<number> =>
        ((await get(route, officer).expect(200)).body as { total: number }).total;
      expect(summary.orgsToReview).toBe(await total('/compliance/partners?status=PENDING'));
      expect(summary.crewPending).toBe(await total('/compliance/crew?status=PENDING'));
      expect(summary.ineligibleOrBlocked).toBe(
        (await total('/compliance/vehicles?eligibility=INELIGIBLE')) +
          (await total('/compliance/vehicles?eligibility=BLOCKED')),
      );
    });

    it('leaves out a count whose permission the caller lacks', async () => {
      const service = app.get(ComplianceConsoleService);
      const onlyFleetRead = await service.summary(new Set(['platform.fleet.read']));
      expect(Object.keys(onlyFleetRead).sort()).toEqual([
        'expiringWithin30',
        'ineligibleOrBlocked',
      ]);
      const onlyReview = await service.summary(new Set(['platform.compliance.review']));
      expect(Object.keys(onlyReview).sort()).toEqual([
        'crewPending',
        'documentsPending',
        'orgsToReview',
      ]);
      expect(await service.summary(new Set())).toEqual({});
    });
  });

  describe('audit', () => {
    it('keeps a one-field catalogue change complete in the audit record and the chain intact', async () => {
      // Only isRequired is sent: the unset field must neither overwrite the stored value nor break the hash chain.
      await http()
        .patch('/api/v1/compliance/document-types/VEHICLE_PHOTOGRAPH')
        .set(auth(officer))
        .send({ isRequired: photographWasRequired })
        .expect(200);
      const [row] = await db.query<{ metadata: Record<string, unknown> }[]>(
        `SELECT metadata FROM audit_logs
          WHERE action = 'catalogue.document_type.updated' AND entity_id = 'VEHICLE_PHOTOGRAPH'
          ORDER BY sequence DESC LIMIT 1`,
      );
      expect(row.metadata).toHaveProperty('requiresExpiry');
      const integrity = await get('/audit-logs/integrity', superAdmin).expect(200);
      expect(integrity.body.valid).toBe(true);
    });
  });

  describe('policy versions (A-07)', () => {
    it('requires a reason to publish and refuses a publish with nothing changed', async () => {
      await post('/compliance/policy/versions', officer, {}).expect(400);
      await post('/compliance/policy/versions', officer, { reason: '  ' }).expect(400);
      const before = (await get('/compliance/policy/versions', officer).expect(200)).body as {
        current: { version: number } | null;
        dirty: boolean;
      };
      if (before.dirty) {
        const first = await post('/compliance/policy/versions', officer, {
          reason: 'Baseline requirements',
        }).expect(201);
        contract.assertResponse('post', '/api/v1/compliance/policy/versions', 201, first.body);
        expect(first.body.version).toBe((before.current?.version ?? 0) + 1);
      }
      await post('/compliance/policy/versions', officer, { reason: 'Nothing changed' }).expect(409);
    });

    it('turns dirty on a requirement change and publishes it as the next version, audited', async () => {
      const start = (await get('/compliance/policy/versions', officer).expect(200)).body as {
        current: { version: number };
        dirty: boolean;
      };
      expect(start.dirty).toBe(false);

      await http()
        .patch('/api/v1/compliance/document-types/VEHICLE_PHOTOGRAPH')
        .set(auth(officer))
        .send({ isRequired: !photographWasRequired })
        .expect(200);
      const changed = await get('/compliance/policy/versions', officer).expect(200);
      contract.assertResponse('get', '/api/v1/compliance/policy/versions', 200, changed.body);
      expect(changed.body.dirty).toBe(true);
      expect(changed.body.current.version).toBe(start.current.version);

      const published = await post('/compliance/policy/versions', officer, {
        reason: 'Photograph requirement changed for the test',
      }).expect(201);
      expect(published.body.version).toBe(start.current.version + 1);
      const after = (await get('/compliance/policy/versions', officer).expect(200)).body;
      expect(after.dirty).toBe(false);
      expect(after.current).toMatchObject({
        version: start.current.version + 1,
        reason: 'Photograph requirement changed for the test',
      });
      expect(after.versions[0].version).toBe(start.current.version + 1);

      const [audit] = await db.query<{ reason: string; metadata: Record<string, unknown> }[]>(
        `SELECT reason, metadata FROM audit_logs
          WHERE action = 'compliance.policy_published' AND entity_id = $1`,
        [String(published.body.version)],
      );
      expect(audit.reason).toBe('Photograph requirement changed for the test');
      expect(audit.metadata).toMatchObject({
        version: published.body.version,
        previousVersion: start.current.version,
      });
    });

    it('records the policy version in force on later decisions', async () => {
      const latest = (await get('/compliance/policy/versions', officer).expect(200)).body.current
        .version as number;
      const [row] = await db.query<{ metadata: Record<string, number | null> }[]>(
        `SELECT metadata FROM audit_logs
          WHERE action = 'compliance.approve' AND entity_id = $1
          ORDER BY sequence DESC LIMIT 1`,
        [vehicleId],
      );
      expect(row.metadata.policyVersion === null || row.metadata.policyVersion <= latest).toBe(
        true,
      );
    });
  });

  // P2-10: every Phase 2 route against every kind of caller. Placed last so every id it needs exists.
  describe('authorization matrix (every Phase 2 route)', () => {
    const consoleReads = (): string[] => [
      '/admin/summary',
      '/compliance/review-queue',
      '/compliance/partners',
      `/compliance/partners/${fleetA}`,
      '/compliance/vehicles',
      `/compliance/vehicles/${vehicleId}`,
      `/compliance/vehicles/${vehicleId}/eligibility`,
      '/compliance/crew',
      `/compliance/crew/${crewId}`,
      '/compliance/policy/versions',
    ];

    it('lets reviewers read every console route and keeps everyone else out', async () => {
      for (const route of consoleReads()) {
        await get(route, officer).expect(200);
        await get(route, superAdmin).expect(200);
        await get(route, finance).expect(403);
        await get(route, ownerA).expect(403);
        await http().get(`/api/v1${route}`).expect(401);
      }
    });

    it('keeps decisions, verification, reveal, review-start and policy writes away from non-reviewers', async () => {
      const credential = (await get(`/compliance/crew/${crewId}`, officer).expect(200)).body
        .credentials[0] as { id: string };
      const writes: [string, object][] = [
        [
          `${org(fleetA)}/compliance/reviews`,
          { subjectType: 'PARTNER', subjectId: fleetA, decision: 'SUSPEND', reason: 'x' },
        ],
        [
          `${org(fleetA)}/compliance-documents/${credential.id}/verification`,
          { decision: 'VERIFY' },
        ],
        [`${org(fleetA)}/compliance-documents/${credential.id}/reveal`, { reason: 'x' }],
        [`/compliance/partners/${fleetA}/review-start`, {}],
        ['/compliance/policy/versions', { reason: 'x' }],
      ];
      for (const [path, body] of writes) {
        await post(path, finance, body).expect(403);
        await post(path, ownerA, body).expect(403);
        await post(path, ownerB, body).expect(403);
        await http().post(`/api/v1${path}`).send(body).expect(401);
      }
    });

    it('keeps one organisation away from the documents and eligibility of another', async () => {
      await get(`${org(fleetA)}/compliance-documents`, ownerB).expect(403);
      await get(`${org(fleetA)}/vehicles/${vehicleId}/eligibility`, ownerB).expect(403);
      await get(`${org(fleetA)}/vehicles/${vehicleId}/eligibility`, finance).expect(403);
      await http()
        .get(`/api/v1${org(fleetA)}/vehicles/${vehicleId}/eligibility`)
        .expect(401);
    });

    it('keeps catalogue writes for compliance configurers', async () => {
      await http()
        .patch('/api/v1/compliance/document-types/VEHICLE_PHOTOGRAPH')
        .set(auth(finance))
        .send({ isRequired: true })
        .expect(403);
      await http()
        .patch('/api/v1/compliance/document-types/VEHICLE_PHOTOGRAPH')
        .set(auth(ownerA))
        .send({ isRequired: true })
        .expect(403);
      await post('/compliance/equipment-items', finance, { name: 'x' }).expect(403);
    });
  });
});
