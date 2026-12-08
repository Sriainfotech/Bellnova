# BELNOVA: working rules for Claude Code

Emergency ambulance platform. Monorepo: `bellnova-backend` (NestJS 11, TypeORM, PostgreSQL 17 + PostGIS, Redis,
S3-compatible storage, Socket.IO), `bellnova-web` (Next.js 16 / React 19: `command-centre`, `admin-finance`, shared
`packages/ui` and `packages/web-session`), `bellnova-mobile` (Flutter, not started). Read `README.md`,
`docs/architecture/TECHNOLOGY_DECISIONS.md` and `docs/requirements/OPEN_QUESTIONS.md` before large changes.

## Rules that never bend

1. **All business logic lives in `bellnova-backend`** (ADR-001). Web and mobile show what the API returns and send what
   the person typed. The only server code in a web app is the four `/session/*` token routes (ADR-002, tested).
2. **One booking record** per emergency; eligibility is not availability; every record has one owning organisation.
3. **Never invent business values** (fares, GST, commission, fees, payout cycle, dispatch weights, offer timeout). Use
   a documented placeholder, flag it `PLACEHOLDER` in config, and log it in `docs/decisions-log.md`.
4. **Enforce access on the server** with the access decorators; hiding a button is not security.
5. **Audit every privileged action** with the actor and a reason (`AuditService`, append-only and hash-chained).
6. **Money is integer paise.** Money endpoints require `Idempotency-Key`.
7. **Schema changes are migrations only** (`synchronize` stays off), registered in
   `src/database/migrations/index.ts`.
8. **No new dependency without an ADR** in `docs/architecture/TECHNOLOGY_DECISIONS.md`.
9. **No secrets in git.** `.env` files stay local; `.env.example` holds placeholder names only.
10. **External providers sit behind adapters with development mocks** that staging/production refuse. A mock is always
    labelled as a mock in the UI.

## Commands

Backend (`bellnova-backend`): `npm run start:dev`, `npm run migration:run`, `npm run seed:admin-demo`,
`npm test`, `npm run test:e2e`, `npm run lint`, `npm run typecheck`, `npm run build`.
Web (`bellnova-web/<app>`): `npm run dev`, `npm run format:check`, `npm run lint`, `npm run typecheck`,
`npm run api:check`, `npm test`, `npm run build`, `npm run test:e2e` (real backend, axe checks included).
After an API change: `npm run build` in the backend, export `docs/api/openapi.json` from the running backend, then
`npm run api:generate` in each web app. Local services: `docs/development/SETUP.md`.

## Admin / Finance Console (phases 1 to 6 built; release gates in `docs/deployment/GO_LIVE_CHECKLIST.md`)

Roadmap: `docs/roadmap/belnova-admin-console-roadmap.html`. One prompt per phase: `docs/prompts/phase-N.md`.
Per phase: a plan in `docs/phases/phase-N-plan.md`, a report in `docs/phases/phase-N-report.md`, every decision in
`docs/decisions-log.md`, one branch `phase-N-<name>` stacked on the previous one, one PR to `main`.

- **Screen IDs are fixed** (AU-01…, A-01…, F-01…, N-01…, S-01…). `bellnova-web/admin-finance/src/screens/registry.ts`
  is the list of record; its test checks it against the roadmap.
- **Staff sign in** with a mobile code, then an authenticator code if their role is privileged (ADR-004).
  `MFA_ENFORCED` is false locally and must be true in staging and production.
- **Privileged actions** (role change, suspend, two-step reset, later: approvals, payouts) ask for a reason in the UI
  and the API refuses them without one. Maker-checker sits behind `MAKER_CHECKER_ENABLED` (D-14).
- **Lists** return `{items, page, pageSize, total}` (`docs/api/API_CONVENTIONS.md`).
- **Compliance (phase 2)**: eligibility is not availability. One rule set (`modules/fleet/compliance-rules.ts`) gives
  dispatch its sentences and the console its reason codes; contract C-1 is `docs/api/COMPLIANCE_ELIGIBILITY_CONTRACT.md`.
  Sensitive document numbers are masked (`••••` plus the last four) for everyone and unmasked only by an audited,
  time-limited reveal (`platform.documents.reveal`, `DOCUMENT_REVEAL_MINUTES`, PLACEHOLDER); their files answer 423
  without one. A reviewer who belongs to the organisation gets 403 (conflict of interest). Policy changes apply at
  once; publishing records a numbered, reasoned version (A-07).
- **Operations (phase 3)**: A-03/A-03.2 hospitals (a hospital starts `SETUP_PENDING`; activating needs an active
  HOSPITAL_ADMIN), A-06 expiry and renewals, A-09 configuration, A-10 audit/incidents/complaints, A-11 templates.
  Settings are a fixed list of known keys. A value nobody has signed off is stored as `null` with `is_placeholder`
  and `inEffect:false` (nothing reads it yet). Zones, categories and settings change only through a change request
  (reason and sign-off reference); approval applies it in one transaction. With `MAKER_CHECKER_ENABLED` the proposer
  cannot approve (403); with it off the request is marked `selfDecided`. Scheduled jobs use `JobRunner`
  (`common/jobs`): a session advisory lock, so one instance runs, and a `job_runs` row. Incidents are read-only in the
  console. Test-send goes to the caller only and reports `adapterMode` `mock | live | not_configured`; email stays
  "not configured" until `NOTIFICATIONS_EMAIL_PROVIDER` is set (`development` is refused in staging/production).
  Creating an organisation, saving a template version and activating one all require a `reason` (P3-D21); `reason` is
  optional on add-member (P3-D20). Decisions: `docs/decisions-log.md` P3-D1 to P3-D21.
- **Finance core (phase 4)**: F-01 dashboard, F-02 tariffs, F-03 tax and fees, F-04/F-04.2 payments, F-05 invoices,
  F-06 ledger. A tariff **version** is the plans sharing a `version_label`; lifecycle DRAFT → PENDING_SIGNOFF (submit) →
  APPROVED (sign-off reference + effective date) → ACTIVE (publish, effective date reached; with `MAKER_CHECKER_ENABLED`
  the publisher must not be the creator) → RETIRED. Capture and refund need `Idempotency-Key` (replay answers
  `Idempotent-Replay: true`; a gateway failure is 502 and leaves the payment AUTHORISED); the gateway sits behind
  `PaymentGatewayAdapter` and the development one is refused in staging/production and labelled "Mock payment gateway"
  in the UI. Payments, invoices, credit notes and ledger rows hold `booking_id` and never copy booking data. The ledger is
  append-only: a correction is new balanced entries (debit side CUSTOMER_RECEIVABLE + CASH_AND_BANK, credit side
  PLATFORM_REVENUE + PARTNER_PAYABLE + TAX_PAYABLE), PENDING until a second person approves when maker-checker is on.
  Finance settings (`CANCELLATION_FEE_RULE`) go through `/config/change-requests` but are checked against
  `platform.finance.manage|approve`; A-09 does not list them. No cancellation charge without a signed-off rule. Open:
  a refund does not yet reverse revenue or partner payable (needs the refund policy, OQ-019; Phase 5). Money shown comes
  from the API in paise; the UI turns typed rupees into paise (`finance/labels.ts`). Decisions: P4-D1 to P4-D16.
- **Settlement and reconciliation (phase 5)**: F-07 settlements, F-08 reconciliation, F-09 reports. A cycle is opened
  with `periodStart`, `periodEnd`, `payoutDate` (no default exists) and runs OPEN → CALCULATED → APPROVED → PAID
  (`settlement-rules.ts`). Calculate is idempotent (one DRAFT batch per eligible partner; others listed as `skipped`);
  a suspended partner's batch is held automatically. A held batch keeps status DRAFT, is skipped by cycle approve and
  paid, and is released or handled one by one. Adjustments (signed, reason) are posted as ledger entries only when the
  batch is approved (`SETTLEMENT_ADJUSTMENT`); paid posts `SETTLEMENT_PAYOUT`. Cycle and batch approve and paid need
  `Idempotency-Key`; with `MAKER_CHECKER_ENABLED` the approver must not be the calculator or batch creator (403). The
  bank sits behind `BankPayoutAdapter`; `PAYOUT_PROVIDER` is `none` or `test` (`test` refused in staging/production,
  labelled "Mock bank payout (development)" in the UI); an adapter failure is 502 and changes nothing. E5.12 (Fleet
  Portal statement) is additive only; a suspended organisation's own members get 403. Gateway file (D-22): JSON
  `{fileName, content}` (not multipart), CSV `provider_reference,amount_paise,settled_on`, 1 MB / 5,000 rows,
  SHA-256 unique (409), format in `docs/api/GATEWAY_SETTLEMENT_FILE_FORMAT.md`. Exceptions `UNKNOWN_REFERENCE`,
  `AMOUNT_MISMATCH`, `NOT_CAPTURED`; resolving needs an action and a reason, and `ADJUST_LEDGER` is a normal ledger
  adjustment (PENDING under maker-checker). Not offered on purpose: "record gateway charge as expense" and "refund
  unknown payment". Reports (`gst`, `revenue-by-category`, `partner-payables`, `payment-failures`) are JSON or CSV
  (RFC 4180, formula guard), at most 366 days, and every generation is audited. Dates are checked as real calendar
  days. Open: a refund still does not reverse revenue or partner payable (OQ-019). Decisions: P5-D1 to P5-D16.
- **Analytics and release (phase 6)**: N-01 to N-08 under `/analytics/*`, endpoints E6.01 to E6.12 (E6.12
  `GET /analytics/access` is what the UI uses to decide which screens to offer). Days are IST calendar days (D-23);
  ranges 7d/30d/90d end today. Finished days come from `analytics_daily_metrics`, filled by the daily rollup
  (`JobRunner` key `analytics.daily-rollup`, `ANALYTICS_ROLLUP_INTERVAL_MINUTES`, 0 = off); today and days not yet
  summarised are worked out live by the same SQL and the screens list them. The timer looks back 7 days only: run
  `npm run analytics:backfill -- --from=<date>` for older days, **and before go-live** (with nothing summarised, several
  90-day views take 0.8 to 1.7 s, over the 800 ms budget). Even summarised, overview and supply miss the budget on a
  30,000-booking volume database because the live eligible-vehicle count evaluates every vehicle (G-18, P6-07 not met). Range medians are sample-weighted medians of daily medians (G-14). One permission
  (`platform.analytics.read`) plus a per-view role table (`VIEW_ACCESS` in `analytics-rules.ts`). Money is paise and
  the finance fields are absent, not zero, without `platform.finance.read`. The zone filter is accepted and not applied
  (G-12). No on-time target exists (`onTimePercent: null`, OQ-020 for money rules). No phone, email or complaint text
  in any analytics view or CSV (tested). Saved views and CSV exports are audited (`analytics.view_saved`,
  `analytics.exported`); there are no scheduled exports (G-15).
  Release gates: `test/authz-matrix.e2e-spec.ts` discovers every route from controller metadata, checks 12 personas
  against the role tables and pins the public routes (`EXPECTED_PUBLIC`); `AUTHZ_MATRIX_OUT=<path>` regenerates
  `docs/security/AUTHZ_MATRIX.md`. A new unauthenticated route fails the build until reviewed. Performance:
  `scripts/perf-history.sql` (databases ending `_test` or `_perf` only) then `node scripts/perf-budget.mjs` (lists
  p95 < 300 ms, analytics p95 < 800 ms; budgets from the prompt, not client SLAs). Restore drill:
  `infrastructure/scripts/backup-restore-drill.ps1 -Source <db> [-GoldenPath]` (dump, restore into `<db>_drill`, row
  counts, migrations, audit chain, analytics; `-GoldenPath` runs the full Playwright suite on the copy). The runbook is
  `docs/deployment/RUNBOOK.md`; the security review is `docs/security/RELEASE_SECURITY_REVIEW.md`. `seed:admin-demo`
  now also seeds 35 deterministic days of analytics history (money marked `analytics-demo`, 10% platform share is a
  PLACEHOLDER). Decisions: P6-D1 to P6-D24. New gaps: G-12 to G-19 (including G-17: no dependency vulnerability scan,
  deliberately, because `npm audit` would send the dependency tree to an outside service).
- **Demo data** is fictional (+9199999xxxxx numbers). `seed:admin-demo` is re-runnable and resets demo two-step.

- **Known gaps** are listed in `docs/KNOWN_UNRESOLVED_GAPS.md` (for example G-01: several Phase 5 actions are audited without a reason). Add new ones there; do not hide them in a report.

## Working style

- Plan first, then small logical commits. Fix the cause of a failing test; never skip, delete or weaken one.
- Frontend code stays simple and readable: small components, plain language in the UI, accessible by default
  (every screen passes axe in light and dark).
- Fixing an earlier phase's problem is part of the job: do it and record it in the phase report.
- Hard limits: no deploys, no changes to production data or configuration, no force-push to `main`, no paid services.

## Gotchas

- Audit metadata is JSON-normalised before hashing (`normaliseMetadata`) and must not use keys that look like
  secrets or personal data (otp, code, token, phone, email ...). Apply only the fields a PATCH sent: copying
  `undefined` fields once broke the hash chain.
- E2E databases must end in `_test`. If `bellnova_test` holds an audit row from before that fix, the chain check
  fails for good: use another `*_test` database via `E2E_DATABASE_NAME`, or recreate it.
- Playwright e2e needs the backend started with `MFA_ENFORCED=true` and the demo seed (`seed:admin-demo` also
  seeds the compliance scenario; the global setup runs it). Use `E2E_BASE_URL` and `E2E_API_URL` for non-default ports.

- Playwright e2e also needs `MAKER_CHECKER_ENABLED=true` on the backend (GP-5), and needs a **fresh `*_test` database
  per full run**: a second full run on a used database failed GP-1 and GP-3 in phase 3 (cause not
  pinned down), a fresh one passed. GP-5 expects `compliance.spec.ts` to have run first on the same database;
  `operations.spec.ts` avoids Super Admin 2 because GP-1's recovery test re-enrols their authenticator.
- Web: `DataTable` is a landmark named by its caption. A section heading with the same text fails axe
  (`landmark-unique`); an `aria-label` must contain the button's visible text (`label-content-name-mismatch`).
  In vitest, return one stable `api` object from the mocked `useSession`, or `useResource` refetches forever.
- Jest e2e: `ConfigModule` reads `.env` at import time, so set env flags **before** requiring `create-test-app`.
- TOTP codes can be used once per 30-second step. Tests rewind the step (`npm run test-support:rewind-mfa`, local only).
- Windows: Docker Desktop must be started by hand; use PowerShell or Git Bash, forward slashes in scripts.
- `next build` treats `@bellnova/ui` as a client library: pages that use it need `'use client'`.

- Phase 4 e2e: Jest e2e of finance runs with `DEV_OTP_CODE=246810 OTP_LENGTH=6` and its own `E2E_DATABASE_NAME`
  (create the `*_test` database and `CREATE EXTENSION postgis` first; `--forceExit` is needed). Playwright needs the
  backend on port 3000 (`MFA_ENFORCED=true`, `MAKER_CHECKER_ENABLED=true`, `DEV_OTP_CODE` equal to `E2E_DEV_OTP`) and a
  **fresh `*_test` database per full run**: `finance.spec.ts` consumes the seeded capture, hospital invoice, adjustment
  and cancellation-rule scenarios. Do not edit `.env` to change the OTP: override it in the shell.
- Phase 5 verification: Jest e2e suites share one database, so assert on your own fixtures or a before/after delta, not
  absolute totals. Playwright also needs `PAYOUT_PROVIDER=test` on the backend (set it in the shell, not `.env`) and a
  fresh `*_test` database; `settlement.spec.ts` consumes the seeded captured payment and runs
  `scripts/demo-gateway-file.mjs` (`npm run test-support:demo-gateway-file`, local databases only) to write the gateway
  file it uploads. `next build` inlines `NEXT_PUBLIC_API_BASE_URL`, so build the web app with the port you will use.
  Seeded users have no `display_name`, so names in responses can be null. Helpers that take one stable `api` object
  apply here too (`useResource`).
- Phase 6 verification: the local OTP limit is 5 requests an hour per number (max 50 allowed; cooldown may be 0):
  repeated sign-ins from drills or browser runs give 429, so override `OTP_MAX_REQUESTS_PER_HOUR` and
  `OTP_RESEND_COOLDOWN_SECONDS` in the shell, never in `.env`. Use your own ports (for example 3100/3103) when another
  process holds 3000. Jest authz and analytics suites need `DEV_OTP_CODE=246810 OTP_LENGTH=6 E2E_DATABASE_NAME=<*_test>`
  and `--forceExit`. On Windows, `Start-Process` cannot launch `npx` (a shim): start `node <package>/bin/...` instead.
  A background task's "exit 0" can be the trailing `tail`: read the log. The demo dispatcher has no authenticator.
- Screen help: every console screen needs an entry in `admin-finance/src/screens/guides.ts` (what it is for, who uses it, where its
  data comes from, what to do); `ScreenHeader` shows it and `guides.test.ts` fails without it. Use `EmptyRow` for an empty list: keep the
  original sentence as the title and say why it is empty. Words only: say honestly when the data is created somewhere that is not built
  (Fleet Portal, Hospital Portal, mobile apps).
- Phase 4 gotchas: Nest swagger schema names are global, so two DTO classes with the same name break the contract
  (rename one); `nullable: true` with an `enum` fails the contract validator (use `type: String`). Pages that call
  `useSearchParams` need a Suspense boundary for `next build`. Heredocs containing `₹` or backticks break the Bash
  tool: write such files with the Write tool or a node script. The dispatcher demo user has no two-step, so use the plain
  sign-in steps for them (see `golden-path.spec.ts`).
