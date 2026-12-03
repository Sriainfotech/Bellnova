/**
 * Test support: lets automated browser tests sign in with an authenticator code more than once per
 * 30-second window. The server refuses to accept the same time step twice (replay protection); this
 * script sets the stored "last used step" back to 0 in the LOCAL development/test database, as if time
 * had passed. It never changes secrets, backup codes or enrolment state, and refuses to run unless
 * NODE_ENV is development/test and the database host is local.
 *
 *   npm run test-support:rewind-mfa
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

function loadDotEnv() {
  try {
    const text = readFileSync(fileURLToPath(new URL('../.env', import.meta.url)), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
    }
  } catch {
    // No .env: rely on the process environment.
  }
}

loadDotEnv();

const env = process.env.NODE_ENV ?? 'development';
const host = process.env.DATABASE_HOST ?? 'localhost';
if (!['development', 'test'].includes(env)) {
  console.error(`Refusing to rewind two-step counters when NODE_ENV=${env}`);
  process.exit(1);
}
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  console.error(`Refusing to rewind two-step counters on non-local database host "${host}"`);
  process.exit(1);
}

const client = new pg.Client({
  host,
  port: Number(process.env.DATABASE_PORT ?? 5432),
  database: process.env.DATABASE_NAME,
  user: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASSWORD,
});

try {
  await client.connect();
  const result = await client.query('UPDATE user_mfa SET last_used_step = 0');
  console.log(`Rewound ${result.rowCount} two-step counter(s).`);
} catch (error) {
  console.error(`Could not rewind: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
