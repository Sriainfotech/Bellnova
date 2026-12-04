import type { INestApplication } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { DomainEvents, type DomainEvent } from '../src/common/events/domain-events';
import { JobRunner } from '../src/common/jobs/job-runner';
import { addDays, todayIn } from '../src/modules/fleet/compliance-rules';
import { ComplianceService } from '../src/modules/fleet/compliance.service';
import { EXPIRY_SWEEP_JOB } from '../src/modules/fleet/expiry.service';
import { MembershipsService } from '../src/modules/organizations/memberships.service';
import { Organization } from '../src/modules/organizations/organization.entity';
import { createTestApp } from './create-test-app';
import { createContractValidator } from './support/openapi-contract';

const DEV_CODE = process.env.DEV_OTP_CODE as string;
const newPhone = (): string => `+9198${randomInt(10_000_000, 99_999_999)}`;
const today = () => todayIn(process.env.COMPLIANCE_TIMEZONE ?? 'Asia/Kolkata');

/** Minimal valid PDF bytes (magic number is what matters for detection). */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const HTML = Buffer.from('<html><script>alert(1)</script></html>');

interface Tokens {
  accessToken: string;
}

describe('Fleet partners, vehicles, crew and compliance (e2e)', () => {
  let app: INestApplication<App>;
  let http: () => ReturnType<typeof request>;
  let dataSource: DataSource;

  const login = async (phone: string): Promise<Tokens> => {
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    return (
      await http().post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE }).expect(200)
    ).body as Tokens;
  };
  const auth = (t: Tokens) => ({ Authorization: `Bearer ${t.accessToken}` });

  let superAdmin: Tokens;
  let officer: Tokens; // Compliance/Quality
  let ownerA: Tokens;
  let ownerB: Tokens;
  let driverA: Tokens;
  let hospitalAdmin: Tokens;
  let fleetA: string;
  let fleetB: string;
  let hospital: string;
  let driverMembershipId: string;
  let ownerAMembershipId: string;
  let vehicleId: string;
  let vehicleBId: string;
  const docIds: Record<string, string> = {};
  let equipmentItemId: string;
  let previousBlsEquipment: string[] = [];
  const registration = `TS09E2${randomInt(1000, 9999)}`;

  const base = (org: string) => `/api/v1/organizations/${org}`;

  const addDocument = async (
    token: Tokens,
    org: string,
    body: Record<string, unknown>,
    expected = 201,
  ) =>
    http()
      .post(`${base(org)}/compliance-documents`)
      .set(auth(token))
      .send(body)
      .expect(expected);

  const upload = (token: Tokens, org: string, documentId: string, buffer: Buffer, name: string) =>
    http()
      .post(`${base(org)}/compliance-documents/${documentId}/files`)
      .set(auth(token))
      .attach('file', buffer, name);

  const decideDoc = (documentId: string, decision: 'VERIFY' | 'REJECT', reason?: string) =>
    http()
      .post(`${base(fleetA)}/compliance-documents/${documentId}/verification`)
      .set(auth(officer))
      .send({ decision, reason });

  const review = (subjectType: string, subjectId: string, decision: string, reason?: string) =>
    http()
      .post(`${base(fleetA)}/compliance/reviews`)
      .set(auth(officer))
      .send({ subjectType, subjectId, decision, reason });

  const submit = (subjectType: string, subjectId: string) =>
    http()
      .post(`${base(fleetA)}/compliance/submit`)
      .set(auth(ownerA))
      .send({ subjectType, subjectId });

  beforeAll(async () => {
    app = await createTestApp();
    http = () => request(app.getHttpServer());
    dataSource = app.get(DataSource);
    const memberships = app.get(MembershipsService);
    const platform = await dataSource
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });

    const superAdminPhone = newPhone();
    const officerPhone = newPhone();
    await memberships.addMember(platform.id, superAdminPhone, ['SUPER_ADMIN'], null);
    await memberships.addMember(platform.id, officerPhone, ['COMPLIANCE_QUALITY'], null);
    superAdmin = await login(superAdminPhone);
    officer = await login(officerPhone);

    const createOrg = async (name: string, type: string) =>
      (
        await http()
          .post('/api/v1/organizations')
          .set(auth(superAdmin))
          .send({ name, type, reason: 'E2E: set-up of a test organisation' })
          .expect(201)
      ).body.id as string;
    fleetA = await createOrg('E2E Fleet Alpha', 'FLEET_PARTNER');
    fleetB = await createOrg('E2E Fleet Bravo', 'FLEET_PARTNER');
    hospital = await createOrg('E2E Hospital', 'HOSPITAL');

    const addMember = async (org: string, phone: string, roles: string[]) =>
      (
        await http()
          .post(`${base(org)}/memberships`)
          .set(auth(superAdmin))
          .send({ phone, roles })
          .expect(201)
      ).body.id as string;
    const ownerAPhone = newPhone();
    const ownerBPhone = newPhone();
    const driverPhone = newPhone();
    const hospitalAdminPhone = newPhone();
    ownerAMembershipId = await addMember(fleetA, ownerAPhone, ['FLEET_OWNER']);
    await addMember(fleetB, ownerBPhone, ['FLEET_OWNER']);
    driverMembershipId = await addMember(fleetA, driverPhone, ['DRIVER_EMT']);
    await addMember(hospital, hospitalAdminPhone, ['HOSPITAL_ADMIN']);
    ownerA = await login(ownerAPhone);
    ownerB = await login(ownerBPhone);
    driverA = await login(driverPhone);
    hospitalAdmin = await login(hospitalAdminPhone);
  });

  afterAll(async () => {
    // Restore the shared BLS checklist so other runs start from the same state.
    if (app && equipmentItemId) {
      await http()
        .put('/api/v1/compliance/service-categories/BLS/required-equipment')
        .set(auth(superAdmin))
        .send({ equipmentItemIds: previousBlsEquipment });
      await http()
        .patch(`/api/v1/compliance/equipment-items/${equipmentItemId}`)
        .set(auth(superAdmin))
        .send({ isActive: false });
    }
    await app?.close();
  });

  describe('catalogue', () => {
    it('lists the DRD required documents and the pilot service categories', async () => {
      const res = await http().get('/api/v1/compliance/catalogue').set(auth(ownerA)).expect(200);
      const required = (res.body.documentTypes as { code: string; isRequired: boolean }[])
        .filter((t) => t.isRequired)
        .map((t) => t.code)
        .sort();
      expect(required).toEqual([
        'DRIVING_LICENCE',
        'VEHICLE_FITNESS',
        'VEHICLE_INSURANCE',
        'VEHICLE_PERMIT',
        'VEHICLE_RC',
      ]);
      expect((res.body.serviceCategories as { code: string }[]).map((c) => c.code)).toEqual([
        'PATIENT_TRANSPORT',
        'BLS',
        'ALS',
      ]);
      previousBlsEquipment = (
        res.body.serviceCategories as { code: string; requiredEquipmentItemIds: string[] }[]
      ).find((c) => c.code === 'BLS')!.requiredEquipmentItemIds;
    });

    it('allows only compliance configurers to change requirements', async () => {
      await http()
        .patch('/api/v1/compliance/document-types/VEHICLE_PHOTOGRAPH')
        .set(auth(ownerA))
        .send({ isRequired: true })
        .expect(403);
      await http()
        .post('/api/v1/compliance/equipment-items')
        .set(auth(ownerA))
        .send({ name: 'Unauthorised item' })
        .expect(403);
    });

    it('lets a compliance officer define an equipment item required for BLS', async () => {
      equipmentItemId = (
        await http()
          .post('/api/v1/compliance/equipment-items')
          .set(auth(officer))
          .send({ name: `E2E portable oxygen ${randomInt(1e6, 9e6)}` })
          .expect(201)
      ).body.id as string;
      const res = await http()
        .put('/api/v1/compliance/service-categories/BLS/required-equipment')
        .set(auth(officer))
        .send({ equipmentItemIds: [...previousBlsEquipment, equipmentItemId] })
        .expect(200);
      expect(res.body.requiredEquipmentItemIds).toContain(equipmentItemId);
    });
  });

  describe('partner profile and isolation', () => {
    it('lets the fleet owner create the partner profile', async () => {
      const res = await http()
        .put(`${base(fleetA)}/partner-profile`)
        .set(auth(ownerA))
        .send({
          legalName: 'Alpha Ambulance Services Pvt Ltd',
          registeredAddress: 'Plot 1, Example Road, Hyderabad',
          operatingCity: 'Hyderabad',
        })
        .expect(200);
      expect(res.body.complianceStatus).toBe('DRAFT');
    });

    it.each([
      ['another fleet owner', () => ownerB],
      ['a hospital admin', () => hospitalAdmin],
      ['a driver of the same fleet (no fleet.read)', () => driverA],
    ])('denies %s', async (_label, who) => {
      await http()
        .get(`${base(fleetA)}/partner-profile`)
        .set(auth(who()))
        .expect(403);
      await http()
        .get(`${base(fleetA)}/vehicles`)
        .set(auth(who()))
        .expect(403);
    });

    it('treats a hospital as "not a fleet partner" even for the super admin', async () => {
      await http()
        .get(`${base(hospital)}/vehicles`)
        .set(auth(superAdmin))
        .expect(404);
    });
  });

  describe('vehicles and documents', () => {
    it('registers a vehicle with a normalised registration number', async () => {
      const res = await http()
        .post(`${base(fleetA)}/vehicles`)
        .set(auth(ownerA))
        .send({
          registrationNumber: `${registration.slice(0, 4)} ${registration.slice(4)}`.toLowerCase(),
          serviceCategory: 'BLS',
          make: 'Example',
          model: 'Ambulance',
          manufactureYear: 2025,
        })
        .expect(201);
      vehicleId = res.body.id as string;
      expect(res.body).toMatchObject({
        registrationNumber: registration,
        complianceStatus: 'DRAFT',
      });
    });

    it('rejects a duplicate registration number, even from another fleet', async () => {
      await http()
        .post(`${base(fleetB)}/vehicles`)
        .set(auth(ownerB))
        .send({ registrationNumber: registration, serviceCategory: 'ALS' })
        .expect(409);
    });

    it("does not let one fleet see or use another fleet's vehicle", async () => {
      vehicleBId = (
        await http()
          .post(`${base(fleetB)}/vehicles`)
          .set(auth(ownerB))
          .send({ registrationNumber: `TS10E2${randomInt(1000, 9999)}`, serviceCategory: 'ALS' })
          .expect(201)
      ).body.id as string;
      await http()
        .get(`${base(fleetA)}/vehicles/${vehicleBId}`)
        .set(auth(ownerA))
        .expect(404);
      // Attaching a document to fleet B's vehicle through fleet A's URL is refused.
      await addDocument(
        ownerA,
        fleetA,
        {
          subjectType: 'VEHICLE',
          subjectId: vehicleBId,
          documentType: 'VEHICLE_RC',
          documentNumber: 'RC-CROSS-TENANT',
          expiryDate: addDays(today(), 365),
        },
        404,
      );
    });

    it('shows a new vehicle as not eligible for dispatch, with reasons', async () => {
      const res = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body.dispatchEligibility.eligible).toBe(false);
      expect(res.body.dispatchEligibility.blockingReasons).toEqual(
        expect.arrayContaining([
          'Vehicle status is DRAFT',
          'VEHICLE_INSURANCE: no verified, unexpired document',
          'Partner status is DRAFT',
        ]),
      );
    });

    it('validates document type, subject and dates', async () => {
      const subject = { subjectType: 'VEHICLE', subjectId: vehicleId };
      await addDocument(
        ownerA,
        fleetA,
        { ...subject, documentType: 'DRIVING_LICENCE', documentNumber: 'X1' },
        400,
      );
      await addDocument(
        ownerA,
        fleetA,
        { ...subject, documentType: 'VEHICLE_RC', documentNumber: 'RC1' },
        400,
      ); // expiry required
      await addDocument(
        ownerA,
        fleetA,
        {
          ...subject,
          documentType: 'VEHICLE_RC',
          documentNumber: 'RC1',
          expiryDate: addDays(today(), -1),
        },
        400,
      );
    });

    it('refuses submission while required documents are missing', async () => {
      docIds.VEHICLE_RC = (
        await addDocument(ownerA, fleetA, {
          subjectType: 'VEHICLE',
          subjectId: vehicleId,
          documentType: 'VEHICLE_RC',
          documentNumber: 'RC-E2E-0001',
          issuingAuthority: 'RTO Hyderabad',
          issueDate: addDays(today(), -100),
          expiryDate: addDays(today(), 3650),
        })
      ).body.id as string;

      const res = await submit('VEHICLE', vehicleId).expect(400);
      expect(res.body.details).toEqual(['VEHICLE_FITNESS', 'VEHICLE_INSURANCE', 'VEHICLE_PERMIT']);
    });

    it('accepts only real PDF/JPEG/PNG evidence', async () => {
      await upload(ownerA, fleetA, docIds.VEHICLE_RC, HTML, 'rc.pdf').expect(415);
      const res = await upload(ownerA, fleetA, docIds.VEHICLE_RC, PDF, 'my rc scan.pdf').expect(
        201,
      );
      expect(res.body).toMatchObject({ contentType: 'application/pdf', sizeBytes: PDF.length });
    });

    it('rejects files over the configured size limit', async () => {
      const limit = Number(process.env.STORAGE_MAX_UPLOAD_MB ?? 10) * 1024 * 1024;
      const big = Buffer.concat([PDF, Buffer.alloc(limit)]);
      await upload(ownerA, fleetA, docIds.VEHICLE_RC, big, 'big.pdf').expect(413);
    });

    it('streams files only to authorised users and audits the download', async () => {
      const list = await http()
        .get(`${base(fleetA)}/compliance-documents?subjectType=VEHICLE&subjectId=${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      const fileId = list.body[0].files[0].id as string;
      const path = `${base(fleetA)}/compliance-documents/${docIds.VEHICLE_RC}/files/${fileId}`;

      const own = await http()
        .get(path)
        .set(auth(ownerA))
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(own.status).toBe(200);
      expect(own.headers['content-type']).toBe('application/pdf');
      expect(own.headers['cache-control']).toBe('no-store');
      expect(Buffer.compare(own.body as Buffer, PDF)).toBe(0);

      await http().get(path).set(auth(ownerB)).expect(403);
      await http().get(path).set(auth(officer)).expect(200);

      const audit = await dataSource.query<{ platform_override: boolean }[]>(
        `SELECT platform_override FROM audit_logs
          WHERE action = 'compliance_document.file_downloaded' AND entity_id = $1`,
        [docIds.VEHICLE_RC],
      );
      expect(audit.map((a) => a.platform_override).sort()).toEqual([false, true]);
    });

    it('submits once every required document is present', async () => {
      for (const type of ['VEHICLE_PERMIT', 'VEHICLE_FITNESS', 'VEHICLE_INSURANCE']) {
        docIds[type] = (
          await addDocument(ownerA, fleetA, {
            subjectType: 'VEHICLE',
            subjectId: vehicleId,
            documentType: type,
            documentNumber: `${type.replace(/_/g, '-')}-E2E-1`,
            expiryDate: addDays(today(), 365),
          })
        ).body.id as string;
      }
      const res = await submit('VEHICLE', vehicleId).expect(200);
      expect(res.body.complianceStatus).toBe('PENDING');
      // Details are frozen while under review.
      await http()
        .patch(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .send({ model: 'Changed' })
        .expect(409);
    });
  });

  describe('review workflow', () => {
    it('does not let fleet owners or drivers act as reviewers', async () => {
      await http()
        .post(`${base(fleetA)}/compliance/reviews`)
        .set(auth(ownerA))
        .send({ subjectType: 'VEHICLE', subjectId: vehicleId, decision: 'APPROVE' })
        .expect(403);
      await http()
        .post(`${base(fleetA)}/compliance-documents/${docIds.VEHICLE_RC}/verification`)
        .set(auth(driverA))
        .send({ decision: 'VERIFY' })
        .expect(403);
    });

    it('refuses approval while documents are unverified', async () => {
      const res = await review('VEHICLE', vehicleId, 'APPROVE').expect(400);
      expect(res.body.details).toEqual(
        expect.arrayContaining(['VEHICLE_RC: no verified, unexpired document']),
      );
    });

    it('requires evidence before verification and a reason to reject', async () => {
      await decideDoc(docIds.VEHICLE_PERMIT, 'VERIFY').expect(400); // no file yet
      await decideDoc(docIds.VEHICLE_PERMIT, 'REJECT').expect(400); // no reason
    });

    it('verifies documents with evidence', async () => {
      for (const type of ['VEHICLE_PERMIT', 'VEHICLE_FITNESS', 'VEHICLE_INSURANCE']) {
        await upload(ownerA, fleetA, docIds[type], PDF, `${type}.pdf`).expect(201);
      }
      for (const type of ['VEHICLE_RC', 'VEHICLE_PERMIT', 'VEHICLE_FITNESS', 'VEHICLE_INSURANCE']) {
        const res = await decideDoc(docIds[type], 'VERIFY').expect(200);
        expect(res.body.verificationStatus).toBe('VERIFIED');
      }
      // Verified evidence can no longer be changed.
      await upload(ownerA, fleetA, docIds.VEHICLE_RC, PDF, 'late.pdf').expect(409);
    });

    it('blocks approval until required equipment is recorded, via return and resubmission', async () => {
      const blocked = await review('VEHICLE', vehicleId, 'APPROVE').expect(400);
      expect(blocked.body.details[0]).toMatch(/Required equipment not recorded as present/);

      await review('VEHICLE', vehicleId, 'RETURN').expect(400); // reason required
      await review('VEHICLE', vehicleId, 'RETURN', 'Record the BLS equipment checklist').expect(
        200,
      );

      await http()
        .put(`${base(fleetA)}/vehicles/${vehicleId}/equipment`)
        .set(auth(ownerA))
        .send({ items: [{ equipmentItemId, isPresent: true }] })
        .expect(200);
      await submit('VEHICLE', vehicleId).expect(200);
      const approved = await review('VEHICLE', vehicleId, 'APPROVE').expect(200);
      expect(approved.body.complianceStatus).toBe('APPROVED');
    });

    it('requires the partner to be approved too before the vehicle is dispatchable', async () => {
      let res = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body.dispatchEligibility).toEqual({
        eligible: false,
        blockingReasons: ['Partner status is DRAFT'],
      });

      await submit('PARTNER', fleetA).expect(200);
      await review('PARTNER', fleetA, 'APPROVE').expect(200);

      res = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body.dispatchEligibility).toEqual({ eligible: true, blockingReasons: [] });
    });

    it('forbids reviewing an organisation you are a member of', async () => {
      await http()
        .post(`${base(fleetB)}/memberships`)
        .set(auth(superAdmin))
        .send({ phone: newPhone(), roles: ['DRIVER_EMT'] })
        .expect(201);
      // The super admin joins fleet B (conflict of interest) through a fresh account.
      const conflicted = newPhone();
      const platform = await dataSource
        .getRepository(Organization)
        .findOneOrFail({ where: { type: 'PLATFORM' } });
      await app
        .get(MembershipsService)
        .addMember(platform.id, conflicted, ['COMPLIANCE_QUALITY'], null);
      await app.get(MembershipsService).addMember(fleetB, conflicted, ['DRIVER_EMT'], null);
      const conflictedToken = await login(conflicted);

      await http()
        .post(`${base(fleetB)}/compliance/reviews`)
        .set(auth(conflictedToken))
        .send({
          subjectType: 'VEHICLE',
          subjectId: vehicleBId,
          decision: 'SUSPEND',
          reason: 'test',
        })
        .expect(403);
    });
  });

  describe('expiry', () => {
    it('makes the vehicle ineligible immediately and EXPIRED after the sweep', async () => {
      // Simulate the passage of time: the verified insurance expired yesterday.
      await dataSource.query('UPDATE compliance_documents SET expiry_date = $2 WHERE id = $1', [
        docIds.VEHICLE_INSURANCE,
        addDays(today(), -1),
      ]);

      let res = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body.complianceStatus).toBe('APPROVED');
      expect(res.body.dispatchEligibility.eligible).toBe(false);
      expect(res.body.dispatchEligibility.blockingReasons).toEqual([
        'VEHICLE_INSURANCE: no verified, unexpired document',
      ]);

      await http().post('/api/v1/compliance/expiry-sweep').set(auth(ownerA)).expect(403);
      const sweep = await http()
        .post('/api/v1/compliance/expiry-sweep')
        .set(auth(officer))
        .expect(200);
      expect(sweep.body.expired).toEqual(
        expect.arrayContaining([
          { subjectType: 'VEHICLE', subjectId: vehicleId, organizationId: fleetA },
        ]),
      );

      res = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body.complianceStatus).toBe('EXPIRED');
    });

    it('restores eligibility after renewal and re-approval', async () => {
      const renewal = (
        await addDocument(ownerA, fleetA, {
          subjectType: 'VEHICLE',
          subjectId: vehicleId,
          documentType: 'VEHICLE_INSURANCE',
          documentNumber: 'INS-E2E-RENEWED',
          expiryDate: addDays(today(), 20),
        })
      ).body.id as string;
      await upload(ownerA, fleetA, renewal, PDF, 'renewal.pdf').expect(201);
      await submit('VEHICLE', vehicleId).expect(200);
      await decideDoc(renewal, 'VERIFY').expect(200);
      await review('VEHICLE', vehicleId, 'APPROVE').expect(200);

      const res = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body.dispatchEligibility.eligible).toBe(true);
    });

    it('lists documents expiring soon (expiry dashboard)', async () => {
      const res = await http()
        .get(`${base(fleetA)}/compliance/expiring?withinDays=30`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ documentType: 'VEHICLE_INSURANCE', daysRemaining: 20 }),
        ]),
      );
      await http().get('/api/v1/compliance/expiring').set(auth(ownerA)).expect(403);
      await http().get('/api/v1/compliance/expiring').set(auth(officer)).expect(200);
    });
  });

  /**
   * Phase 3 (E3.01 to E3.04): the sweep over time, with a controlled clock, and its job lock and run records.
   * "Today" is read through ComplianceService.today(), so the test moves it forward instead of editing dates.
   */
  describe('expiry sweep over time (controlled clock, job runs)', () => {
    type EligibilityChanged = Extract<DomainEvent, { type: 'vehicle.eligibility_changed' }>;
    const changes: EligibilityChanged[] = [];
    const sweepNow = (who: Tokens = officer) =>
      http().post('/api/v1/compliance/expiry-sweep').set(auth(who));
    const eligibilityAudits = async () =>
      Number(
        (
          await dataSource.query<{ n: string }[]>(
            `SELECT count(*) AS n FROM audit_logs
              WHERE action = 'compliance.eligibility_changed' AND entity_id = $1`,
            [vehicleId],
          )
        )[0].n,
      );

    beforeAll(() => {
      app.get(DomainEvents).subscribe('vehicle.eligibility_changed', (event) => {
        changes.push(event);
        return Promise.resolve();
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it('keeps today and the days ahead in the lists, and shows expired ones only when asked', async () => {
      const soon = (
        await http().get('/api/v1/compliance/expiring?withinDays=30').set(auth(officer)).expect(200)
      ).body as { documentType: string; daysRemaining: number }[];
      expect(soon.every((d) => d.daysRemaining >= 0 && d.daysRemaining <= 30)).toBe(true);
      const all = (
        await http()
          .get('/api/v1/compliance/expiring?withinDays=30&includeExpired=true')
          .set(auth(officer))
          .expect(200)
      ).body as { daysRemaining: number }[];
      expect(all.length).toBeGreaterThanOrEqual(soon.length);
    });

    it('marks the vehicle EXPIRED once, with one event, one audit row and a run record, when a date passes', async () => {
      // The renewal verified in the previous test runs out in 20 days; move the clock to the day after.
      const later = addDays(today(), 21);
      jest.spyOn(app.get(ComplianceService), 'today').mockReturnValue(later);
      const auditsBefore = await eligibilityAudits();
      const eventsBefore = changes.filter((e) => e.vehicleId === vehicleId).length;

      const live = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(live.body.complianceStatus).toBe('APPROVED');
      expect(live.body.dispatchEligibility.eligible).toBe(false); // immediately, before any sweep

      const expired = (
        await http()
          .get('/api/v1/compliance/expiring?withinDays=0&includeExpired=true')
          .set(auth(officer))
          .expect(200)
      ).body as { documentType: string; subjectId: string; daysRemaining: number }[];
      expect(expired).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            documentType: 'VEHICLE_INSURANCE',
            subjectId: vehicleId,
            daysRemaining: -1,
          }),
        ]),
      );
      const upcoming = (
        await http().get('/api/v1/compliance/expiring?withinDays=30').set(auth(officer)).expect(200)
      ).body as { subjectId: string }[];
      expect(upcoming.some((d) => d.subjectId === vehicleId)).toBe(false);

      const sweep = await sweepNow().expect(200);
      expect(sweep.body).toMatchObject({
        today: later,
        skipped: false,
        run: {
          jobKey: EXPIRY_SWEEP_JOB,
          trigger: 'MANUAL',
          outcome: 'COMPLETED',
          summary: { evaluatedOn: later },
        },
      });
      expect(sweep.body.expired).toEqual(
        expect.arrayContaining([
          { subjectType: 'VEHICLE', subjectId: vehicleId, organizationId: fleetA },
        ]),
      );
      expect(sweep.body.run.summary.expiredSubjects).toBeGreaterThanOrEqual(1);
      expect(sweep.body.run.summary.eligibilityChanges).toBeGreaterThanOrEqual(1);

      const mine = changes.filter((e) => e.vehicleId === vehicleId);
      expect(mine).toHaveLength(eventsBefore + 1);
      expect(mine.at(-1)).toMatchObject({
        organizationId: fleetA,
        from: 'ELIGIBLE',
        to: 'INELIGIBLE',
        reasons: expect.arrayContaining([expect.objectContaining({ code: 'DOCUMENT_EXPIRED' })]),
      });
      expect(await eligibilityAudits()).toBe(auditsBefore + 1);
      const after = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(after.body.complianceStatus).toBe('EXPIRED');
    });

    it('does nothing the second time on the same day (no repeat event, audit or expiry)', async () => {
      jest.spyOn(app.get(ComplianceService), 'today').mockReturnValue(addDays(today(), 21));
      const auditsBefore = await eligibilityAudits();
      const eventsBefore = changes.length;
      const again = await sweepNow().expect(200);
      expect(again.body.expired).toEqual([]);
      expect(again.body.run).toMatchObject({
        outcome: 'COMPLETED',
        summary: { eligibilityChanges: 0 },
      });
      expect(changes).toHaveLength(eventsBefore);
      expect(await eligibilityAudits()).toBe(auditsBefore);
    });

    it('lists the latest runs, newest first, for the console', async () => {
      const res = await http()
        .get('/api/v1/compliance/expiry-sweep/runs')
        .set(auth(officer))
        .expect(200);
      const runs = res.body as { jobKey: string; outcome: string; startedAt: string }[];
      expect(runs.length).toBeGreaterThanOrEqual(2);
      expect(runs.every((r) => r.jobKey === EXPIRY_SWEEP_JOB)).toBe(true);
      const times = runs.map((r) => Date.parse(r.startedAt));
      expect(times).toEqual([...times].sort((a, b) => b - a));
      await http().get('/api/v1/compliance/expiry-sweep/runs').set(auth(ownerA)).expect(403);
      await http().get('/api/v1/compliance/expiry-sweep/runs').expect(401);
    });

    it('skips the run, and says so, while another instance holds the job lock', async () => {
      const other = dataSource.createQueryRunner(); // stands in for a second application instance
      try {
        await other.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
          `job:${EXPIRY_SWEEP_JOB}`,
        ]);
        const before = Number(
          (await dataSource.query<{ n: string }[]>('SELECT count(*) AS n FROM job_runs'))[0].n,
        );
        const res = await sweepNow().expect(200);
        expect(res.body).toMatchObject({
          skipped: true,
          expired: [],
          run: { outcome: 'SKIPPED', trigger: 'MANUAL', summary: { reason: expect.any(String) } },
        });
        const after = Number(
          (await dataSource.query<{ n: string }[]>('SELECT count(*) AS n FROM job_runs'))[0].n,
        );
        expect(after).toBe(before + 1);
      } finally {
        await other.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [
          `job:${EXPIRY_SWEEP_JOB}`,
        ]);
        await other.release();
      }
      const free = await sweepNow().expect(200);
      expect(free.body).toMatchObject({ skipped: false, run: { outcome: 'COMPLETED' } });
    });

    it('records a failed run and releases the lock so the next run can start', async () => {
      // A failure inside the job (here: reading the previous run) must be recorded, not lost.
      jest.spyOn(app.get(JobRunner), 'lastCompleted').mockRejectedValueOnce(new Error('disk full'));
      await sweepNow().expect(500);
      const [failed] = await dataSource.query<{ outcome: string; summary: { error: string } }[]>(
        `SELECT outcome, summary FROM job_runs WHERE job_key = $1 ORDER BY started_at DESC LIMIT 1`,
        [EXPIRY_SWEEP_JOB],
      );
      expect(failed).toEqual({ outcome: 'FAILED', summary: { error: 'disk full' } });
      const next = await sweepNow().expect(200);
      expect(next.body).toMatchObject({ skipped: false, run: { outcome: 'COMPLETED' } });
    });

    it('lists a renewal submitted while the current document is still valid, until it is decided (E3.04)', async () => {
      interface Renewal {
        documentId: string;
        organizationId: string;
        organizationName: string;
        subjectType: string;
        subjectId: string;
        documentType: string;
        currentExpiry: string;
        renewalExpiry: string | null;
        submittedAt: string;
      }
      const renewals = (who: Tokens = officer) =>
        http().get('/api/v1/compliance/renewals').set(auth(who));

      const [current] = await dataSource.query<{ expiry: string }[]>(
        `SELECT to_char(max(expiry_date), 'YYYY-MM-DD') AS expiry FROM compliance_documents
          WHERE subject_id = $1 AND document_type_code = 'VEHICLE_INSURANCE'
            AND verification_status = 'VERIFIED' AND expiry_date >= current_date`,
        [vehicleId],
      );
      expect(current.expiry).toBeTruthy();

      const renewalExpiry = addDays(today(), 400);
      const submitted = (
        await addDocument(ownerA, fleetA, {
          subjectType: 'VEHICLE',
          subjectId: vehicleId,
          documentType: 'VEHICLE_INSURANCE',
          documentNumber: 'VEHICLE-INSURANCE-E2E-RENEWAL',
          expiryDate: renewalExpiry,
        })
      ).body.id as string;

      const res = await renewals().expect(200);
      createContractValidator(app).assertResponse(
        'get',
        '/api/v1/compliance/renewals',
        200,
        res.body,
      );
      const mine = (res.body as Renewal[]).find((r) => r.documentId === submitted);
      expect(mine).toMatchObject({
        organizationId: fleetA,
        subjectType: 'VEHICLE',
        subjectId: vehicleId,
        documentType: 'VEHICLE_INSURANCE',
        currentExpiry: current.expiry,
        renewalExpiry,
      });
      expect(mine?.organizationName).toEqual(expect.any(String));
      // The renewal's number is not part of the list (sensitive values stay behind the reveal).
      expect(JSON.stringify(res.body)).not.toContain('E2E-RENEWAL');

      await http().get('/api/v1/compliance/renewals').set(auth(ownerA)).expect(403);
      await http().get('/api/v1/compliance/renewals').expect(401);

      await decideDoc(submitted, 'REJECT', 'E2E: not the right policy').expect(200);
      const after = (await renewals().expect(200)).body as Renewal[];
      expect(after.some((r) => r.documentId === submitted)).toBe(false);
    });

    it('restores the vehicle for the tests that follow', async () => {
      // The clock tests above expired the vehicle for real; put it back to the state the next tests expect.
      await dataSource.query("UPDATE vehicles SET compliance_status = 'APPROVED' WHERE id = $1", [
        vehicleId,
      ]);
      const res = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body.dispatchEligibility.eligible).toBe(true);
    });
  });

  describe('suspension', () => {
    it('suspends with a reason and requires a fresh review to reinstate', async () => {
      await review('VEHICLE', vehicleId, 'SUSPEND').expect(400);
      await review('VEHICLE', vehicleId, 'SUSPEND', 'Complaint under investigation').expect(200);
      let res = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body.dispatchEligibility.eligible).toBe(false);

      await review('VEHICLE', vehicleId, 'APPROVE').expect(409); // not from SUSPENDED
      await review('VEHICLE', vehicleId, 'REINSTATE', 'Investigation closed').expect(200);
      res = await http()
        .get(`${base(fleetA)}/vehicles/${vehicleId}`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body.complianceStatus).toBe('PENDING');
    });
  });

  describe('crew', () => {
    it('lists drivers with masked phone numbers and their compliance', async () => {
      const res = await http()
        .get(`${base(fleetA)}/crew`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body).toEqual([
        expect.objectContaining({
          membershipId: driverMembershipId,
          complianceStatus: 'DRAFT',
          phone: expect.stringMatching(/^\+\d{2}\*+\d{4}$/),
        }),
      ]);
    });

    it('rejects crew documents for a member who is not a driver', async () => {
      await addDocument(
        ownerA,
        fleetA,
        {
          subjectType: 'CREW',
          subjectId: ownerAMembershipId,
          documentType: 'DRIVING_LICENCE',
          documentNumber: 'DL-NOT-A-DRIVER',
          expiryDate: addDays(today(), 365),
        },
        404,
      );
    });

    it('approves a driver with a verified licence', async () => {
      const licence = (
        await addDocument(ownerA, fleetA, {
          subjectType: 'CREW',
          subjectId: driverMembershipId,
          documentType: 'DRIVING_LICENCE',
          documentNumber: 'TS0920260000001',
          expiryDate: addDays(today(), 1000),
        })
      ).body.id as string;
      await upload(ownerA, fleetA, licence, PDF, 'licence.pdf').expect(201);
      await submit('CREW', driverMembershipId).expect(200);
      await decideDoc(licence, 'VERIFY').expect(200);
      await review('CREW', driverMembershipId, 'APPROVE').expect(200);

      const res = await http()
        .get(`${base(fleetA)}/crew`)
        .set(auth(ownerA))
        .expect(200);
      expect(res.body[0]).toMatchObject({
        complianceStatus: 'APPROVED',
        eligibility: { eligible: true, blockingReasons: [] },
      });
    });
  });

  describe('oversight and privacy', () => {
    it('shows the review queue only to reviewers', async () => {
      await http().get('/api/v1/compliance/review-queue').set(auth(ownerA)).expect(403);
      const res = await http()
        .get('/api/v1/compliance/review-queue')
        .set(auth(officer))
        .expect(200);
      expect(res.body.resources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ subjectType: 'VEHICLE', subjectId: vehicleId }),
        ]),
      );
    });

    it('never writes document numbers or file names to the audit log', async () => {
      const rows = await dataSource.query<Record<string, unknown>[]>(
        'SELECT * FROM audit_logs WHERE organization_id = $1',
        [fleetA],
      );
      const dump = JSON.stringify(rows);
      for (const secret of ['RC-E2E-0001', 'TS0920260000001', 'INS-E2E-RENEWED', 'my rc scan']) {
        expect(dump).not.toContain(secret);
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
