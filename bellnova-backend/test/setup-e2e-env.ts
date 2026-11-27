/**
 * Environment for end-to-end tests.
 *
 * Connection settings come from the real environment (CI) or, locally, from
 * bellnova-backend/.env. The database is then switched to the dedicated test
 * database so e2e runs can never touch development data.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const envFile = join(__dirname, '..', '.env');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = process.env.E2E_LOG_LEVEL ?? 'error';
process.env.DATABASE_NAME = process.env.E2E_DATABASE_NAME ?? 'bellnova_test';
process.env.DATABASE_MIGRATIONS_RUN = 'false';
// Rate limits relaxed so tests can sign in repeatedly; limits are unit-tested separately.
process.env.OTP_RESEND_COOLDOWN_SECONDS = '0';
process.env.OTP_MAX_REQUESTS_PER_HOUR = '50';
process.env.DATABASE_CONNECT_RETRY_ATTEMPTS = '1';
process.env.SWAGGER_ENABLED = 'true';

// Safety net: the suite runs and reverts migrations, so it must never point at
// a non-test database.
if (!process.env.DATABASE_NAME.endsWith('_test')) {
  throw new Error(
    `Refusing to run e2e tests against "${process.env.DATABASE_NAME}": database name must end in "_test".`,
  );
}
