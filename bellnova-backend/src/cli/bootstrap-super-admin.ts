/**
 * Creates the FIRST Super Admin of a new environment.
 *
 *   npm run admin:bootstrap -- +919876543210
 *
 * Refuses to run if an active Super Admin already exists; further admins are
 * added through the API by an existing Super Admin, so every grant is audited
 * with a human actor. The action itself is audited as a system action.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { MembershipsService } from '../modules/organizations/memberships.service';
import { E164_PATTERN } from '../modules/users/phone';

async function main(): Promise<void> {
  const phone = process.argv[2];
  if (!phone || !E164_PATTERN.test(phone)) {
    throw new Error(
      'Usage: npm run admin:bootstrap -- <phone in E.164 format, e.g. +919876543210>',
    );
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const membership = await app.get(MembershipsService).bootstrapSuperAdmin(phone);
    process.stdout.write(`Super Admin created (membership ${membership.id}). Sign in with OTP.\n`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Bootstrap failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
