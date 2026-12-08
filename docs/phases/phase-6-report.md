# Phase 6 report: analytics, hardening and release

Date: 2026-12-07. Branch `phase-6-analytics-release`, stacked on `phase-5-settlement-reconciliation`. **Nothing is
committed or pushed**; the work is in the working tree.

Plan: [phase-6-plan.md](phase-6-plan.md). Decisions: `docs/decisions-log.md` P6-D1 to P6-D24. Gaps:
[KNOWN_UNRESOLVED_GAPS.md](../KNOWN_UNRESOLVED_GAPS.md) G-12 to G-19.

## 1. Where this stands

| Question | Answer |
| --- | --- |
| Are the eight analytics screens built and tested? | Yes (N-01 to N-08, E6.01 to E6.12). |
| Do the security and isolation gates pass? | Yes: 226 operations, 12 personas, 0 mismatches. |
| Does the restore drill pass, golden paths included? | Yes, on the run that counts (section 5). |
| Are the performance budgets met? | **No.** Overview, supply and the Phase 2 vehicle list miss (section 4, known gap G-18). |
| Is the platform ready for production? | **No**, and it was never going to be: the client decisions and provider connections in section A of the [go-live checklist](../deployment/GO_LIVE_CHECKLIST.md) are open. |
| Acceptance criteria ticked in the roadmap | 8 of 12 (section 6). Four are left unticked on purpose. |

## 2. What was built

- **Analytics backend** (`src/modules/analytics/`): twelve endpoints. E6.01 to E6.10 are the seven views, saved views and
  the CSV export. E6.11 is the daily rollup job. **E6.12 `GET /analytics/access` was added** (P6-D16): it says which
  screens the caller may open and whether money figures are included, and the console draws its menu from it.
- **Migration** `1796800000000-CreateAnalytics` (rollup table and saved views), registered in the index.
- **Rollup and backfill**: a daily job behind `JobRunner` (one instance at a time, a `job_runs` row), replacing a day in
  one transaction; `npm run analytics:backfill -- --from=YYYY-MM-DD [--to=]`.
- **Console**: eight pages under `/analytics/*`, charts as inline SVG with a text summary and a table view (no chart
  library, rule 8), a filter bar (7, 30, 90 days; zone), KPI help text, CSV download and "Save this view".
- **Demo data**: `seed:admin-demo` now also seeds about five weeks of fictitious bookings so the screens have a trend
  (money marked `analytics-demo`, a 10% platform share that is a PLACEHOLDER).
- **Release gates and documents**: `test/authz-matrix.e2e-spec.ts` and the generated
  [AUTHZ_MATRIX.md](../security/AUTHZ_MATRIX.md); [RELEASE_SECURITY_REVIEW.md](../security/RELEASE_SECURITY_REVIEW.md);
  `scripts/perf-history.sql` and `scripts/perf-budget.mjs`; `infrastructure/scripts/backup-restore-drill.ps1`;
  [RUNBOOK.md](../deployment/RUNBOOK.md); [GO_LIVE_CHECKLIST.md](../deployment/GO_LIVE_CHECKLIST.md).

Rules held: no invented business value (no on-time target exists, so the column says "Not measured"; the zone filter is
accepted but not applied and says so, G-12); money is integer paise and finance figures are absent, not zero, without
finance read; no phone, email or complaint text in any view or CSV; no new dependency; no change to Command Centre, Fleet,
Hospital or mobile code.

### Where the build differs from the plan

| Plan said | What was built |
| --- | --- |
| P6-D11: call every route as anonymous and as one user per role | The real `AuthorizationGuard` is asked for every route and persona, with expectations computed from the role tables; denials are also checked over HTTP (anonymous 401, no role and other tenant 403). Allowed routes are not called over HTTP, because that would change data. |
| P6-D12: about 20,000 synthetic bookings | 30,000 requested, 30,833 bookings present on the volume database. |
| P6-D15: a new test starts the app in production with each development adapter | The existing `env.validation.spec.ts` already covers it; no duplicate test was written. |
| P6-D13: GP-10 asserts BK-1042 style references | GP-10 asserts the references the demo seed creates, as the plan itself said it would. |
| (not in the plan) | E6.12 added; the console registry uses existing permission codes per screen (G-16). |

### Where the screens differ from the prototype

Charts show one series each, where the prototype combines some into one chart, and the layout of the finance and channel
screens differs. The sections and the data are the same. This is why P6-01 is not ticked.

## 3. Verification (real results)

| Check | Result |
| --- | --- |
| Backend `format:check`, `lint`, `typecheck`, `build` | clean |
| Backend unit tests (`npm test`) | 31 suites, **389 passed** |
| Backend e2e (`npm run test:e2e`, fresh database, `--forceExit`) | 21 suites, **470 passed** (includes `analytics.e2e-spec.ts` 32 tests and `authz-matrix.e2e-spec.ts` 11 tests) |
| `packages/ui` format, lint, typecheck, tests | clean, 17 tests passed |
| `admin-finance` format, lint, typecheck, `api:check`, build | clean; API types match `docs/api/openapi.json` |
| `admin-finance` unit tests | 13 files, **128 passed** (includes `analytics.test.tsx`, 20 tests) |
| `command-centre` format, lint, typecheck, `api:check`, build | clean |
| `command-centre` unit tests | 20 files, **133 passed** |
| Playwright, full suite, fresh database | **81 passed**, exit 0 (earlier in the phase). It includes GP-1 to GP-10 and the axe sweep, light and dark |
| Playwright, full suite, on the **restored** copy (section 5) | **81 passed**, exit 0 |

Notes on honesty:

- The fresh-database Playwright run was made before the F-09 locator fix (P6-D24). The restore-drill run is after it and
  is the last full browser run.
- Playwright failed in earlier drill attempts. Those are explained in section 5 and are not hidden.
- One test, F-04.2 refund, failed once under load and passed on rerun (G-19). It was not changed.
- The OpenAPI export and regenerated web types were produced earlier this phase (`api:check` confirms they match).
- A port-3000 process that I did not start holds that port on this machine. I used ports 3100/3103, 3110 and 3201/3203.
- `PAYOUT_PROVIDER=test`, the OTP limits and the other overrides were set in the shell. `.env` was not edited.

## 4. Performance (P6-07: not met)

**What was measured.** `scripts/perf-budget.mjs` signs in as the demo Super Admin and calls every list endpoint (15) and
the seven analytics views at 7, 30 and 90 days (21), after a warm-up, 20 runs each, one after another. Budgets are from the
Phase 6 prompt (lists p95 < 300 ms, analytics p95 < 800 ms), **not client-signed service levels**.

**Data.** A local database with 30,833 bookings over about 90 days (about 330 a day), 27,303 payments and 106 vehicles:
`seed:volume` plus `scripts/perf-history.sql`. The history is synthetic. The list endpoints mostly read seed-sized tables,
not the 30,000 bookings, so their numbers say little about growth. (The payments list is limited to the newest 2,000
bookings, G-04, so it did not regress.)

**Machine.** A Windows development machine, PostgreSQL in Docker Desktop with many other containers on the same Docker
engine, and a backend started with `node dist/main.js`. **Results vary a lot between runs here** (the same endpoint swung
between about 380 ms and 950 ms inside one run), so read these as indicative, not as a benchmark.

Four runs, because the first two were taken before I noticed the volume tables had never been analysed (Postgres had no
statistics after the bulk load, so the planner was guessing; a real deployment's autovacuum does this):

- **A** and **B** are after `ANALYZE`: A with every day summarised, B with the rollup table emptied (the state before the
  backfill).
- **C** and **D** are the same two states, before `ANALYZE`.

**List endpoints, p95 in ms (budget 300). ✗ = over budget.**

| Endpoint | A summarised | B nothing summarised | C summarised, no statistics | D nothing summarised, no statistics |
|---|---|---|---|---|
| `/api/v1/admin/hospitals` | 34 | 31 | 43 | 41 |
| `/api/v1/compliance/crew` | 42 | 37 | 35 | 39 |
| `/api/v1/compliance/partners` | 36 | 32 | 37 | 40 |
| `/api/v1/compliance/vehicles` | 397 ✗ | 264 | 352 ✗ | 376 ✗ |
| `/api/v1/config/change-requests` | 38 | 22 | 33 | 35 |
| `/api/v1/finance/credit-notes` | 30 | 32 | 33 | 28 |
| `/api/v1/finance/hospital-invoices` | 31 | 23 | 35 | 28 |
| `/api/v1/finance/invoices` | 33 | 39 | 38 | 44 |
| `/api/v1/finance/ledger` | 51 | 55 | 59 | 54 |
| `/api/v1/finance/payments` | 31 | 33 | 34 | 40 |
| `/api/v1/finance/reconciliation/exceptions` | 41 | 25 | 38 | 34 |
| `/api/v1/finance/reconciliation/imports` | 36 | 33 | 35 | 22 |
| `/api/v1/finance/settlement-cycles` | 36 | 31 | 35 | 27 |
| `/api/v1/iam/access-requests` | 40 | 17 | 37 | 21 |
| `/api/v1/iam/staff` | 31 | 17 | 36 | 41 |

**Analytics views, p95 in ms (budget 800). ✗ = over budget. Each cell is 7d / 30d / 90d.**

| View | A summarised | B nothing summarised | C summarised, no statistics | D nothing summarised, no statistics |
|---|---|---|---|---|
| overview | 1003 ✗ / 406 / 535 | 491 / 777 / 1139 ✗ | 1050 ✗ / 993 ✗ / 976 ✗ | 877 ✗ / 1336 ✗ / 1099 ✗ |
| operations | 81 / 65 / 97 | 108 / 379 / 810 ✗ | 85 / 83 / 120 | 132 / 386 / 828 ✗ |
| supply | 582 / 1008 ✗ / 992 ✗ | 1059 ✗ / 1291 ✗ / 1697 ✗ | 1077 ✗ / 914 ✗ / 1024 ✗ | 492 / 1035 ✗ / 1799 ✗ |
| partners | 75 / 59 / 53 | 139 / 361 / 790 | 82 / 91 / 127 | 180 / 368 / 794 |
| channels | 64 / 61 / 66 | 120 / 338 / 779 | 90 / 104 / 111 | 133 / 354 / 743 |
| finance | 53 / 53 / 61 | 105 / 330 / 726 | 69 / 97 / 117 | 128 / 368 / 728 |
| quality | 57 / 159 / 117 | 119 / 314 / 729 | 99 / 90 / 105 | 145 / 349 / 737 |

Endpoints over budget, of 36: A 4, B 5, C 7, D 7.

**Reading the tables.**

- Five analytics views (operations, partners, channels, finance, quality) are well inside budget once days are summarised
  (p95 at most 159 ms in A and 127 ms in C). With nothing summarised, the 90-day versions are close to or over 800 ms. So
  **run the backfill before go-live** (runbook, section 4).
- **Overview and supply miss even when summarised**, in every run in at least one range, and the Phase 2 vehicle list misses
  in three of four runs (264 to 397 ms).
- **Cause, from the code and the query log.** Overview and supply call the live eligibility check, which evaluates every
  vehicle with many small queries (about a thousand round trips for one overview request). It is a live count by design,
  so the rollup cannot help. The vehicle list does the same per-vehicle work.
- **JIT.** On the same data, `supply` 30d measured p95 1,091 ms with Postgres JIT on and 488 ms with it off. JIT is a
  hosting setting and is the owner's decision. It did not fix the overview (still bimodal, about 380 ms or 950 ms).
- Diagnosis changes (`ANALYZE`, `jit` on and off, statement logging) were made on the scratch database only and reset
  afterwards.

**Not done, on purpose** (P6-D21): no cache of the eligible-vehicle count (that changes what "live" means), no rewrite of
Phase 2's `vehicleEligibilityDetails` (contract C-1), no `jit` change in code. G-18 says how to close it.

## 5. Backup and restore drill (P6-09)

`infrastructure/scripts/backup-restore-drill.ps1 -Source <database> -GoldenPath` dumps the source (read only) with
`pg_dump` in the Postgres container, restores into `<name>_drill`, compares row counts, runs `migration:check`, starts a
backend on the copy, signs in as a demo Super Admin, requires the **audit hash chain** to verify, reads an analytics view,
then restarts the backend with `MFA_ENFORCED`, `MAKER_CHECKER_ENABLED` and the test payout adapter, builds and serves the
console and runs the full Playwright suite against the restored data.

**The run that counts** (source built for it: migrations plus `seed:admin-demo`, nothing else):

| Step | Result |
| --- | --- |
| Dump | 0.5 s, 417,216 bytes |
| Restore | 1.1 s |
| Row counts (14 tables, including `schema_migrations` 15 = 15) | identical |
| `migration:check` on the copy | "Database schema is up to date." |
| Audit chain on the copy | `{"valid":true,"checked":69,"firstInvalidSequence":null}` |
| Analytics overview on the copy | ok, 6 figures |
| Playwright on the copy | **81 passed**, exit 0 |

**Earlier attempts, and why they failed** (none was a restore fault):

1. A path typo and then `Start-Process` unable to launch the `npx` shim on Windows: script faults, fixed.
2. A 429 on sign-in: the local one-time-code limit (5 an hour per number, counted in Redis) was used up by repeated
   drills. The script now raises it for its own backend only (P6-D22).
3. A run with a source database that a browser run had already used: F-06 (a second person approves the adjustment) found
   nothing to approve, because the seeded adjustment was already approved. That is the fresh-database rule (G-05), not a
   restore fault (P6-D23). The same run also showed the F-09 locator problem (P6-D24) and the one-off refund failure
   (G-19).

**Limits.** This proves the procedure and the schema and data of a local database. It does not prove production backup
tooling, because hosting is undecided (OQ-005). The recovery point and recovery time are **not decided** and none is
claimed. Repeat the drill on the real database from a real backup before go-live.

## 6. Acceptance criteria

Ticked in the roadmap only where the evidence below exists. "Verified" in the roadmap stays the lead's own tick.

| ID | Ticked | Evidence or reason |
| --- | --- | --- |
| P6-01 | **No** | Screens, filters and endpoints exist and are tested (`e2e/analytics.spec.ts`, 9 tests). Two layouts differ from the prototype (section 2), and a layout match is a visual judgement the lead should make. |
| P6-02 | Yes | `analytics.e2e-spec.ts`: 401/403 matrix over every view, per-view role table, finance fields absent without finance read. |
| P6-03 | Yes | `analytics.e2e-spec.ts`: a day is replaced in one transaction, a rerun gives identical rows, two concurrent runs do not both run (advisory lock), backfill reproduces the numbers. |
| P6-04 | Yes | `kpi-definitions.ts` (window, IST, median or mean per figure) shown as help text and covered by `analytics.test.tsx`. No screenshots were taken. |
| P6-05 | Yes | `authz-matrix.e2e-spec.ts`: 226 operations from controller metadata, 12 personas, 0 mismatches, public routes pinned with reasons; [AUTHZ_MATRIX.md](../security/AUTHZ_MATRIX.md). |
| P6-06 | Yes | The matrix tries every organisation route as every other tenant (0 leaks); masking tests in the compliance, fleet, hospital, IAM and analytics suites; GP-10 scans CSVs in the browser. |
| P6-07 | **No** | Budgets missed (section 4, G-18). |
| P6-08 | **No** | The criterion says "in CI". There is no CI run to link, and none was set up in this phase. GP-1 to GP-10 pass locally against a real backend (section 3). |
| P6-09 | Yes | Section 5: restored copy passes `migration:check`, an intact audit chain and the full Playwright suite (81 passed). |
| P6-10 | Yes | Runbook and checklist exist; every blocker names its open question and owner; development adapters are refused in staging and production (`env.validation.spec.ts`). The checklist states the verdict "not ready". |
| P6-11 | Yes | `e2e/a11y.spec.ts`: a sweep driven by the screen registry (every built screen, light and dark), plus the grouped Phase 1 to 5 checks; it passed in both full browser runs. |
| P6-12 | **No** | "Verified" is the lead's tick, one endpoint and screen at a time. |

## 7. Fixes to earlier phases (part of the job)

- F-07 to F-09 accessibility test: now waits for the screen heading before the scan (P6-D20).
- F-09 refusal test: the locator matched the field hint as well as the alert; it now looks inside the alert (P6-D24).
- A misplaced doc comment above `eligibilityFor` that I introduced earlier was corrected.
- Recorded, not changed: earlier screens cite the wrong open question for fares and tax (G-13).

## 8. Known gaps raised or updated

G-12 zone filter cannot filter; G-13 wrong open-question numbers on earlier screens; G-14 range medians are approximate;
G-15 no scheduled exports; G-16 coarse menu permissions; G-17 no dependency vulnerability scan (deliberate: it sends the
dependency list to an outside service); **G-18 performance budgets missed**; G-19 one flaky browser test. G-08 (no scan over
every response) was updated.

## 9. For the project lead

1. **Decide how to treat P6-07.** Either accept the miss for now and schedule G-18, or have the eligibility evaluation
   batched before release. Do not read the go-live checklist as ready: its performance box is unticked.
2. **Decide on P6-08** (CI). Nothing here can produce a CI link.
3. **Run `npm run analytics:backfill` before go-live** and repeat the restore drill on the real database.
4. The blockers in section A of the go-live checklist are decisions only the client can make (providers, hosting, MFA
   policy, money rules, refund policy, retention, on-time targets, recovery point and time).
5. Whether this phase becomes a pull request to `main` is open. Nothing has been committed.
