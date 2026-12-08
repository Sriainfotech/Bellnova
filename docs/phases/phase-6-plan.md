# Phase 6 plan: Analytics, hardening and release

Branch `phase-6-analytics-release`, stacked on `phase-5-settlement-reconciliation` (pushed). Prompt: `docs/prompts/phase-6.md`.
Decisions relied on (all **Accepted** in roadmap section 15, checked 2026-12-06): D-03 (no new role; one permission,
`platform.analytics.read`), D-23 (IST, ranges 7/30/90 days, medians for durations, definitions per KPI), D-24 (hosting not
decided: development is not blocked, the runbook steps that need real infrastructure are written as blocked).
Phase 5 report: P5-01 to P5-09 evidenced; **P5-10 is open by the owner's decision** (gap G-01 in
`docs/KNOWN_UNRESOLVED_GAPS.md`); this phase does not reopen it. No new dependency: charts are small inline SVG, CSV reuses
`finance/csv.ts`, the performance check is a plain Node script.

## What exists and is reused

`JobRunner` (advisory lock plus `job_runs`), the expiry-sweep scheduling pattern, `ComplianceService` (live eligibility),
`AuditService`, `finance/csv.ts` (RFC 4180 writer with formula guard), the screen kit (`finance/parts.tsx`), the generated API
client, `seed-volume.ts`, `migration:check`, the e2e support (`create-test-app`, demo staff), the registry and its roadmap test.

## Design (decisions logged as P6-D1 …)

| ID | Decision |
|---|---|
| P6-D1 | One permission, `platform.analytics.read`, granted by migration to SUPER_ADMIN, COMPLIANCE_QUALITY and FINANCE (D-03). The **screen/role scope** is enforced on the server by one table in `analytics-rules.ts` (view → allowed platform roles, plus extra permissions): overview, partners, reports → all three; operations, supply, quality → SUPER_ADMIN, COMPLIANCE_QUALITY; channels → SUPER_ADMIN; finance → SUPER_ADMIN, FINANCE and `platform.finance.read`. A caller outside the view gets 403. A new `GET /analytics/access` (E6.12) returns what the caller may open so the UI hides the rest (the browser never decides). |
| P6-D2 | **Day = IST calendar day** (`Asia/Kolkata`, D-23), computed in SQL with `AT TIME ZONE`. A range of `7d`, `30d` or `90d` ends **today** and covers N IST days. Days before today come from `analytics_daily_metrics` (marker metric `rollup.complete` says the day was rolled up); **today and any day not yet rolled up are computed live** by the same SQL and flagged `partial`/`live` in the response, so nothing silently reads as zero. The daily job rolls up yesterday; `npm run analytics:backfill -- --from=YYYY-MM-DD` fills history. Same code computes live and rolled-up values, so a backfill reproduces the numbers. |
| P6-D3 | **Rollup is idempotent per day**: a day is computed in one transaction that deletes that day's rows and inserts the new ones (so a corrected source never leaves stale keys), under the advisory lock of `JobRunner` (`analytics.daily-rollup`). A second instance records SKIPPED. The scheduler is a timer like the expiry sweep (`ANALYTICS_ROLLUP_INTERVAL_MINUTES`, 0 disables, default 60; each tick rolls any missing complete day from the oldest of the last 7 days to yesterday). No business value is involved. |
| P6-D4 | **Medians** (D-23) are stored per day (`*.median_seconds` plus its sample count). A range median is the **count-weighted median of the daily medians**, which is an approximation and is documented as such in the KPI help text and `kpi-definitions.ts`; it is not a true median of all trips. |
| P6-D5 | **The zone filter cannot filter yet.** `service_zones` has a name and a status but no boundary, and bookings carry no zone, so nothing links a trip to a zone. Inventing a mapping would be inventing a business rule. `?zone=<id>` is accepted and validated (unknown id → 400, retired zone allowed) but the response says `zone: {id, name, applied: false, note}` and the screens show "Zones have no boundaries yet, so these figures cover all areas." Recorded as gap G-12. |
| P6-D6 | **No target is invented.** Hospital "on-time pickup" needs an SLA target nobody has signed off (the prototype title says "targets pending sign-off"). N-05 shows the median minutes from acceptance to arrival and `onTimePercent: null` with the reason; no threshold is stored. Offer timeout and dispatch weights are untouched. |
| P6-D7 | **Money in analytics** is integer paise from `invoices.total_paise` (gross booking value, by invoice issue day), succeeded `payments` (collections, by payment day) and `ledger_entries` (`PLATFORM_REVENUE` and `PARTNER_PAYABLE`, by entry day). Callers without `platform.finance.read` get the overview with the money fields **absent** (not zero) and the partner table without the payable column; `/analytics/finance` answers 403. Exports follow the same rule. |
| P6-D8 | **No personal or booking data enters analytics.** Rollup rows hold counts, medians and money by category, channel, status code, method, organisation id or hospital id only. Partner and hospital names are read at response time from `organizations`. Quality views show category and turnaround, never complaint text. |
| P6-D9 | Saved views (E6.08/E6.09) store `{screenId, name, filters:{range, zone}, shared}`; a view can only be saved for a screen the caller may open (400/403), `name` is 1–80 characters, at most 50 per person; shared views are readable by the others who may open that screen. "Scheduled exports" are **not built** (no email provider, out of scope) and N-08 says so. Saving writes an audit row `analytics.view_saved` (no reason needed: not privileged). |
| P6-D10 | Export (E6.10) `GET /analytics/export/:view?range&zone` returns `text/csv` using the shared RFC 4180 writer with the formula guard; every export writes `analytics.exported` (view, range, row count). Finance columns appear only with `platform.finance.read`. `:view` is one of the seven view keys; unknown → 404. |
| P6-D11 | **Authorization matrix** (`test/authz-matrix.e2e-spec.ts`) enumerates **every route in the running application** through Nest's `DiscoveryService` (not a hand-kept list), reads each route's declared policy, and calls it as anonymous and as one user per role. Denied principals must get exactly 401 (anonymous) or 403 (signed in); allowed principals must not get 401/403. The test also fails if any route has no policy and if the count of operations differs from the OpenAPI document. |
| P6-D12 | **Performance** is measured by `scripts/perf-budget.mjs` against a running backend with `seed:volume` data plus a one-off synthetic history (about 20,000 completed bookings, offers, payments and ledger rows inserted by SQL in a `*_test` or `*_perf` database only) because `seed:volume` creates only about 500 active bookings. Budgets from the prompt: list endpoints p95 < 300 ms, analytics p95 < 800 ms. Results go into the report; a miss is reported, not hidden. |
| P6-D13 | GP-10 lives in `e2e/analytics.spec.ts` (like GP-6 to GP-9 live next to their screens), and a short section in `golden-path.spec.ts` is not duplicated. The prompt names BK-1042 and TS 09 AB 1234 from the prototype; the seed uses its own fictitious references, so GP-10 asserts the booking and the eligible vehicle the demo seed actually creates. |
| P6-D14 | Backup and restore drill: `infrastructure/scripts/backup-restore-drill.ps1` dumps a database with `pg_dump` inside the Postgres container, restores it into a fresh `*_drill` database, runs `migration:check`, starts a backend on it and runs the golden-path specs. Local Docker only: it proves the **procedure and the schema**, not the production backup tooling (hosting is undecided, D-24/OQ-005). |
| P6-D15 | Deployment documents (`docs/deployment/RUNBOOK.md`, `GO_LIVE_CHECKLIST.md`) separate what was **run** (migrations, config checks, the staging refusal of development adapters, the drill) from what is **blocked** (real infrastructure, SMS and payment providers, bank, MFA policy), each blocker linked to its OQ and owner. A test starts the app with `NODE_ENV=production` and each development adapter enabled and expects startup to refuse, as evidence for "no mock adapter in staging/production". |

## Ordered steps

1. **Migration** `1796800000000-CreateAnalytics`: `analytics_daily_metrics`, `analytics_saved_views`, permission and three role grants; `down()` removes them. Registered in `migrations/index.ts`. No value inserted.
2. **Rules** `modules/analytics/analytics-rules.ts` (+ spec): ranges, IST day arithmetic, view access table, weighted median, CSV column sets; `kpi-definitions.ts` (one definition per KPI: window, time zone, median or mean, source) used for help text and the docs.
3. **Rollup** `rollup.service.ts` (`computeDay(day)` → rows, `rollupDay(day)` transactional replace, `rollupMissing()`), `rollup.job.ts` (timer + `JobRunner`), CLI `src/cli/analytics-backfill.ts`, env `ANALYTICS_ROLLUP_INTERVAL_MINUTES` (validation, `.env.example`). Unit spec for IST boundaries and idempotency; e2e for lock, idempotency and backfill equality.
4. **Services/controllers** `analytics.service.ts` (range assembly: stored days + live days, role/finance shaping), `saved-views.service.ts`, `analytics.controller.ts` (E6.01 to E6.10, E6.12) with Swagger request and response DTOs (`dto/analytics.dto.ts`, unique class names), access decorators and documented errors; module registered in `app.module.ts`.
5. **Tests (backend)**: `analytics.e2e-spec.ts` (role scoping per view, finance fields absent, IST boundary with bookings at 18:29 and 18:31 UTC, rollup equals live, saved views, export audited, zone note), `authz-matrix.e2e-spec.ts`, tenant isolation block (hospital and fleet users against the other organisation through console endpoints), masking check (document numbers never unmasked outside reveal, extending `compliance-console.e2e-spec.ts`), startup refusal test.
6. **Seed** `seed-admin-demo` extension (`seed-analytics-demo.ts`): fictitious completed, cancelled and offered bookings spread over the last 40 IST days with offers, a rating, a complaint and an incident, through direct SQL like `seed:volume`; money only as flagged placeholders. Re-runnable.
7. **Contract**: build, export `docs/api/openapi.json`, `npm run api:generate` in both web apps, `api:check`.
8. **Web** (`admin-finance/src/analytics/`): `analytics-layout` (filters: range and zone select, partial-day and zone notes, Copy/Download CSV, "Save this view"), `charts.tsx` (inline SVG `TrendChart` and `Bars`, with a text table fallback for accessibility), screens N-01…N-08, pages under `app/(console)/analytics/**`, registry `built: true`, vitest tests. KPI help text from the API's `definition` field (the browser holds no definitions).
9. **Browser**: `e2e/analytics.spec.ts` (N-01 to N-08 by role, finance hidden for COMPLIANCE_QUALITY, GP-10, save and export), axe light and dark on every built screen (extend `a11y.spec.ts` with an "analytics" group and a test that every built registry screen is covered).
10. **Release gate**: `scripts/perf-budget.mjs`, `backup-restore-drill.ps1`, `docs/deployment/RUNBOOK.md` and `GO_LIVE_CHECKLIST.md`, `docs/security/RELEASE_SECURITY_REVIEW.md` (matrix result, masking review, tenant isolation), full runs.
11. **Finish** as section 12 of the prompt: roadmap (E6.01 to E6.12 rows, SCREENS paths, `ACCEPTANCE_DONE` only with evidence), `docs/phases/phase-6-report.md`, `CLAUDE.md`, `docs/KNOWN_UNRESOLVED_GAPS.md`, decisions appended. No commit unless asked.

## Risks

- **Scope is large.** Each layer is verified (typecheck, unit, e2e) before the next; anything not finished is reported as unmet, not ticked.
- **Rollup SQL cost** on real volume is unknown until the synthetic history is measured (P6-D12).
- **Weighted median** is an approximation (P6-D4); stated on screen.
- **The matrix test can surface real holes** in earlier phases. Those are fixed and recorded in the report (working-style rule), unless a fix changes a cross-product contract, in which case I stop and ask.
- **P6-12** ("Verified for every endpoint") may not be fully evidenced for earlier phases; it is only ticked if it is.
- **Fresh `*_test` database per full Playwright run** (CLAUDE.md); my own ports (3100 and 3103) are used again so a backend I did not start is left alone.

## Out of scope (as in the prompt)

Real-time dashboards, scheduled email exports, production deployment, Command Centre, Fleet Portal, Hospital Portal and mobile.
