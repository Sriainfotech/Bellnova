# BELNOVA Admin / Finance Console — Phase 4 of 6: Finance core

> Paste this whole prompt into a **fresh Claude Code session opened at the repository root** (the folder that contains `bellnova-backend/`, `bellnova-web/`, `docs/` and `teamcontext.md`). It is self-contained: it relies only on the repository and the three attachments (`belnova-admin-console.html`, `BELNOVA_Real_World_Product_Workflows.html`, `AGENT_SRIA_Roadmap.html`). Canonical copy: `docs/prompts/phase-4.md`.

You are the lead engineer of the **BELNOVA Admin / Finance Console**: one product (three areas — Admin & Compliance, Finance & Settlement, Analytics — sharing one sign-in and one role model) built inside the existing Bellnova monorepo. This session implements **Phase 4 only**. It unblocks: Patient App payment step.

## 1. Read first (write no code before you have)
1. `CLAUDE.md` and `teamcontext.md`.
2. `docs/roadmap/belnova-admin-console-roadmap.html` — open the source; all tables live in the `<script id="roadmap-data">` block. Read section 1 (Decisions box), 2 (ground rules), 4 (domain model and state machines), 6 (code flows), 7 (endpoint catalogue, Phase 4 rows), 8 (screen catalogue), 9 (repo map), 10 (contracts), 11 → Phase 4 (A–K), 14 (ADRs), 15 (decisions).
3. `docs/phases/phase-3-report.md` — check every criterion of Phase 3 is verified; if not, stop and tell me.
4. Prototype `belnova-admin-console.html` (attachment): F-01 … F-06 (+ F-04 detail): M entries f-dash, f-tariff, f-tax, f-pay, f-inv, f-ledger; functions capture, fare, pubTariff, vPay, payDetail, invDoc, vLedger; actions tar*, pay*, hinv*, ledAdj. It is the source of truth for **screens, layout, states, copy, actions and rules**. The repository is the source of truth for the **stack, sign-in method (OQ-016) and roles (OQ-003)**; where they differ, the decision in roadmap section 15 says which wins.
5. `BELNOVA_Real_World_Product_Workflows.html` (attachment): sections 3 (Admin / Finance, step 6), 7 (Patient App payment), 9 (timeline after completion). It is the source of truth for **which product owns what**.
6. `AGENT_SRIA_Roadmap.html` is a style reference only — ignore its content.
7. Code you will extend: `bellnova-backend/src/modules/billing/tariffs.service.ts, payments.service.ts, billing.service.ts, billing.controller.ts, billing.entities.ts, dto/billing.dto.ts`, `bellnova-backend/src/modules/dispatch/action-idempotency.service.ts`, `bellnova-backend/src/cli/seed-admin-demo.ts`, `bellnova-web/admin-finance/src/app/(console)/finance/page.tsx`.
8. `bellnova-web/command-centre/AGENTS.md`: this Next.js version differs from older documentation — read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code.

## 2. Decisions this phase depends on
Check section 15 of the roadmap. If any of these is not marked **Accepted**, stop and ask me; do not decide for me.
- **D-14** — Maker-checker scope (prototype "to confirm"; OQ-020 #8).
  Default if accepted: Tariff publish, configuration approval, payout approval and ledger adjustments, behind MAKER_CHECKER_ENABLED (true in staging/production).
- **D-16** — Tariff versioning. Prototype: one version covering all categories with sign-off. Repo: per-category plans DRAFT/ACTIVE/RETIRED.
  Default if accepted: Add PENDING_SIGNOFF and APPROVED states, version_label (groups plans), signoff_reference and effective_from.
- **D-17** — Tax and platform fee placement. Prototype: global GST and fee. Repo: tax per tariff plan, fee per partner agreement.
  Default if accepted: Keep the repo model; F-03 shows per-plan tax and per-partner agreements. Global values exist only as flagged placeholders in the local seed.
- **D-18** — Does finance staff "capture" payments, or is capture automatic through gateway webhooks?
  Default if accepted: Gateway webhooks stay the source of truth; staff capture only payments that are authorised but not captured, through PaymentGatewayAdapter (mock).
- **D-19** — Invoice format and numbering; PDF.
  Default if accepted: Keep repo numbering BN/<FY>/<n> (prototype INV-2026-xxxx is illustrative). Printable HTML now; a PDF library needs its own ADR.
- **D-20** — Credit notes and hospital monthly invoices (OQ-020 #6).
  Default if accepted: One credit note per refund or cancellation charge reversal; hospital invoice per period aggregating ON_CREDIT bookings (lines reference booking ids).

## 3. Objective
Versioned tariffs with sign-off and maker-checker publish, tax and fee settings shown with placeholders, payments (capture, retry, cancellation, refund) through a gateway adapter with idempotency, invoices, credit notes, hospital invoices and the ledger with balanced manual adjustments.

**Done means:** Finance can publish a signed-off tariff, capture BK-1042, see the invoice and balanced ledger entries that all reference the booking id, refund with a credit note, and bill a hospital for a period.

## 4. Scope
### Screens (build to match the prototype's layout, states, copy and rules; add `data-screen-id`)
- `F-01` Finance dashboard → `/finance` (SUPER_ADMIN, FINANCE)
- `F-02` Tariffs & pricing (versioned) → `/finance/tariffs` (SUPER_ADMIN, FINANCE)
- `F-03` Tax & platform fee (placeholders until sign-off) → `/finance/tax-and-fees` (SUPER_ADMIN, FINANCE)
- `F-04` Payments (list) → `/finance/payments` (SUPER_ADMIN, FINANCE)
- `F-04.2` Payment detail for one booking → `/finance/payments/[bookingId]` (SUPER_ADMIN, FINANCE)
- `F-05` Invoices (customer, hospital, credit notes) → `/finance/invoices` (SUPER_ADMIN, FINANCE)
- `F-06` Ledger → `/finance/ledger` (SUPER_ADMIN, FINANCE)

### Endpoints (exact contracts, permissions, errors and file locations: roadmap section 7)
- `E4.01` GET `/api/v1/finance/summary` — Collections, awaiting capture, failed, open partner payable, platform fee, reconciliation exceptions, needs-action list · permission `platform.finance.read` · status today: **Planned**
- `E4.02` GET `/api/v1/finance/review-queue` — Completed trips needing a finance decision or awaiting invoice · permission `platform.finance.read` · status today: **Built**
- `E4.03` GET `/api/v1/finance/tariffs` — Tariff plans (Phase 4 adds versionLabel, signoffReference, effectiveFrom, new statuses) · permission `platform.finance.read` · status today: **Extend**
- `E4.04` POST `/api/v1/finance/tariffs` — Create a DRAFT plan (finance enters every value) · permission `platform.finance.manage` · status today: **Extend**
- `E4.05` PUT `/api/v1/finance/tariffs/:id` — Edit a DRAFT plan · permission `platform.finance.manage` · status today: **Built**
- `E4.06` POST `/api/v1/finance/tariffs/:id/submit` — DRAFT → PENDING_SIGNOFF · permission `platform.finance.manage` · status today: **Planned**
- `E4.07` POST `/api/v1/finance/tariffs/:id/signoff` — Record the client's written sign-off (reference + effective date): PENDING_SIGNOFF → APPROVED · permission `platform.finance.approve` · status today: **Planned**
- `E4.08` POST `/api/v1/finance/tariffs/:id/activate` — Publish: requires APPROVED; maker-checker (publisher ≠ creator) when enabled; supersedes the active plan of the same scope · permission `platform.finance.approve` · status today: **Extend**
- `E4.09` POST `/api/v1/finance/tariffs/:id/retire` — Retire (prototype "Superseded") · permission `platform.finance.manage` · status today: **Built**
- `E4.10` POST `/api/v1/finance/tariffs/:id/preview` — Estimate preview for a distance and waiting time using this plan (draft or active) through fare-calculator.ts · permission `platform.finance.read` · status today: **Planned**
- `E4.11` GET `/api/v1/finance/partners/:organizationId/agreements` — Partner agreements (platform fee, settlement cycle) · permission `platform.finance.read` · status today: **Built**
- `E4.12` POST `/api/v1/finance/partners/:organizationId/agreements` — Set a partner agreement (values from signed commercial terms only) · permission `platform.finance.manage` · status today: **Built**
- `E4.13` GET `/api/v1/finance/settings` — Invoice numbering, rounding, cancellation rule, placeholder flags with OQ references (changes go through E3.14) · permission `platform.finance.read` · status today: **Planned**
- `E4.14` GET `/api/v1/finance/payments` — One row per booking with payment state (links to the booking id, never copies it) · permission `platform.finance.read` · status today: **Planned**
- `E4.15` GET `/api/v1/finance/bookings/:bookingId/bill` — Bill: quotes, adjustments, invoice, payments, refunds, ledger · permission `platform.finance.read` · status today: **Built**
- `E4.16` POST `/api/v1/finance/bookings/:bookingId/payments` — Record cash or bank transfer · permission `platform.finance.manage` · status today: **Built**
- `E4.17` POST `/api/v1/finance/bookings/:bookingId/payments/capture` — Capture an authorised gateway payment through PaymentGatewayAdapter (mock until configured). Idempotency-Key required · permission `platform.finance.manage` · status today: **Planned**
- `E4.18` POST `/api/v1/finance/bookings/:bookingId/payments/retry-link` — Send a payment retry link to the payer through the notification adapter · permission `platform.finance.manage` · status today: **Planned**
- `E4.19` POST `/api/v1/finance/bookings/:bookingId/cancellation-charge` — Apply the configured cancellation rule. No rule configured = no charge (OQ-019 #4, OQ-020 #7). Reason required · permission `platform.finance.manage` · status today: **Planned**
- `E4.20` POST `/api/v1/finance/payments/:paymentId/refunds` — Authorised refund. Phase 4 adds Idempotency-Key, gateway refund adapter and a credit note (D-20) · permission `platform.finance.manage` · status today: **Extend**
- `E4.21` POST `/api/v1/payments/webhooks/:provider` — Gateway webhook: signature-verified, processed once per provider event · permission `@Public (signature)` · status today: **Built**
- `E4.22` POST `/api/v1/finance/bookings/:bookingId/invoice` — Issue the invoice for the latest final quote (number BN/<FY>/<n>) · permission `platform.finance.manage` · status today: **Built**
- `E4.23` POST `/api/v1/finance/bookings/:bookingId/adjustments` — Authorised discount, correction, toll or parking (reason required) · permission `platform.finance.manage` · status today: **Built**
- `E4.24` POST `/api/v1/finance/bookings/:bookingId/manual-quote` — Approved manual quotation (FTS §6) · permission `platform.finance.manage` · status today: **Built**
- `E4.25` GET `/api/v1/finance/invoices` — Customer invoices · permission `platform.finance.read` · status today: **Planned**
- `E4.26` GET `/api/v1/finance/invoices/:invoiceId/document` — Printable invoice (HTML; PDF only after an ADR, D-19) · permission `platform.finance.read` · status today: **Planned**
- `E4.27` POST `/api/v1/finance/invoices/:invoiceId/resend` — Resend through the email adapter (development adapter records only) · permission `platform.finance.manage` · status today: **Planned**
- `E4.28` GET `/api/v1/finance/credit-notes` — Credit notes (created by refunds and cancellations) · permission `platform.finance.read` · status today: **Planned**
- `E4.29` GET `/api/v1/finance/hospital-invoices` — Institutional (hospital) invoices by period · permission `platform.finance.read` · status today: **Planned**
- `E4.30` POST `/api/v1/finance/hospital-invoices` — Draft a hospital invoice for a period from ON_CREDIT bookings (each line references a booking id) · permission `platform.finance.manage` · status today: **Planned**
- `E4.31` POST `/api/v1/finance/hospital-invoices/:id/issue` — DRAFT → ISSUED (number allocated) · permission `platform.finance.manage` · status today: **Planned**
- `E4.32` POST `/api/v1/finance/hospital-invoices/:id/payments` — Record the hospital's payment (bank reference): ISSUED → PAID · permission `platform.finance.manage` · status today: **Planned**
- `E4.33` GET `/api/v1/finance/ledger` — Ledger entries with account balances; filters by booking, partner, account · permission `platform.finance.read` · status today: **Planned**
- `E4.34` POST `/api/v1/finance/ledger/adjustments` — Manual adjustment as new balanced entries (reason; maker-checker when enabled). Never edits existing rows · permission `platform.finance.approve` · status today: **Planned**
- `E4.35` EVENT `booking.completed (in)` — Trip-completed event from dispatch (in-process DomainEvents after commit; durable source booking_status_history). Billing computes the final quote · permission `— (internal)` · status today: **Built**
"Built" means it exists — use it, do not re-implement it. "Extend" means change it in a backward-compatible way.

### Tables and migrations
- Migration 1796600000000-ExtendFinanceConsole (new): tariff_plans status check adds PENDING_SIGNOFF, APPROVED; columns version_label, signoff_reference, signed_off_by_user_id, signed_off_at, effective_from; payments status adds AUTHORISED + captured_at; credit_notes (id, number, invoice_id, refund_id null, amount_paise, reason, issued_at); hospital_invoices (id, number null, hospital_organization_id, period_start, period_end, status DRAFT|ISSUED|PAID, total_paise, paid_reference); hospital_invoice_lines (hospital_invoice_id, booking_id, invoice_id, amount_paise); ledger_adjustments (id, reason, created_by, approved_by, created_at) linked from ledger_entries.adjustment_id
- Permission platform.finance.approve (new) — SUPER_ADMIN, FINANCE

### Jobs, events and adapters
- None new; booking.completed (existing) feeds billing.
- PaymentGatewayAdapter (capture, refund) with DevelopmentGatewayAdapter (deterministic references, configurable failure for tests); EmailProvider reused for invoice resend


## 5. Out of scope
Settlement and reconciliation (Phase 5); Patient App payment screens; choosing a gateway; GST rules. Anything owned by another BELNOVA product (section 10 of the roadmap) stays out unless listed above.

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
1. **Plan first.** Write `docs/phases/phase-4-plan.md`: ordered steps, every file to create or change (paths), migrations, endpoint DTOs, tests, risks, and which roadmap decisions you rely on. Show me the plan, then build.
2. **Backend first:** migration (registered in `src/database/migrations/index.ts`) → entities → rules in one place (state machines like `compliance-rules.ts` / `booking-rules.ts`) → services → controllers with access decorators, Swagger request **and response** DTOs and documented errors → unit and e2e tests.
3. **Contract:** export the OpenAPI document (`.\infrastructure\scripts\export-openapi.ps1`) and regenerate the web types (`npm run api:generate`).
4. **Frontend:** screens matching the prototype; components from `@bellnova/ui` with the admin theme; state derived only from API responses; every action that needs a reason in the prototype opens a reason dialog and sends it; no business logic in the browser.
5. **Seed:** extend `npm run seed:admin-demo` with the prototype scenario for this phase (fictitious people and numbers; real hospital brands replaced by fictitious ones, D-27; money only as flagged placeholders).
6. **Tests:** as listed below, then the golden path.
7. Keep `teamcontext.md`-style evidence: commands with real output.

## 8. Tests to add
- Unit: tariff state machine, maker-checker, ledger balancing (sum of a posting = 0 per account rules), credit note numbering
- Backend e2e: finance-console.e2e-spec.ts + billing.e2e-spec.ts extensions (capture idempotency: same key twice → one payment, one invoice, one set of ledger entries; refund > refundable → 409; webhook still processed once)
- Grep test: no payment/invoice/ledger table stores booking copy fields (patient, addresses) — only booking_id
- Authz matrix for Phase 4 endpoints
- Playwright: e2e/finance.spec.ts (F-01…F-06 states), golden path GP-6, GP-7; axe light + dark

## 9. Golden path (`bellnova-web/admin-finance/e2e/golden-path.spec.ts`, one `test.step` per GP id, real backend)
Keep passing: GP-1, GP-2, GP-3, GP-4, GP-5.
- **GP-6** Publish a tariff on F-02 (test-only placeholder values): draft → submit → sign-off → publish by a second finance user
- **GP-7** Capture BK-1042 on F-04.2: invoice issued, ledger entries on F-06 balance, all referencing the booking id

## 10. Acceptance criteria (tick only with evidence)
- [ ] **P4-01** Tariff lifecycle Draft → Pending sign-off → Approved (reference + effective date) → Published → Superseded; publish by the creator is refused when MAKER_CHECKER_ENABLED — evidence: billing.e2e-spec.ts
- [ ] **P4-02** No migration inserts a fare, tax, fee or cancellation value; placeholder values exist only in the local seed and are flagged in the UI — evidence: grep of migrations in report, e2e/finance.spec.ts
- [ ] **P4-03** Capture with an Idempotency-Key creates exactly one payment, one invoice and one balanced set of ledger entries; replay returns Idempotent-Replay: true — evidence: finance-console.e2e-spec.ts
- [ ] **P4-04** Payments, invoices, credit notes and ledger rows reference booking_id and never copy booking data — evidence: schema test + grep in report
- [ ] **P4-05** Refund requires a reason and Idempotency-Key, cannot exceed the refundable amount, creates a credit note and reversing ledger entries — evidence: billing.e2e-spec.ts
- [ ] **P4-06** Failed payment → retry link recorded through the adapter → back to awaiting capture; cancellation charge applies only a configured rule (none configured → 409 with explanation) — evidence: finance-console.e2e-spec.ts
- [ ] **P4-07** Hospital invoice: draft for a period from ON_CREDIT bookings, issue (number allocated), record payment — evidence: finance-console.e2e-spec.ts
- [ ] **P4-08** Ledger F-06 filters by booking, partner and account; balances shown; manual adjustment must balance, needs a reason and (flag on) a second approver; existing rows never updated — evidence: finance-console.e2e-spec.ts
- [ ] **P4-09** F-03 shows per-plan tax, partner agreements and settings with their OQ references; changes go through change requests — evidence: e2e/finance.spec.ts
- [ ] **P4-10** Gateway mock is labelled on F-04/F-04.2 and in the environment badge; webhook processing still idempotent — evidence: e2e/finance.spec.ts, billing.e2e-spec.ts
- [ ] **P4-11** Authorization matrix passes for every Phase 4 endpoint and role — evidence: authz blocks
- [ ] **P4-12** Golden path GP-6 and GP-7 pass; axe 0 violations on F-01 … F-06 and F-04.2 — evidence: e2e/golden-path.spec.ts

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
5. Tick in the roadmap only the acceptance criteria that have real evidence: set those ids to `true` in the `ACCEPTANCE_DONE` object (e.g. `"P4-01": true`). Leave the rest false and explain why in the report.
6. Write `docs/phases/phase-4-report.md` from template J (scope delivered vs planned, acceptance table with evidence, measured test counts with commands and output, security checks, open decisions, rollback notes).
7. Update `CLAUDE.md` with anything Phase 5 needs (new commands, conventions, gotchas).
8. Do not commit or push unless I ask. Do not start Phase 5.
