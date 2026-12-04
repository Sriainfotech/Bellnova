/**
 * Demo partners, vehicles and crew for the Admin / Finance Console compliance screens (Phase 2).
 * Called by `npm run seed:admin-demo`; development and test only. Re-runnable.
 *
 * Fictitious throughout: invented names, numbers in the +9199999 range, document numbers that look
 * like nothing real, and no money value. The scenario follows the prototype (ABC Ambulance Services,
 * TS 09 AB 1234, Ravi K., ...). The golden-path subjects (ABC, its vehicle TS 09 AB 1234 and the crew
 * member Ravi K.) are put back to their starting state on every run, so GP-2, GP-3 and GP-4 can be
 * walked again. Statuses are written directly here (this is seed tooling, not a privileged action);
 * the scripted history is written through AuditService.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { ConflictException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../modules/audit/audit.service';
import { ComplianceConsoleService } from '../modules/fleet/compliance-console.service';
import type { ComplianceStatus } from '../modules/fleet/fleet.entities';
import { MembershipsService } from '../modules/organizations/memberships.service';
import { OrganizationsService } from '../modules/organizations/organizations.service';
import { StorageService } from '../storage/storage.service';

type DocStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';

interface DemoDoc {
  type: string;
  number: string;
  /** Days from today; null = no expiry. */
  expiresInDays?: number | null;
  status: DocStatus;
  why?: string;
}
interface DemoVehicle {
  registration: string;
  category: 'PATIENT_TRANSPORT' | 'BLS' | 'ALS';
  make: string;
  model: string;
  status: ComplianceStatus;
  reason?: string;
  equipmentRecorded: boolean;
  docs: DemoDoc[];
}
interface DemoCrew {
  phone: string;
  name: string;
  status: ComplianceStatus;
  docs: DemoDoc[];
}
interface DemoHistory {
  action: string;
  previous: string;
  status: string;
  by: string;
  reason?: string;
}
interface DemoOrg {
  name: string;
  legalName: string;
  city: string;
  address: string;
  source: 'FLEET_PORTAL' | 'ADMIN';
  status: ComplianceStatus;
  reason?: string;
  reviewStartedBy?: string;
  ownerPhone: string;
  ownerName: string;
  docs: DemoDoc[];
  vehicles: DemoVehicle[];
  crew: DemoCrew[];
  history: DemoHistory[];
}

const ANIL = '+919999910003';
const KIRAN = '+919999910002';
const PRIYA = '+919999910001';

const partnerDocs = (
  statuses: [DocStatus, DocStatus, DocStatus, DocStatus],
  why?: string,
): DemoDoc[] => [
  { type: 'PARTNER_INCORPORATION', number: 'INC-DEMO-0001', status: statuses[0] },
  { type: 'PARTNER_GST', number: 'GST-DEMO-0002', status: statuses[1] },
  { type: 'PARTNER_BANK_PROOF', number: 'BANK-DEMO-0003', status: statuses[2], why },
  { type: 'PARTNER_OWNER_ID', number: 'XXXX-XXXX-4410', status: statuses[3] },
];

const vehicleDocs = (
  status: DocStatus,
  overrides: Partial<Record<string, Partial<DemoDoc>>> = {},
): DemoDoc[] =>
  [
    { type: 'VEHICLE_RC', number: 'RC-DEMO-4471', expiresInDays: 3000 },
    { type: 'VEHICLE_INSURANCE', number: 'POL-DEMO-8820', expiresInDays: 340 },
    { type: 'VEHICLE_PERMIT', number: 'PMT-DEMO-1102', expiresInDays: 210 },
    { type: 'VEHICLE_FITNESS', number: 'FC-DEMO-5531', expiresInDays: 120 },
  ].map((d) => ({ ...d, status, ...overrides[d.type] }));

const crewDocs = (
  status: DocStatus,
  overrides: Partial<Record<string, Partial<DemoDoc>>> = {},
): DemoDoc[] =>
  [
    { type: 'DRIVING_LICENCE', number: 'DL-DEMO-2291', expiresInDays: 900 },
    { type: 'GOVERNMENT_ID', number: 'XXXX-XXXX-9021', expiresInDays: null },
    { type: 'POLICE_VERIFICATION', number: 'PV-DEMO-771', expiresInDays: 330 },
    { type: 'BASIC_LIFE_SUPPORT', number: 'BLS-DEMO-32', expiresInDays: 240 },
  ].map((d) => ({ ...d, status, ...overrides[d.type] }));

const SCENARIO: DemoOrg[] = [
  {
    name: 'ABC Ambulance Services',
    legalName: 'ABC Ambulance Services Pvt Ltd',
    city: 'Hyderabad',
    address: 'Plot 12, Example Road, Hyderabad',
    source: 'FLEET_PORTAL',
    status: 'PENDING',
    ownerPhone: '+919999920001',
    ownerName: 'ABC Ambulance (owner)',
    docs: partnerDocs(['PENDING', 'PENDING', 'PENDING', 'PENDING']),
    vehicles: [
      {
        registration: 'TS09AB1234',
        category: 'BLS',
        make: 'Force',
        model: 'Traveller 3350',
        status: 'PENDING',
        equipmentRecorded: true,
        docs: vehicleDocs('PENDING'),
      },
      {
        registration: 'TS09CD5678',
        category: 'PATIENT_TRANSPORT',
        make: 'Maruti',
        model: 'Eeco Ambulance',
        status: 'PENDING',
        equipmentRecorded: true,
        docs: vehicleDocs('PENDING'),
      },
    ],
    crew: [
      { phone: '+919999930001', name: 'Ravi K.', status: 'PENDING', docs: crewDocs('PENDING') },
      {
        phone: '+919999930002',
        name: 'Attendant S.',
        status: 'PENDING',
        docs: crewDocs('PENDING').filter((d) => d.type !== 'POLICE_VERIFICATION'),
      },
    ],
    history: [
      { action: 'compliance.submitted', previous: 'DRAFT', status: 'PENDING', by: 'owner' },
    ],
  },
  {
    name: 'LifeLine Medical Transport',
    legalName: 'LifeLine Medical Transport LLP',
    city: 'Hyderabad',
    address: 'Unit 4, Sample Street, Hyderabad',
    source: 'ADMIN',
    status: 'APPROVED',
    ownerPhone: '+919999920002',
    ownerName: 'LifeLine (owner)',
    docs: partnerDocs(['VERIFIED', 'VERIFIED', 'VERIFIED', 'VERIFIED']),
    vehicles: [
      {
        registration: 'TS08EF2211',
        category: 'ALS',
        make: 'Tata',
        model: 'Winger ALS',
        status: 'APPROVED',
        equipmentRecorded: true,
        // Insurance runs out in under three weeks and the renewal is waiting for review.
        docs: [
          ...vehicleDocs('VERIFIED', { VEHICLE_INSURANCE: { expiresInDays: 19 } }),
          {
            type: 'VEHICLE_INSURANCE',
            number: 'POL-DEMO-4410',
            expiresInDays: 380,
            status: 'PENDING',
          },
        ],
      },
      {
        registration: 'TS07GH9090',
        category: 'BLS',
        make: 'Force',
        model: 'Traveller 3350',
        status: 'APPROVED',
        equipmentRecorded: true,
        // Fitness certificate has lapsed: the vehicle is INELIGIBLE until it is renewed.
        docs: vehicleDocs('VERIFIED', { VEHICLE_FITNESS: { expiresInDays: -5 } }),
      },
      {
        registration: 'TS08LM7788',
        category: 'PATIENT_TRANSPORT',
        make: 'Maruti',
        model: 'Eeco Ambulance',
        status: 'APPROVED',
        equipmentRecorded: true,
        docs: vehicleDocs('VERIFIED', { VEHICLE_PERMIT: { expiresInDays: 6 } }),
      },
    ],
    crew: [
      {
        phone: '+919999930003',
        name: 'Imran P.',
        status: 'APPROVED',
        docs: crewDocs('VERIFIED', { BASIC_LIFE_SUPPORT: { expiresInDays: 15 } }),
      },
      {
        phone: '+919999930004',
        name: 'Suresh B.',
        status: 'APPROVED',
        docs: crewDocs('VERIFIED', { DRIVING_LICENCE: { expiresInDays: -2 } }),
      },
    ],
    history: [
      { action: 'compliance.submitted', previous: 'DRAFT', status: 'PENDING', by: 'owner' },
      {
        action: 'compliance.approve',
        previous: 'PENDING',
        status: 'APPROVED',
        by: KIRAN,
        reason: 'All documents verified',
      },
    ],
  },
  {
    name: 'Swift Care EMS',
    legalName: 'Swift Care EMS Pvt Ltd',
    city: 'Secunderabad',
    address: 'Shop 7, Demo Lane, Secunderabad',
    source: 'FLEET_PORTAL',
    status: 'DRAFT',
    reason: 'Bank proof unreadable; upload a clear cancelled cheque',
    ownerPhone: '+919999920003',
    ownerName: 'Swift Care (owner)',
    docs: partnerDocs(
      ['VERIFIED', 'VERIFIED', 'REJECTED', 'VERIFIED'],
      'Bank proof unreadable; upload a clear cancelled cheque',
    ),
    vehicles: [
      {
        registration: 'TS10JK3344',
        category: 'BLS',
        make: 'Mahindra',
        model: 'Supro Ambulance',
        status: 'PENDING',
        equipmentRecorded: false,
        docs: vehicleDocs('VERIFIED', {
          VEHICLE_INSURANCE: {
            status: 'REJECTED',
            why: 'Policy holder name does not match RC',
          },
        }),
      },
    ],
    crew: [],
    history: [
      { action: 'compliance.submitted', previous: 'DRAFT', status: 'PENDING', by: 'owner' },
      {
        action: 'compliance.return',
        previous: 'PENDING',
        status: 'DRAFT',
        by: KIRAN,
        reason: 'Bank proof unreadable; upload a clear cancelled cheque',
      },
    ],
  },
  {
    name: 'MediRide Patient Transport',
    legalName: 'MediRide Patient Transport Pvt Ltd',
    city: 'Hyderabad',
    address: 'Block C, Sample Park, Hyderabad',
    source: 'ADMIN',
    status: 'SUSPENDED',
    reason: 'Repeated permit lapses under investigation',
    ownerPhone: '+919999920004',
    ownerName: 'MediRide (owner)',
    docs: partnerDocs(['VERIFIED', 'VERIFIED', 'VERIFIED', 'VERIFIED']),
    vehicles: [],
    crew: [],
    history: [
      {
        action: 'compliance.approve',
        previous: 'PENDING',
        status: 'APPROVED',
        by: PRIYA,
      },
      {
        action: 'compliance.suspend',
        previous: 'APPROVED',
        status: 'SUSPENDED',
        by: PRIYA,
        reason: 'Repeated permit lapses under investigation',
      },
    ],
  },
  {
    name: 'Green Cross Ambulance',
    legalName: 'Green Cross Ambulance Pvt Ltd',
    city: 'Hyderabad',
    address: 'Door 9, Example Colony, Hyderabad',
    source: 'FLEET_PORTAL',
    status: 'PENDING',
    reviewStartedBy: ANIL,
    ownerPhone: '+919999920005',
    ownerName: 'Green Cross (owner)',
    docs: partnerDocs(['VERIFIED', 'PENDING', 'PENDING', 'PENDING']),
    vehicles: [],
    crew: [],
    history: [
      { action: 'compliance.submitted', previous: 'DRAFT', status: 'PENDING', by: 'owner' },
      { action: 'compliance.review_started', previous: 'PENDING', status: 'PENDING', by: ANIL },
    ],
  },
];

/** A few bytes that detect as a PDF. Evidence for demo documents only. */
const DEMO_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

export async function seedComplianceDemo(app: INestApplicationContext): Promise<void> {
  const dataSource = app.get(DataSource);
  const memberships = app.get(MembershipsService);
  const organizations = app.get(OrganizationsService);
  const audit = app.get(AuditService);
  const storage = app.get(StorageService);
  const console_ = app.get(ComplianceConsoleService);
  const log = (text: string) => process.stdout.write(`${text}\n`);

  const userIdOf = async (phone: string): Promise<string | null> => {
    const [row] = await dataSource.query<{ id: string }[]>(
      'SELECT id FROM users WHERE phone_e164 = $1',
      [phone],
    );
    return row?.id ?? null;
  };
  const anil = await userIdOf(ANIL);
  const reviewerOf = async (who: string): Promise<string | null> =>
    who === 'owner' ? null : userIdOf(who);

  const ensureMember = async (
    organizationId: string,
    phone: string,
    role: string,
    name: string,
  ) => {
    try {
      await memberships.addMember(organizationId, phone, [role], null, {
        reason: 'Compliance demo seed (development only)',
      });
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
    }
    await dataSource.query(
      'UPDATE users SET display_name = COALESCE(display_name, $2) WHERE phone_e164 = $1',
      [phone, name],
    );
    const [row] = await dataSource.query<{ id: string; user_id: string }[]>(
      `SELECT m.id, m.user_id FROM organization_memberships m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = $1 AND u.phone_e164 = $2`,
      [organizationId, phone],
    );
    return row;
  };

  const insertDocument = async (
    organizationId: string,
    subjectType: 'PARTNER' | 'VEHICLE' | 'CREW',
    subjectId: string,
    doc: DemoDoc,
    ownerUserId: string | null,
  ) => {
    const expires = doc.expiresInDays ?? null;
    const [row] = await dataSource.query<{ id: string }[]>(
      `INSERT INTO compliance_documents
         (organization_id, subject_type, subject_id, document_type_code, document_number,
          issuing_authority, issue_date, expiry_date, verification_status,
          verified_by_user_id, verified_at, rejection_reason, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, 'Demo authority', current_date - 200,
               CASE WHEN $6::int IS NULL THEN NULL ELSE current_date + $6::int END,
               $7::varchar, $8, CASE WHEN $7::varchar = 'PENDING' THEN NULL ELSE now() - interval '3 days' END, $9, $10)
       RETURNING id`,
      [
        organizationId,
        subjectType,
        subjectId,
        doc.type,
        doc.number,
        expires,
        doc.status,
        doc.status === 'PENDING' ? null : anil,
        doc.status === 'REJECTED' ? (doc.why ?? 'Rejected in the demo scenario') : null,
        ownerUserId,
      ],
    );
    const fileId = randomUUID();
    const sha256 = createHash('sha256').update(DEMO_PDF).digest('hex');
    const key = `organizations/${organizationId}/compliance-documents/${row.id}/${fileId}.pdf`;
    await storage.putObject(key, DEMO_PDF, 'application/pdf', sha256);
    await dataSource.query(
      `INSERT INTO compliance_document_files
         (id, document_id, organization_id, storage_key, content_type, size_bytes, sha256, uploaded_by_user_id)
       VALUES ($1, $2, $3, $4, 'application/pdf', $5, $6, $7)`,
      [fileId, row.id, organizationId, key, DEMO_PDF.length, sha256, ownerUserId],
    );
  };

  for (const demo of SCENARIO) {
    // --- organisation, owner ---------------------------------------------------------------
    let [org] = await dataSource.query<{ id: string }[]>(
      `SELECT id FROM organizations WHERE name = $1 AND type = 'FLEET_PARTNER'`,
      [demo.name],
    );
    if (!org) {
      const created = await organizations.create(
        demo.name,
        'FLEET_PARTNER',
        anil ?? '',
        'Compliance demo seed (development only)',
      );
      org = { id: created.id };
    }
    const organizationId = org.id;
    const owner = await ensureMember(
      organizationId,
      demo.ownerPhone,
      'FLEET_OWNER',
      demo.ownerName,
    );

    // --- start from a clean slate for this organisation's compliance data ------------------
    await dataSource.query(`DELETE FROM compliance_document_files WHERE organization_id = $1`, [
      organizationId,
    ]);
    await dataSource.query(`DELETE FROM compliance_documents WHERE organization_id = $1`, [
      organizationId,
    ]);
    await dataSource.query(
      `DELETE FROM vehicle_equipment WHERE vehicle_id IN (SELECT id FROM vehicles WHERE organization_id = $1)`,
      [organizationId],
    );

    // --- partner profile -------------------------------------------------------------------
    const [previous] = await dataSource.query<{ compliance_status: string }[]>(
      'SELECT compliance_status FROM partner_profiles WHERE organization_id = $1',
      [organizationId],
    );
    const reviewer = demo.reviewStartedBy ? await userIdOf(demo.reviewStartedBy) : null;
    await dataSource.query(
      `INSERT INTO partner_profiles
         (organization_id, legal_name, registered_address, operating_city, compliance_status,
          status_reason, onboarding_source, review_started_at, review_started_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::uuid IS NULL THEN NULL ELSE now() - interval '1 day' END, $8)
       ON CONFLICT (organization_id) DO UPDATE SET
         legal_name = EXCLUDED.legal_name, registered_address = EXCLUDED.registered_address,
         operating_city = EXCLUDED.operating_city, compliance_status = EXCLUDED.compliance_status,
         status_reason = EXCLUDED.status_reason, onboarding_source = EXCLUDED.onboarding_source,
         review_started_at = EXCLUDED.review_started_at,
         review_started_by_user_id = EXCLUDED.review_started_by_user_id, updated_at = now()`,
      [
        organizationId,
        demo.legalName,
        demo.address,
        demo.city,
        demo.status,
        demo.reason ?? null,
        demo.source,
        reviewer,
      ],
    );
    for (const doc of demo.docs) {
      await insertDocument(organizationId, 'PARTNER', organizationId, doc, owner.user_id);
    }

    // --- vehicles ----------------------------------------------------------------------------
    for (const v of demo.vehicles) {
      const [vehicle] = await dataSource.query<{ id: string }[]>(
        `INSERT INTO vehicles
           (organization_id, registration_number, service_category_code, make, model, manufacture_year,
            compliance_status, status_reason, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, 2025, $6, $7, $8)
         ON CONFLICT (registration_number) DO UPDATE SET
           organization_id = EXCLUDED.organization_id, service_category_code = EXCLUDED.service_category_code,
           make = EXCLUDED.make, model = EXCLUDED.model, compliance_status = EXCLUDED.compliance_status,
           status_reason = EXCLUDED.status_reason, updated_at = now()
         RETURNING id`,
        [
          organizationId,
          v.registration,
          v.category,
          v.make,
          v.model,
          v.status,
          v.reason ?? null,
          owner.user_id,
        ],
      );
      if (v.equipmentRecorded) {
        await dataSource.query(
          `INSERT INTO vehicle_equipment (vehicle_id, equipment_item_id, is_present, recorded_by_user_id)
           SELECT $1, e.equipment_item_id, true, $3
             FROM service_category_equipment e
             JOIN equipment_items i ON i.id = e.equipment_item_id AND i.is_active
            WHERE e.service_category_code = $2`,
          [vehicle.id, v.category, owner.user_id],
        );
      }
      for (const doc of v.docs) {
        await insertDocument(organizationId, 'VEHICLE', vehicle.id, doc, owner.user_id);
      }
    }

    // --- crew --------------------------------------------------------------------------------
    for (const c of demo.crew) {
      const member = await ensureMember(organizationId, c.phone, 'DRIVER_EMT', c.name);
      await dataSource.query(`UPDATE users SET display_name = $2 WHERE phone_e164 = $1`, [
        c.phone,
        c.name,
      ]);
      await dataSource.query(
        `INSERT INTO crew_compliance (membership_id, organization_id, compliance_status)
         VALUES ($1, $2, $3)
         ON CONFLICT (membership_id) DO UPDATE SET compliance_status = EXCLUDED.compliance_status,
           status_reason = NULL, updated_at = now()`,
        [member.id, organizationId, c.status],
      );
      for (const doc of c.docs) {
        await insertDocument(organizationId, 'CREW', member.id, doc, owner.user_id);
      }
    }

    // --- history (audit): scripted on first creation, a reset marker afterwards -------------
    if (!previous) {
      for (const h of demo.history) {
        await audit.record({
          action: h.action,
          entityType: 'partner',
          entityId: organizationId,
          organizationId,
          actorUserId: (await reviewerOf(h.by === 'owner' ? 'owner' : h.by)) ?? owner.user_id,
          reason: h.reason ?? null,
          metadata: { previousStatus: h.previous, status: h.status },
        });
      }
    } else if (previous.compliance_status !== demo.status) {
      await audit.record({
        action: 'compliance.demo_reset',
        entityType: 'partner',
        entityId: organizationId,
        organizationId,
        actorUserId: anil,
        reason: 'Demo data reset (development only)',
        metadata: { previousStatus: previous.compliance_status, status: demo.status },
      });
    }
    log(`seeded  ${demo.name} (${demo.status})`);
  }

  // A first published policy version, so the policy screen starts with a version to compare against.
  const [{ n }] = await dataSource.query<{ n: number }[]>(
    'SELECT count(*)::int AS n FROM compliance_policy_versions',
  );
  if (n === 0 && anil) {
    const published = await console_.publishPolicy('Baseline requirements (demo seed)', anil);
    log(`published compliance policy version ${published.version}`);
  }
}
