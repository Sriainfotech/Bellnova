/**
 * Fails when src/api/schema.d.ts is out of date with docs/api/openapi.json, so the typed client can
 * never silently drift from the backend contract. Run `npm run api:generate` to fix.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const committed = readFileSync(`${root}/src/api/schema.d.ts`, 'utf8');

execFileSync(
  process.execPath,
  [
    `${root}/node_modules/openapi-typescript/bin/cli.js`,
    `${root}/../../docs/api/openapi.json`,
    '-o',
    `${root}/.tmp-schema.d.ts`,
  ],
  { stdio: 'ignore' },
);
const fresh = readFileSync(`${root}/.tmp-schema.d.ts`, 'utf8');
rmSync(`${root}/.tmp-schema.d.ts`);

if (fresh !== committed) {
  console.error('src/api/schema.d.ts is out of date. Run: npm run api:generate');
  process.exit(1);
}
console.log('API types match docs/api/openapi.json');
