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

## Admin / Finance Console (in progress, phases 1 to 6; phases 1, 2, 3 and 4 built)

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
- **Demo data** is fictional (+9199999xxxxx numbers). `seed:admin-demo` is re-runnable and resets demo two-step.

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
- Phase 4 gotchas: Nest swagger schema names are global, so two DTO classes with the same name break the contract
  (rename one); `nullable: true` with an `enum` fails the contract validator (use `type: String`). Pages that call
  `useSearchParams` need a Suspense boundary for `next build`. Heredocs containing `₹` or backticks break the Bash
  tool: write such files with the Write tool or a node script. The dispatcher demo user has no two-step, so use the plain
  sign-in steps for them (see `golden-path.spec.ts`).
