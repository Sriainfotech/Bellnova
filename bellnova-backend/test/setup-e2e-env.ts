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
// Separate bucket for tests; created on start-up. The expiry scheduler is off (tests trigger sweeps).
process.env.STORAGE_BUCKET = process.env.E2E_STORAGE_BUCKET ?? 'bellnova-test-documents';
process.env.STORAGE_CREATE_BUCKET = 'true';
process.env.COMPLIANCE_EXPIRY_SWEEP_INTERVAL_MINUTES = '0';
process.env.ANALYTICS_ROLLUP_INTERVAL_MINUTES = '0';
// Offer timeouts are triggered explicitly by the tests.
process.env.DISPATCH_TIMEOUT_CHECK_INTERVAL_SECONDS = '0';
// Notification processing is triggered explicitly by the tests.
process.env.NOTIFICATIONS_PROCESS_INTERVAL_MS = '0';
// The email adapter is development-only; `||=` so a local .env without the new key still works.
process.env.NOTIFICATIONS_EMAIL_PROVIDER ||= 'development';
// Incident escalation is triggered explicitly; any assigned trip counts as late on the board.
process.env.INCIDENT_ESCALATION_CHECK_SECONDS = '0';
process.env.ESCALATION_LATE_ARRIVAL_MINUTES = '0';
// Two-step verification: a fixed test-only key; MFA stays off unless a suite turns it on (mfa.e2e-spec.ts).
// `||=`, not `??=`: CI copies .env.example, where MFA_ENCRYPTION_KEY is present but empty.
process.env.MFA_ENCRYPTION_KEY ||= 'dGVzdC1vbmx5LW1mYS1lbmNyeXB0aW9uLWtleS0zMmI=';
process.env.MFA_ENFORCED ??= 'false';

// Safety net: the suite runs and reverts migrations, so it must never point at
// a non-test database.
if (!process.env.DATABASE_NAME.endsWith('_test')) {
  throw new Error(
    `Refusing to run e2e tests against "${process.env.DATABASE_NAME}": database name must end in "_test".`,
  );
}
