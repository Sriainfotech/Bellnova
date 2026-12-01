/**
 * Clears the sign-in rate-limit counters (per-number cooldown and hourly cap) in the LOCAL
 * development/test Redis so automated browser tests can sign in repeatedly WITHOUT relaxing the
 * real limits. It refuses to run against anything but a local Redis in development/test.
 *
 *   npm run test-support:reset-otp
 *
 * It only deletes keys matching otp:cooldown:* and otp:hourly:*; challenges and codes are untouched.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Redis from 'ioredis';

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
const host = process.env.REDIS_HOST ?? 'localhost';
if (!['development', 'test'].includes(env)) {
  console.error(`Refusing to reset sign-in counters when NODE_ENV=${env}`);
  process.exit(1);
}
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  console.error(`Refusing to reset sign-in counters on non-local Redis host "${host}"`);
  process.exit(1);
}

const redis = new Redis({
  host,
  port: Number(process.env.REDIS_PORT ?? 6379),
  password: process.env.REDIS_PASSWORD || undefined,
  db: Number(process.env.REDIS_DB ?? 0),
  tls: process.env.REDIS_TLS === 'true' ? {} : undefined,
  lazyConnect: true,
  maxRetriesPerRequest: 1,
});

try {
  await redis.connect();
  let removed = 0;
  for (const pattern of ['otp:cooldown:*', 'otp:hourly:*']) {
    const keys = await redis.keys(pattern);
    if (keys.length > 0) removed += await redis.del(...keys);
  }
  console.log(`Reset ${removed} sign-in counter(s).`);
} catch (error) {
  console.error(
    `Could not reset sign-in counters: ${error instanceof Error ? error.message : error}`,
  );
  process.exitCode = 1;
} finally {
  redis.disconnect();
}
