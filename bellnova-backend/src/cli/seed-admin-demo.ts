/**
 * Creates DEMO staff for the Admin / Finance Console (local development and browser tests only).
 * Refuses to run outside development/test. Re-runnable.
 *
 *   npm run seed:admin-demo
 *
 * Everything here is fictitious: numbers are in the +9199999 range, names are invented, and no
 * business value (fare, tax, fee, payout cycle, ...) is created. Phase 2 adds the partner, vehicle and
 * crew scenario of the prototype (seed-compliance-demo.ts); Phase 3 adds hospitals and a pending configuration
 * change (seed-operations-demo.ts); Phase 4 adds PLACEHOLDER finance data (seed-finance-demo.ts); Phase 6 adds five weeks of fictitious history for the analytics
 * screens (seed-analytics-demo.ts).
 *
 * Sign in with a one-time code (the development OTP adapter accepts DEV_OTP_CODE). With
 * MFA_ENFORCED=true each privileged person enrols an authenticator on first sign-in. Running the seed
 * again resets their two-step so a browser test can enrol afresh.
 */
import 'reflect-metadata';
import { ConflictException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { MembershipsService } from '../modules/organizations/memberships.service';
import { Organization } from '../modules/organizations/organization.entity';
import { seedAnalyticsDemo } from './seed-analytics-demo';
import { seedComplianceDemo } from './seed-compliance-demo';
import { seedFinanceDemo } from './seed-finance-demo';
import { seedOperationsDemo } from './seed-operations-demo';

export const ADMIN_DEMO_STAFF = [
  { phone: '+919999910001', name: 'Priya S. (Super Admin)', role: 'SUPER_ADMIN' },
  { phone: '+919999910002', name: 'Kiran R. (Super Admin 2)', role: 'SUPER_ADMIN' },
  { phone: '+919999910003', name: 'Anil M. (Compliance)', role: 'COMPLIANCE_QUALITY' },
  { phone: '+919999910004', name: 'Meera J. (Finance A)', role: 'FINANCE' },
  { phone: '+919999910005', name: 'Dev T. (Finance B)', role: 'FINANCE' },
  /** Dispatcher: signed in but holds no admin permission, to show the 403 screen (AU-12). */
  { phone: '+919999910006', name: 'Farah N. (Dispatcher)', role: 'DISPATCHER' },
  /** Set up by browser tests that walk through two-step enrolment (AU-08) in the UI. */
  {
    phone: '+919999910009',
    name: 'Rohit V. (Compliance, enrols in tests)',
    role: 'COMPLIANCE_QUALITY',
  },
] as const;

async function main(): Promise<void> {
  const env = process.env.NODE_ENV ?? 'development';
  if (!['development', 'test'].includes(env)) {
    throw new Error(`Refusing to seed demo staff when NODE_ENV=${env}`);
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const dataSource = app.get(DataSource);
    const platform = await dataSource
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    const memberships = app.get(MembershipsService);
    for (const { phone, name, role } of ADMIN_DEMO_STAFF) {
      try {
        await memberships.addMember(platform.id, phone, [role], null, {
          reason: 'Admin console demo seed (development only)',
        });
        process.stdout.write(`created ${role} (${phone})\n`);
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        process.stdout.write(`exists  ${role} (${phone})\n`);
      }
      await dataSource.query(
        `UPDATE users SET display_name = COALESCE(display_name, $2) WHERE phone_e164 = $1`,
        [phone, name],
      );
      // Fresh two-step state for repeatable browser tests.
      await dataSource.query(
        `DELETE FROM mfa_backup_codes WHERE user_id = (SELECT id FROM users WHERE phone_e164 = $1)`,
        [phone],
      );
      await dataSource.query(
        `DELETE FROM user_mfa WHERE user_id = (SELECT id FROM users WHERE phone_e164 = $1)`,
        [phone],
      );
    }
    await seedComplianceDemo(app);
    await seedOperationsDemo(app);
    await seedFinanceDemo(app);
    await seedAnalyticsDemo(app);
    process.stdout.write('\nSign in with the one-time code from DEV_OTP_CODE (backend .env).\n');
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
