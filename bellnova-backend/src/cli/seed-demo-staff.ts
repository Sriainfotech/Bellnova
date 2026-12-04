/**
 * Creates DEMO command-centre staff for local development and automated browser
 * tests. Refuses to run outside development/test.
 *
 *   npm run seed:demo-staff
 *
 * Idempotent: users that already hold a platform membership are left unchanged.
 * Sign in with OTP (the development OTP adapter accepts DEV_OTP_CODE).
 */
import 'reflect-metadata';
import { ConflictException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { OrganizationsService } from '../modules/organizations/organizations.service';
import { Organization } from '../modules/organizations/organization.entity';
import { MembershipsService } from '../modules/organizations/memberships.service';

/** Obviously fictional numbers; never real people. */
export const DEMO_STAFF = [
  { phone: '+919999900001', role: 'DISPATCHER' },
  { phone: '+919999900002', role: 'SHIFT_SUPERVISOR' },
  { phone: '+919999900003', role: 'COMPLIANCE_QUALITY' },
] as const;

/** A demo hospital with one desk agent, so browser tests can create hospital bookings. */
export const DEMO_HOSPITAL = { name: 'Demo Hospital', deskPhone: '+919999900004' } as const;

/**
 * A demo ambulance fleet for dispatch tests: four vehicles with drivers, all with a full set of
 * verified documents, so the backend can rank them. Browser tests put them on shift and move them
 * through the API. DEMO0003 is an ALS ambulance (wrong category for a BLS request); tests place DEMO0004
 * far away (outside the search radius).
 */
export const DEMO_FLEET = {
  name: 'Demo Fleet',
  /** The fleet owner can list the fleet's vehicles through the API (browser tests need the vehicle ids). */
  ownerPhone: '+919999900015',
  vehicles: [
    {
      registration: 'DEMO0001',
      category: 'BLS',
      driverPhone: '+919999900011',
    },
    {
      registration: 'DEMO0002',
      category: 'BLS',
      driverPhone: '+919999900012',
    },
    {
      registration: 'DEMO0003',
      category: 'ALS',
      driverPhone: '+919999900013',
    },
    {
      registration: 'DEMO0004',
      category: 'BLS',
      driverPhone: '+919999900014',
    },
  ],
} as const;

async function main(): Promise<void> {
  const env = process.env.NODE_ENV ?? 'development';
  if (!['development', 'test'].includes(env)) {
    throw new Error(`Refusing to seed demo staff when NODE_ENV=${env}`);
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const platform = await app
      .get(DataSource)
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const memberships = app.get(MembershipsService);
    for (const { phone, role } of DEMO_STAFF) {
      try {
        await memberships.addMember(platform.id, phone, [role], null, {
          reason: 'Demo staff seed (development only)',
        });
        process.stdout.write(`created ${role} (${phone})\n`);
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        process.stdout.write(`exists  ${role} (${phone})\n`);
      }
    }
    // Demo hospital + desk agent (created on behalf of the demo supervisor, so the audit trail has a person).
    const dataSource = app.get(DataSource);
    const [supervisor] = await dataSource.query<{ id: string }[]>(
      'SELECT id FROM users WHERE phone_e164 = $1',
      [DEMO_STAFF[1].phone],
    );
    if (supervisor) {
      let hospital = await dataSource
        .getRepository(Organization)
        .findOne({ where: { name: DEMO_HOSPITAL.name, type: 'HOSPITAL' } });
      if (!hospital) {
        hospital = await app
          .get(OrganizationsService)
          .create(
            DEMO_HOSPITAL.name,
            'HOSPITAL',
            supervisor.id,
            'Demo staff seed (development only)',
          );
        process.stdout.write('created Demo Hospital\n');
      }
      try {
        await memberships.addMember(
          hospital.id,
          DEMO_HOSPITAL.deskPhone,
          ['HOSPITAL_DESK_AGENT'],
          null,
          {
            reason: 'Demo hospital desk seed (development only)',
          },
        );
        process.stdout.write(`created HOSPITAL_DESK_AGENT (${DEMO_HOSPITAL.deskPhone})\n`);
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        process.stdout.write(`exists  HOSPITAL_DESK_AGENT (${DEMO_HOSPITAL.deskPhone})\n`);
      }
    }
    // Demo fleet with approved, fully documented vehicles.
    if (supervisor) {
      let fleet = await dataSource
        .getRepository(Organization)
        .findOne({ where: { name: DEMO_FLEET.name, type: 'FLEET_PARTNER' } });
      if (!fleet) {
        fleet = await app
          .get(OrganizationsService)
          .create(
            DEMO_FLEET.name,
            'FLEET_PARTNER',
            supervisor.id,
            'Demo staff seed (development only)',
          );
        process.stdout.write('created Demo Fleet\n');
      }
      await dataSource.query(
        `INSERT INTO partner_profiles (organization_id, legal_name, registered_address, operating_city, compliance_status)
         VALUES ($1, 'Demo Fleet Pvt Ltd', 'Hyderabad', 'Hyderabad', 'APPROVED')
         ON CONFLICT (organization_id) DO NOTHING`,
        [fleet.id],
      );
      const requiredTypes = await dataSource.query<{ code: string; subject_type: string }[]>(
        'SELECT code, subject_type FROM document_types WHERE is_required',
      );
      try {
        await memberships.addMember(fleet.id, DEMO_FLEET.ownerPhone, ['FLEET_OWNER'], null, {
          reason: 'Demo fleet owner seed (development only)',
        });
        process.stdout.write(
          'created FLEET_OWNER (' + DEMO_FLEET.ownerPhone + ')' + String.fromCharCode(10),
        );
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
      }
      for (const demo of DEMO_FLEET.vehicles) {
        let membership;
        try {
          membership = await memberships.addMember(
            fleet.id,
            demo.driverPhone,
            ['DRIVER_EMT'],
            null,
            {
              reason: 'Demo fleet seed (development only)',
            },
          );
        } catch (error) {
          if (!(error instanceof ConflictException)) throw error;
        }
        const [member] = await dataSource.query<{ id: string }[]>(
          `SELECT m.id FROM organization_memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = $1 AND u.phone_e164 = $2`,
          [fleet.id, demo.driverPhone],
        );
        const membershipId = membership?.id ?? member?.id;
        if (!membershipId) throw new Error('Demo driver membership missing');
        const [vehicle] = await dataSource.query<{ id: string; created: boolean }[]>(
          `INSERT INTO vehicles (organization_id, registration_number, service_category_code, compliance_status)
           VALUES ($1, $2, $3, 'APPROVED')
           ON CONFLICT (registration_number) DO UPDATE SET compliance_status = 'APPROVED'
           RETURNING id, (xmax = 0) AS created`,
          [fleet.id, demo.registration, demo.category],
        );
        if (!vehicle) throw new Error('Demo vehicle missing');
        await dataSource.query(
          `INSERT INTO crew_compliance (membership_id, organization_id, compliance_status) VALUES ($1, $2, 'APPROVED')
           ON CONFLICT (membership_id) DO UPDATE SET compliance_status = 'APPROVED'`,
          [membershipId, fleet.id],
        );
        // Keep the documents valid on every run, so the fleet never silently becomes ineligible.
        await dataSource.query(
          `UPDATE compliance_documents SET expiry_date = (now() + interval '1 year')::date
            WHERE organization_id = $1 AND document_number LIKE $2`,
          [fleet.id, `DEMO-${demo.registration}-%`],
        );
        if (vehicle.created) {
          for (const type of requiredTypes) {
            const subjectId =
              type.subject_type === 'VEHICLE'
                ? vehicle.id
                : type.subject_type === 'CREW'
                  ? membershipId
                  : fleet.id;
            const expiry = "(now() + interval '1 year')::date";
            await dataSource.query(
              `INSERT INTO compliance_documents (organization_id, subject_type, subject_id, document_type_code,
                 document_number, expiry_date, verification_status, verified_at)
               VALUES ($1, $2, $3, $4, $5, ${expiry}, 'VERIFIED', now())`,
              [
                fleet.id,
                type.subject_type,
                subjectId,
                type.code,
                `DEMO-${demo.registration}-${type.code}`.slice(0, 40),
              ],
            );
          }
          await dataSource.query(
            `INSERT INTO vehicle_equipment (vehicle_id, equipment_item_id, is_present, recorded_at)
             SELECT $1, sce.equipment_item_id, true, now()
               FROM vehicles v JOIN service_category_equipment sce ON sce.service_category_code = v.service_category_code
              WHERE v.id = $1
             ON CONFLICT DO NOTHING`,
            [vehicle.id],
          );
          process.stdout.write(`created demo vehicle ${demo.registration}\n`);
        } else {
          process.stdout.write(`exists  demo vehicle ${demo.registration}\n`);
        }
      }
    }
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Seed failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
