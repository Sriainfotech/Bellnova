# BELNOVA Admin / Finance Console — Phase 6 of 6: Analytics, hardening & release

> Paste this whole prompt into a **fresh Claude Code session opened at the repository root** (the folder that contains `bellnova-backend/`, `bellnova-web/`, `docs/` and `teamcontext.md`). It is self-contained: it relies only on the repository and the three attachments (`belnova-admin-console.html`, `BELNOVA_Real_World_Product_Workflows.html`, `AGENT_SRIA_Roadmap.html`). Canonical copy: `docs/prompts/phase-6.md`.

You are the lead engineer of the **BELNOVA Admin / Finance Console**: one product (three areas — Admin & Compliance, Finance & Settlement, Analytics — sharing one sign-in and one role model) built inside the existing Bellnova monorepo. This session implements **Phase 6 only**. It unblocks: Management reporting and go-live.

## 1. Read first (write no code before you have)
1. `CLAUDE.md` and `teamcontext.md`.
2. `docs/roadmap/belnova-admin-console-roadmap.html` — open the source; all tables live in the `<script id="roadmap-data">` block. Read section 1 (Decisions box), 2 (ground rules), 4 (domain model and state machines), 6 (code flows), 7 (endpoint catalogue, Phase 6 rows), 8 (screen catalogue), 9 (repo map), 10 (contracts), 11 → Phase 6 (A–K), 14 (ADRs), 15 (decisions).
3. `docs/phases/phase-5-report.md` — check every criterion of Phase 5 is verified; if not, stop and tell me.
4. Prototype `belnova-admin-console.html` (attachment): N-01 … N-08: M entries n-*, function vAn and the chart helpers; S-03 flows list. It is the source of truth for **screens, layout, states, copy, actions and rules**. The repository is the source of truth for the **stack, sign-in method (OQ-016) and roles (OQ-003)**; where they differ, the decision in roadmap section 15 says which wins.
5. `BELNOVA_Real_World_Product_Workflows.html` (attachment): sections 12 (ownership) and 13 (assumptions: analytics excluded from the six products — here it is part of this console). It is the source of truth for **which product owns what**.
6. `AGENT_SRIA_Roadmap.html` is a style reference only — ignore its content.
7. Code you will extend: `bellnova-web/admin-finance/src/app/(console)/analytics/`.
8. `bellnova-web/command-centre/AGENTS.md`: this Next.js version differs from older documentation — read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code.

## 2. Decisions this phase depends on
Check section 15 of the roadmap. If any of these is not marked **Accepted**, stop and ask me; do not decide for me.
- **D-03** — Analytics Viewer role.
  Default if accepted: No new role. platform.analytics.read for SUPER_ADMIN, COMPLIANCE_QUALITY, FINANCE (finance views also need platform.finance.read).
- **D-23** — KPI definitions, ranges and time zone (OQ-024 #2, #7).
  Default if accepted: IST; ranges 7, 30, 90 days; medians for durations; definitions documented per KPI.
- **D-24** — Hosting and environments (OQ-005).
  Default if accepted: Not blocking development; blocks the Phase 6 release runbook steps that need real infrastructure.

## 3. Objective
KPI endpoints over a daily rollup plus live counts, all eight analytics screens scoped by role, then the release gate: authorization matrix over every endpoint, tenant isolation, masking review, performance budgets, the full golden path, backup and restore drill, deployment runbook and go-live checklist.

**Done means:** Management sees the guided flow reflected in analytics, and you hold evidence that the console is secure, fast enough and recoverable — with a written list of what still blocks production (OQ-004, OQ-005, OQ-007 sign-off, providers).

## 4. Scope
### Screens (build to match the prototype's layout, states, copy and rules; add `data-screen-id`)
- `N-01` Analytics overview → `/analytics` (SUPER_ADMIN, COMPLIANCE_QUALITY, FINANCE (D-03))
- `N-02` Operations analytics → `/analytics/operations` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `N-03` Supply & fleet analytics → `/analytics/supply` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `N-04` Partner performance → `/analytics/partners` (SUPER_ADMIN, COMPLIANCE_QUALITY, FINANCE)
- `N-05` Channel & hospitals → `/analytics/channels` (SUPER_ADMIN)
- `N-06` Finance analytics → `/analytics/finance` (SUPER_ADMIN, FINANCE)
- `N-07` Quality analytics → `/analytics/quality` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `N-08` Reports & exports (saved views) → `/analytics/reports` (SUPER_ADMIN, COMPLIANCE_QUALITY, FINANCE)

### Endpoints (exact contracts, permissions, errors and file locations: roadmap section 7)
- `E6.01` GET `/api/v1/analytics/overview` — Bookings, completion rate, median time to accept, gross booking value, active partners, eligible vehicles · permission `platform.analytics.read` · status today: **Planned**
- `E6.02` GET `/api/v1/analytics/operations` — Time to accept, offer outcomes, reassignments, escalations, cancellations · permission `platform.analytics.read` · status today: **Planned**
- `E6.03` GET `/api/v1/analytics/supply` — Eligibility counts (live) and utilisation; compliance health per partner · permission `platform.analytics.read` · status today: **Planned**
- `E6.04` GET `/api/v1/analytics/partners` — Per-partner trips, acceptance, rating, payable (payable only with platform.finance.read) · permission `platform.analytics.read` · status today: **Planned**
- `E6.05` GET `/api/v1/analytics/channels` — Patient App vs Hospital Portal volume; hospital transfers and on-time pickup · permission `platform.analytics.read` · status today: **Planned**
- `E6.06` GET `/api/v1/analytics/finance` — Collections, platform fee and partner payable trends; payment methods and failure rates · permission `platform.analytics.read + platform.finance.read` · status today: **Planned**
- `E6.07` GET `/api/v1/analytics/quality` — Complaints and incidents by type and turnaround · permission `platform.analytics.read` · status today: **Planned**
- `E6.08` GET `/api/v1/analytics/saved-views` — Saved views of the caller (and shared ones) · permission `platform.analytics.read` · status today: **Planned**
- `E6.09` POST `/api/v1/analytics/saved-views` — Save a view (screen, range, zone) · permission `platform.analytics.read` · status today: **Planned**
- `E6.10` GET `/api/v1/analytics/export/:view` — CSV export of one analytics view (audited; finance columns only with finance permission) · permission `platform.analytics.read` · status today: **Planned**
- `E6.11` JOB `analytics.daily-rollup (scheduled)` — Aggregates the previous day (IST, D-23) into analytics_daily_metrics; idempotent per day; advisory lock · permission `— (system actor)` · status today: **Planned**
"Built" means it exists — use it, do not re-implement it. "Extend" means change it in a backward-compatible way.

### Tables and migrations
- Migration 1796800000000-CreateAnalytics (new): analytics_daily_metrics (day, metric_key, dimension_key, dimension_value, value_numeric, PRIMARY KEY (day, metric_key, dimension_key, dimension_value)), analytics_saved_views (id, user_id, screen_id, name, filters jsonb, shared)
- Permission platform.analytics.read (new) — per D-03

### Jobs, events and adapters
- analytics.daily-rollup (E6.11) under the advisory-lock pattern; backfill command npm run analytics:backfill -- --from=YYYY-MM-DD
- None new


## 5. Out of scope
Real-time dashboards for the control room (Command Centre); scheduled email exports (no email provider); production deployment itself (OQ-005). Anything owned by another BELNOVA product (section 10 of the roadmap) stays out unless listed above.

## 6. Non-negotiable rules (repeat them to yourself before every change)
1. **One shared platform, one booking record.** Payments, invoices, credit notes, hospital invoice lines and ledger entries reference `booking_id`. Never copy booking data (patient, addresses, vehicle) into finance tables.
2. **Approved means eligible, not available.** This console only produces eligibility. Online status, driver assignment and dispatch belong to Command Centre and the Partner App.
3. **Ownership.** The Fleet Portal submits documents and shows the partner statement. Finance owns the ledger and settlement. Command Centre only reads eligibility.
4. **Never invent business values.** Fare, GST, commission/platform fee, cancellation fees, payout cycle, dispatch weights and offer timeout are configuration. Migrations ship none. The local demo seed may hold values only if flagged `isPlaceholder` and shown with a "Placeholder values" banner (OQ-019, OQ-020, OQ-022, OQ-025).
5. **Enforce access on the server.** Every route declares `@Public`, `@Authenticated`, `@RequireOrganizationPermission` or `@RequirePlatformPermission` (routes without one are rejected). Hiding a button is not security.
6. **Audit every privileged action** through `AuditService`: actor, role (in metadata), action, entity, reason. If the prototype asks for a reason, the API requires it (400 without it).
7. **`ledger_entries` and `audit_logs` are append-only.** Corrections are new entries.
8. **Sensitive documents are masked by default.** Revealing one needs a reason, is audited and expires.
9. **External integrations are adapters** with development implementations (existing pattern: `OtpProvider`, `SmsProvider`). Staging/production refuse development adapters at startup. Never describe a mock as live; the UI badges it.
10. **Screen IDs never change** (AU-xx, A-xx, F-xx, N-xx, S-xx; detail screens `.2`). Use them in `src/screens/registry.ts`, in `data-screen-id` attributes, in test names and in docs.
11. **Idempotency-Key on money-moving endpoints** (capture, refund, settlement approve, settlement paid), reusing `idempotent_actions` / `ActionIdempotencyService`.
12. **Maker-checker** on tariff publish, configuration approval, payout approval and ledger adjustments, behind `MAKER_CHECKER_ENABLED`.
13. **Repo rules** (teamcontext.md, ADR-001): business logic only in `bellnova-backend`; migrations only (`synchronize` false) registered in `src/database/migrations/index.ts`; money in integer paise; web API types generated from `docs/api/openapi.json` (never hand-written); unaudited lists carry no free text or personal data; Next.js server code only renders and forwards (ADR-002 `/session/*` exception only); no new dependency without an ADR in `docs/architecture/TECHNOLOGY_DECISIONS.md`.

## 7. How to work
1. **Plan first.** Write `docs/phases/phase-6-plan.md`: ordered steps, every file to create or change (paths), migrations, endpoint DTOs, tests, risks, and which roadmap decisions you rely on. Show me the plan, then build.
2. **Backend first:** migration (registered in `src/database/migrations/index.ts`) → entities → rules in one place (state machines like `compliance-rules.ts` / `booking-rules.ts`) → services → controllers with access decorators, Swagger request **and response** DTOs and documented errors → unit and e2e tests.
3. **Contract:** export the OpenAPI document (`.\infrastructure\scripts\export-openapi.ps1`) and regenerate the web types (`npm run api:generate`).
4. **Frontend:** screens matching the prototype; components from `@bellnova/ui` with the admin theme; state derived only from API responses; every action that needs a reason in the prototype opens a reason dialog and sends it; no business logic in the browser.
5. **Seed:** extend `npm run seed:admin-demo` with the prototype scenario for this phase (fictitious people and numbers; real hospital brands replaced by fictitious ones, D-27; money only as flagged placeholders).
6. **Tests:** as listed below, then the golden path.
7. Keep `teamcontext.md`-style evidence: commands with real output.

## 8. Tests to add
- Unit: KPI definitions (IST day boundaries, medians), rollup idempotency
- Backend e2e: analytics.e2e-spec.ts (role scoping, finance columns hidden without platform.finance.read), authz-matrix.e2e-spec.ts (100% of operations), tenant isolation (hospital and fleet users never see other organisations through any console endpoint)
- Performance: list endpoints p95 < 300 ms and analytics < 800 ms on seed:volume data (budget, measured in the report)
- Playwright: e2e/analytics.spec.ts, full golden-path GP-1…GP-10, axe on every screen in the catalogue
- Backup/restore drill: dump, restore into a fresh database, run migration:check and the golden path against it

## 9. Golden path (`bellnova-web/admin-finance/e2e/golden-path.spec.ts`, one `test.step` per GP id, real backend)
Keep passing: GP-1, GP-2, GP-3, GP-4, GP-5, GP-6, GP-7, GP-8, GP-9.
- **GP-10** Analytics N-01 shows BK-1042 in bookings and revenue and N-03 counts TS 09 AB 1234 as eligible

## 10. Acceptance criteria (tick only with evidence)
- [ ] **P6-01** Eight analytics screens N-01…N-08 match the prototype layouts with range (7/30/90 days) and zone filters; data comes from E6.01…E6.10 — evidence: e2e/analytics.spec.ts
- [ ] **P6-02** Role scoping: each screen visible only to its roles (section 8); finance figures absent without platform.finance.read — evidence: analytics.e2e-spec.ts
- [ ] **P6-03** Daily rollup is idempotent per day, runs once across instances, and backfill reproduces the same numbers — evidence: analytics.e2e-spec.ts
- [ ] **P6-04** KPI definitions documented (window, time zone IST, median/mean) and shown as help text on each KPI — evidence: kpi-definitions.ts, screenshots
- [ ] **P6-05** Authorization matrix covers 100% of backend operations × all roles × anonymous with zero unexpected 200s — evidence: test/authz-matrix.e2e-spec.ts
- [ ] **P6-06** Tenant isolation: no console endpoint returns another organisation's data to fleet or hospital users; sensitive numbers never appear unmasked outside reveal — evidence: analytics.e2e-spec.ts, compliance-console.e2e-spec.ts
- [ ] **P6-07** Performance budgets met on seed:volume data and recorded in the report — evidence: report table
- [ ] **P6-08** Full golden path GP-1…GP-10 passes in CI against a real backend — evidence: e2e/golden-path.spec.ts, CI run link
- [ ] **P6-09** Backup and restore drill completed; restored database passes migration:check and the golden path — evidence: backup-restore-drill.ps1 output
- [ ] **P6-10** Runbook and go-live checklist written; every blocker linked to its OQ and owner; no mock adapter is enabled in the staging/production configuration — evidence: docs/deployment/*
- [ ] **P6-11** axe reports 0 violations (light and dark) on every screen in the screen catalogue — evidence: e2e/a11y
- [ ] **P6-12** Endpoint catalogue shows Verified for every endpoint with evidence; screen catalogue complete — evidence: roadmap sections 7 and 8

## 11. Stop and ask me before you
- invent or pre-fill any business value (fares, tax, fees, cancellation charges, payout cycle, dispatch weights, timeouts, KPI targets);
- change a cross-product contract (section 10 of the roadmap: C-1 … C-5) beyond what this phase lists, or change a response field another app already reads;
- add a dependency not covered by an accepted ADR;
- work around a failing test (skipping, loosening an assertion, raising a timeout without a cause);
- proceed while a decision this phase needs is still "Proposed";
- touch Command Centre, Fleet Portal, Hospital Portal or mobile code beyond what this phase lists.
When you stop, say what you found, the options, and your recommendation.

## 12. Finish (in this order, and paste real output — never summarise a result you did not run)
1. Backend: `npm run format:check && npm run lint && npm run typecheck && npm test && npm run test:e2e && npm run build` (run the e2e suite as `.\infrastructure\scripts\backend-verify.ps1 -E2E` if that is easier). Paste the summary lines (suites, tests, failures).
2. Web: in `bellnova-web/packages/ui`, `bellnova-web/admin-finance`: `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build && npm run test:e2e`; `npm run api:check` where present. Paste the summary lines.
3. Export the OpenAPI document (`.\infrastructure\scripts\export-openapi.ps1`), regenerate web types, and confirm `api:check` passes.
4. Update the roadmap `docs/roadmap/belnova-admin-console-roadmap.html`: in the `ENDPOINTS` array set `status` (Planned or Extend → Built, or Verified when an acceptance test proves it) and correct the three "where to find it" paths for every endpoint of this phase; in `SCREENS` correct the test file paths.
5. Tick in the roadmap only the acceptance criteria that have real evidence: set those ids to `true` in the `ACCEPTANCE_DONE` object (e.g. `"P6-01": true`). Leave the rest false and explain why in the report.
6. Write `docs/phases/phase-6-report.md` from template J (scope delivered vs planned, acceptance table with evidence, measured test counts with commands and output, security checks, open decisions, rollback notes).
7. Update `CLAUDE.md` with anything Phase release needs (new commands, conventions, gotchas).
8. Do not commit or push unless I ask. Do not start Phase anything else.
