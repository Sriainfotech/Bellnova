#!/usr/bin/env node
/**
 * Performance budget check (Phase 6, P6-10). Reads only; run it against a LOCAL backend that has the demo staff
 * (`npm run seed:admin-demo`) and, for a meaningful result, `npm run seed:volume` plus scripts/perf-history.sql.
 *
 *   node scripts/perf-budget.mjs --base=http://localhost:3100 [--runs=30] [--json=out.json]
 *
 * It signs in as the demo Super Admin (the development one-time code, DEV_OTP_CODE), reads the OpenAPI document and
 * measures:
 *   - every list endpoint (GET, no path parameters, no required query, answers {items, page, pageSize, total})
 *     against the list budget, p95 < 300 ms;
 *   - the seven analytics views for 7, 30 and 90 days, p95 < 800 ms.
 * Each endpoint is called a few times to warm up, then `runs` times one after another. It prints a table and exits 1
 * when a budget is exceeded or an endpoint answers with an error.
 *
 * The budgets are the ones the Phase 6 prompt gives; they are not client-signed SLAs (see OQ list in the report).
 */
const arg = (name, fallback) => {
  const found = process.argv.find((a) => a.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : fallback;
};
const base = arg('base', 'http://localhost:3000').replace(/\/$/, '');
const runs = Number(arg('runs', '30'));
const jsonOut = arg('json', '');
const otp = process.env.DEV_OTP_CODE ?? '246810';
const phone = process.env.PERF_PHONE ?? '+919999910001'; // fictitious demo Super Admin
const LIST_BUDGET_MS = 300;
const ANALYTICS_BUDGET_MS = 800;

if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) {
  console.error(`Refusing to measure ${base}: this script is for a local backend only.`);
  process.exit(2);
}

const call = async (path, token) => {
  const started = performance.now();
  const response = await fetch(`${base}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  await response.arrayBuffer();
  return { status: response.status, ms: performance.now() - started };
};

async function signIn() {
  await fetch(`${base}/api/v1/auth/otp/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone }),
  });
  const response = await fetch(`${base}/api/v1/auth/otp/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone, code: otp }),
  });
  const body = await response.json();
  if (!body.accessToken) {
    throw new Error(
      `Could not sign in as the demo Super Admin (${response.status}). Start the backend with MFA_ENFORCED=false ` +
        'and DEV_OTP_CODE set, and run npm run seed:admin-demo first.',
    );
  }
  return body.accessToken;
}

const percentile = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];

async function measure(path, token) {
  for (let i = 0; i < 3; i++) await call(path, token);
  const times = [];
  const statuses = new Set();
  for (let i = 0; i < runs; i++) {
    const { status, ms } = await call(path, token);
    statuses.add(status);
    times.push(ms);
  }
  times.sort((a, b) => a - b);
  return {
    path,
    p50: Math.round(percentile(times, 50)),
    p95: Math.round(percentile(times, 95)),
    max: Math.round(times[times.length - 1]),
    statuses: [...statuses].join(','),
  };
}

function listEndpoints(document) {
  const found = [];
  for (const [path, item] of Object.entries(document.paths)) {
    const get = item.get;
    if (!get || path.includes('{')) continue;
    const required = (get.parameters ?? []).some((p) => p.required === true);
    if (required) continue;
    const schema = get.responses?.['200']?.content?.['application/json']?.schema;
    const resolved = schema?.$ref
      ? document.components.schemas[schema.$ref.split('/').pop()]
      : schema;
    const props = resolved?.properties ?? {};
    if ('items' in props && 'total' in props && 'page' in props) found.push(path);
  }
  return found.sort();
}

const document = await (await fetch(`${base}/api/docs/openapi.json`)).json();
const token = await signIn();
const rows = [];
for (const path of listEndpoints(document)) {
  rows.push({ kind: 'list', budget: LIST_BUDGET_MS, ...(await measure(path, token)) });
}
for (const view of [
  'overview',
  'operations',
  'supply',
  'partners',
  'channels',
  'finance',
  'quality',
]) {
  for (const range of ['7d', '30d', '90d']) {
    rows.push({
      kind: 'analytics',
      budget: ANALYTICS_BUDGET_MS,
      ...(await measure(`/api/v1/analytics/${view}?range=${range}`, token)),
    });
  }
}

const failures = rows.filter((r) => r.p95 >= r.budget || !/^2\d\d(,2\d\d)*$/.test(r.statuses));
const pad = (text, width) => String(text).padEnd(width);
console.log(`Measured ${rows.length} endpoints, ${runs} runs each, against ${base}\n`);
console.log(
  `${pad('endpoint', 56)}${pad('p50', 7)}${pad('p95', 7)}${pad('max', 7)}${pad('budget', 8)}status`,
);
for (const r of rows) {
  const flag = failures.includes(r) ? '  <-- OVER BUDGET OR ERROR' : '';
  console.log(
    `${pad(r.path, 56)}${pad(r.p50, 7)}${pad(r.p95, 7)}${pad(r.max, 7)}${pad(r.budget, 8)}${r.statuses}${flag}`,
  );
}
console.log(
  `\n${failures.length === 0 ? 'All endpoints are inside their budgets.' : `${failures.length} endpoint(s) outside budget or failing.`}`,
);
if (jsonOut) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(
    jsonOut,
    JSON.stringify({ base, runs, rows, failures: failures.map((f) => f.path) }, null, 2),
  );
}
process.exit(failures.length === 0 ? 0 : 1);
