/**
 * Test support: writes a sample gateway settlement file (docs/api/GATEWAY_SETTLEMENT_FILE_FORMAT.md) built from
 * the demo payments in the LOCAL development/test database, so the browser tests (GP-9) and a person trying
 * F-08 have a file whose references really exist. It only reads. It refuses to run unless NODE_ENV is
 * development/test and the database host is local.
 *
 * Rows written (each is one of the things F-08 has to handle):
 *   - the first captured gateway payment, with its exact amount           -> matches
 *   - the second captured gateway payment, with 10.00 added to its amount -> AMOUNT_MISMATCH
 *   - the first failed gateway payment, with its amount                   -> NOT_CAPTURED
 *   - a reference this system has never seen                              -> UNKNOWN_REFERENCE
 * References are unique per run so the file can be imported once per database.
 *
 *   node scripts/demo-gateway-file.mjs <output.csv>
 */
import { readFileSync, writeFileSync } from 'node:fs';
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

const output = process.argv[2];
if (!output) {
  console.error('Usage: node scripts/demo-gateway-file.mjs <output.csv>');
  process.exit(1);
}
const env = process.env.NODE_ENV ?? 'development';
const host = process.env.DATABASE_HOST ?? 'localhost';
if (!['development', 'test'].includes(env)) {
  console.error(`Refusing to read demo payments when NODE_ENV=${env}`);
  process.exit(1);
}
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  console.error(`Refusing to read demo payments on non-local database host "${host}"`);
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
  const pick = async (status, offset) =>
    (
      await client.query(
        `SELECT provider_reference, amount_paise::text AS amount_paise FROM payments
          WHERE method = 'GATEWAY' AND status = $1 AND provider_reference LIKE 'pay_demo_%'
          ORDER BY created_at, id OFFSET $2 LIMIT 1`,
        [status, offset],
      )
    ).rows[0];
  const settledOn = new Date().toISOString().slice(0, 10);
  const rows = [];
  const matched = await pick('SUCCEEDED', 0);
  const mismatched = await pick('SUCCEEDED', 1);
  const failed = await pick('FAILED', 0);
  if (matched) rows.push([matched.provider_reference, matched.amount_paise]);
  if (mismatched)
    rows.push([mismatched.provider_reference, Number(mismatched.amount_paise) + 1000]);
  if (failed) rows.push([failed.provider_reference, failed.amount_paise]);
  rows.push([`gw_unknown_${Date.now().toString(36)}`, 123400]);
  const lines = [
    'provider_reference,amount_paise,settled_on',
    ...rows.map((r) => `${r[0]},${r[1]},${settledOn}`),
  ];
  writeFileSync(output, `${lines.join('\r\n')}\r\n`);
  console.log(`Wrote ${rows.length} rows to ${output}`);
} catch (error) {
  console.error(`Could not write the file: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
