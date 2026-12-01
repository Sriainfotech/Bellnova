/**
 * Fails when the web app calls a backend endpoint whose OpenAPI operation has no response schema.
 *
 * Why: the typed client is generated from docs/api/openapi.json. An endpoint without a documented
 * response would come out untyped, and someone would be tempted to hand-write the type (forbidden).
 * So every `api.GET('/path')`, `api.POST('/path')`... in src/ must point at an operation that
 * documents a 2xx response: a JSON schema, or 204 No Content.
 *
 *   npm run api:coverage
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CALL = /\.(GET|POST|PUT|PATCH|DELETE)\(\s*(['"`])(\/api\/[^'"`]+)\2/g;

/** Finds `client.METHOD('/api/...')` calls in source text. */
export function findCalls(source) {
  const calls = [];
  for (const match of source.matchAll(CALL)) {
    calls.push({ method: match[1].toLowerCase(), path: match[3] });
  }
  return calls;
}

/** The documented 2xx response of an operation, or null. */
function successResponse(operation) {
  for (const [status, response] of Object.entries(operation.responses ?? {})) {
    if (!status.startsWith('2')) continue;
    if (status === '204') return { status, schema: 'no-content' };
    const schema = response?.content?.['application/json']?.schema;
    if (schema) return { status, schema };
  }
  return null;
}

/** Returns one problem string per call that has no documented response schema. */
export function checkCoverage(spec, calls) {
  const problems = [];
  for (const { method, path: route } of calls) {
    const operation = spec.paths?.[route]?.[method];
    if (!operation) {
      problems.push(`${method.toUpperCase()} ${route}: not in the OpenAPI contract`);
    } else if (!successResponse(operation)) {
      problems.push(
        `${method.toUpperCase()} ${route}: no 2xx response schema (add @ApiOkResponse to the backend endpoint and re-export the contract)`,
      );
    }
  }
  return problems;
}

function* sourceFiles(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* sourceFiles(full);
    else if (
      /\.(ts|tsx)$/.test(name) &&
      !/\.(test|spec)\.tsx?$/.test(name) &&
      name !== 'schema.d.ts'
    ) {
      yield full;
    }
  }
}

function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const spec = JSON.parse(readFileSync(`${root}/../../docs/api/openapi.json`, 'utf8'));
  const calls = [];
  for (const file of sourceFiles(`${root}/src`)) {
    for (const call of findCalls(readFileSync(file, 'utf8'))) {
      calls.push({ ...call, file: path.relative(root, file) });
    }
  }
  const problems = checkCoverage(spec, calls);
  if (problems.length > 0) {
    console.error('API calls without a documented response schema:\n  ' + problems.join('\n  '));
    process.exit(1);
  }
  const unique = new Set(calls.map((c) => `${c.method} ${c.path}`));
  console.log(`All ${unique.size} backend endpoints the web app calls have a response schema.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
