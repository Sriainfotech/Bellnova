/**
 * Demo hospitals and a pending configuration change for the Admin / Finance Console (Phase 3).
 * Called by `npm run seed:admin-demo`; development and test only. Re-runnable: it only adds what is missing.
 *
 * Fictitious throughout: invented names, admin numbers in the +9199999 range. No business value is
 * created: the pending change adds a service-zone NAME, nothing else, and the two platform settings stay
 * at their placeholders. Everything goes through the same services the console uses, so the audit log
 * carries real history (who, which role, why).
 */
import type { INestApplicationContext } from '@nestjs/common';
import { ConflictException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { HospitalsService } from '../modules/organizations/hospitals.service';
import { MembershipsService } from '../modules/organizations/memberships.service';
import { OrganizationsService } from '../modules/organizations/organizations.service';
import { PlatformConfigService } from '../modules/platform-config/platform-config.service';

const PRIYA = '+919999910001';

interface DemoHospital {
  name: string;
  departments: string[];
  /** Phone numbers of hospital admins to add (none = the hospital cannot be activated yet). */
  adminPhone: string | null;
  adminName: string | null;
  status: 'ACTIVE' | 'SETUP_PENDING' | 'SUSPENDED';
}

const HOSPITALS: DemoHospital[] = [
  {
    name: 'City General Hospital',
    departments: ['Emergency', 'Cardiology', 'Radiology'],
    adminPhone: '+919999930001',
    adminName: 'City General (admin)',
    status: 'ACTIVE',
  },
  {
    name: 'Riverside Care Hospital',
    departments: ['Emergency'],
    adminPhone: '+919999930002',
    adminName: 'Riverside Care (admin)',
    status: 'SUSPENDED',
  },
  // Set up but not yet live: no admin, so the console shows why it cannot be activated.
  {
    name: 'Lakeside Medical Centre',
    departments: [],
    adminPhone: null,
    adminName: null,
    status: 'SETUP_PENDING',
  },
];

const DEMO_ZONE = 'Demo East Zone';

export async function seedOperationsDemo(app: INestApplicationContext): Promise<void> {
  const dataSource = app.get(DataSource);
  const organizations = app.get(OrganizationsService);
  const memberships = app.get(MembershipsService);
  const hospitals = app.get(HospitalsService);
  const config = app.get(PlatformConfigService);
  const log = (line: string) => process.stdout.write(`${line}\n`);

  const [priya] = await dataSource.query<{ id: string }[]>(
    'SELECT id FROM users WHERE phone_e164 = $1',
    [PRIYA],
  );
  if (!priya) throw new Error('Seed the demo staff first (the Super Admin is missing)');

  for (const demo of HOSPITALS) {
    let [org] = await dataSource.query<{ id: string; status: string }[]>(
      `SELECT id, status FROM organizations WHERE name = $1 AND type = 'HOSPITAL'`,
      [demo.name],
    );
    if (!org) {
      const created = await organizations.create(
        demo.name,
        'HOSPITAL',
        priya.id,
        'Operations demo seed (development only)',
        'SETUP_PENDING',
      );
      org = { id: created.id, status: created.status };
      log(`created hospital ${demo.name}`);
    }

    for (const department of demo.departments) {
      try {
        await hospitals.addDepartment(org.id, department, priya.id);
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
      }
    }

    if (demo.adminPhone) {
      try {
        await memberships.addMember(org.id, demo.adminPhone, ['HOSPITAL_ADMIN'], null, {
          reason: 'Operations demo seed (development only)',
        });
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
      }
      await dataSource.query(
        'UPDATE users SET display_name = COALESCE(display_name, $2) WHERE phone_e164 = $1',
        [demo.adminPhone, demo.adminName],
      );
    }

    // Only move forward from the setup state; never undo a status a person chose in the console.
    if (org.status === 'SETUP_PENDING' && demo.status !== 'SETUP_PENDING') {
      await hospitals.changeStatus(
        org.id,
        'ACTIVE',
        'Operations demo seed: hospital activated',
        priya.id,
      );
      if (demo.status === 'SUSPENDED') {
        await hospitals.changeStatus(
          org.id,
          'SUSPENDED',
          'Operations demo seed: shows a suspended hospital',
          priya.id,
        );
      }
    }
    log(`seeded  ${demo.name}`);
  }

  // One change waiting for a second Super Admin to decide (maker-checker, A-09).
  const [waiting] = await dataSource.query<{ id: string }[]>(
    `SELECT id FROM config_change_requests
      WHERE status = 'PENDING_APPROVAL' AND target = 'ZONE' AND payload->>'name' = $1`,
    [DEMO_ZONE],
  );
  const [exists] = await dataSource.query<{ id: string }[]>(
    `SELECT id FROM service_zones WHERE lower(name) = lower($1)`,
    [DEMO_ZONE],
  );
  if (!waiting && !exists) {
    await config.propose(
      {
        target: 'ZONE',
        action: 'CREATE',
        payload: { name: DEMO_ZONE },
        reason: 'Demo: a new service area waiting for a second Super Admin',
        signOffReference: 'DEMO-ZONE-001',
      },
      priya.id,
    );
    log(`proposed zone change (${DEMO_ZONE})`);
  }
}
