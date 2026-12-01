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
import { Organization } from '../modules/organizations/organization.entity';
import { MembershipsService } from '../modules/organizations/memberships.service';

/** Obviously fictional numbers; never real people. */
export const DEMO_STAFF = [
  { phone: '+919999900001', role: 'DISPATCHER' },
  { phone: '+919999900002', role: 'SHIFT_SUPERVISOR' },
  { phone: '+919999900003', role: 'COMPLIANCE_QUALITY' },
] as const;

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
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Seed failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
