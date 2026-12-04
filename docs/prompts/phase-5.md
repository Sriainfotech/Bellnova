# BELNOVA Admin / Finance Console — Phase 5 of 6: Settlement & reconciliation

> Paste this whole prompt into a **fresh Claude Code session opened at the repository root** (the folder that contains `bellnova-backend/`, `bellnova-web/`, `docs/` and `teamcontext.md`). It is self-contained: it relies only on the repository and the three attachments (`belnova-admin-console.html`, `BELNOVA_Real_World_Product_Workflows.html`, `AGENT_SRIA_Roadmap.html`). Canonical copy: `docs/prompts/phase-5.md`.

You are the lead engineer of the **BELNOVA Admin / Finance Console**: one product (three areas — Admin & Compliance, Finance & Settlement, Analytics — sharing one sign-in and one role model) built inside the existing Bellnova monorepo. This session implements **Phase 5 only**. It unblocks: Fleet Portal payout statements.

## 1. Read first (write no code before you have)
1. `CLAUDE.md` and `teamcontext.md`.
2. `docs/roadmap/belnova-admin-console-roadmap.html` — open the source; all tables live in the `<script id="roadmap-data">` block. Read section 1 (Decisions box), 2 (ground rules), 4 (domain model and state machines), 6 (code flows), 7 (endpoint catalogue, Phase 5 rows), 8 (screen catalogue), 9 (repo map), 10 (contracts), 11 → Phase 5 (A–K), 14 (ADRs), 15 (decisions).
3. `docs/phases/phase-4-report.md` — check every criterion of Phase 4 is verified; if not, stop and tell me.
4. Prototype `belnova-admin-console.html` (attachment): F-07, F-08, F-09: M entries f-settle, f-recon, f-reports; actions setCalc, setAdj, setHold, setApprove, setPaid, stmt, recImport, recResolve, report. It is the source of truth for **screens, layout, states, copy, actions and rules**. The repository is the source of truth for the **stack, sign-in method (OQ-016) and roles (OQ-003)**; where they differ, the decision in roadmap section 15 says which wins.
5. `BELNOVA_Real_World_Product_Workflows.html` (attachment): sections 3 (Finance step 6), 4 (Fleet Portal step 6: statements), 9 (after completion), 10 (payout row). It is the source of truth for **which product owns what**.
6. `AGENT_SRIA_Roadmap.html` is a style reference only — ignore its content.
7. Code you will extend: `bellnova-backend/src/modules/billing/settlements.service.ts, billing.controller.ts`, `bellnova-web/admin-finance/src/app/(console)/finance/settlements/, reconciliation/, reports/`.
8. `bellnova-web/command-centre/AGENTS.md`: this Next.js version differs from older documentation — read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code.

## 2. Decisions this phase depends on
Check section 15 of the roadmap. If any of these is not marked **Accepted**, stop and ask me; do not decide for me.
- **D-14** — Maker-checker scope (prototype "to confirm"; OQ-020 #8).
  Default if accepted: Tariff publish, configuration approval, payout approval and ledger adjustments, behind MAKER_CHECKER_ENABLED (true in staging/production).
- **D-21** — Payout cycle and settlement model. Prototype: one weekly cycle across partners. Repo: per-partner batches, cycle from the partner agreement.
  Default if accepted: settlement_cycles group per-partner batches; period chosen by finance; BankPayoutAdapter (mock).
- **D-22** — Gateway settlement-file format.
  Default if accepted: Generic CSV behind GatewaySettlementFileAdapter with a documented mock format until a gateway is chosen (OQ-015).

## 3. Objective
Settlement cycles (calculate, adjust, hold, approve, paid) over existing partner batches with a bank payout adapter, the partner statement API for the Fleet Portal, gateway-file reconciliation with exception resolution, and finance reports with CSV export.

**Done means:** Finance can pay ABC Ambulance Services for BK-1042 through an approved cycle, the partner sees it in the statement API, and the day's gateway file reconciles to zero open exceptions.

## 4. Scope
### Screens (build to match the prototype's layout, states, copy and rules; add `data-screen-id`)
- `F-07` Settlements (cycle, lines, partner statement preview) → `/finance/settlements` (SUPER_ADMIN, FINANCE)
- `F-08` Reconciliation → `/finance/reconciliation` (SUPER_ADMIN, FINANCE)
- `F-09` Finance reports (CSV) → `/finance/reports` (SUPER_ADMIN, FINANCE)

### Endpoints (exact contracts, permissions, errors and file locations: roadmap section 7)
- `E5.01` GET `/api/v1/finance/settlement-cycles` — Settlement cycles with status and totals (D-21) · permission `platform.finance.read` · status today: **Planned**
- `E5.02` POST `/api/v1/finance/settlement-cycles` — Open a cycle for a period · permission `platform.finance.manage` · status today: **Planned**
- `E5.03` POST `/api/v1/finance/settlement-cycles/:id/calculate` — Create one DRAFT batch per partner with due payables (reuses SettlementsService.createBatch). Suspended partners are held automatically · permission `platform.finance.manage` · status today: **Planned**
- `E5.04` POST `/api/v1/finance/partners/:organizationId/settlements` — Create a single-partner DRAFT batch (existing; used by E5.03) · permission `platform.finance.manage` · status today: **Built**
- `E5.05` POST `/api/v1/finance/settlements/:batchId/adjustments` — Add an adjustment line to a DRAFT batch (reason; recorded as new ledger entries on approval) · permission `platform.finance.manage` · status today: **Planned**
- `E5.06` POST `/api/v1/finance/settlements/:batchId/hold` — Hold or release a batch (reason) · permission `platform.finance.manage` · status today: **Planned**
- `E5.07` POST `/api/v1/finance/settlement-cycles/:id/approve` — Approve every non-held batch. Idempotency-Key required; maker-checker (approver ≠ calculator) when enabled · permission `platform.finance.approve` · status today: **Planned**
- `E5.08` POST `/api/v1/finance/settlements/:batchId/approve` — Approve one batch. Phase 5 adds Idempotency-Key and the four-eyes rule · permission `platform.finance.approve` · status today: **Extend**
- `E5.09` POST `/api/v1/finance/settlement-cycles/:id/paid` — Send the payout file through BankPayoutAdapter (mock until configured) and record the bank reference. Idempotency-Key required · permission `platform.finance.manage` · status today: **Planned**
- `E5.10` POST `/api/v1/finance/settlements/:batchId/paid` — Mark one batch paid. Phase 5 adds Idempotency-Key · permission `platform.finance.manage` · status today: **Extend**
- `E5.11` GET `/api/v1/finance/partners/:organizationId/statement` — Partner statement as finance sees it · permission `platform.finance.read` · status today: **Built**
- `E5.12` GET `/api/v1/organizations/:organizationId/settlements/statement` — Partner statement API for the Fleet Portal (read-only). Phase 5 adds cycle, hold status and adjustments, backward compatible · permission `fleet.read` · status today: **Extend**
- `E5.13` GET `/api/v1/finance/reconciliation` — Invoices vs payments vs ledger; exceptions · permission `platform.finance.read` · status today: **Built**
- `E5.14` POST `/api/v1/finance/reconciliation/imports` — Upload a gateway settlement file (CSV through GatewaySettlementFileAdapter); matches rows to payments · permission `platform.finance.manage` · status today: **Planned**
- `E5.15` GET `/api/v1/finance/reconciliation/exceptions` — Open and resolved reconciliation exceptions · permission `platform.finance.read` · status today: **Planned**
- `E5.16` POST `/api/v1/finance/reconciliation/exceptions/:id/resolve` — Resolve with an action and reason; any money effect is new ledger entries · permission `platform.finance.manage` · status today: **Planned**
- `E5.17` GET `/api/v1/finance/reports` — Available finance reports · permission `platform.finance.read` · status today: **Planned**
- `E5.18` GET `/api/v1/finance/reports/:key` — Generate a report (JSON or CSV). Each export is audited · permission `platform.finance.read` · status today: **Planned**
"Built" means it exists — use it, do not re-implement it. "Extend" means change it in a backward-compatible way.

### Tables and migrations
- Migration 1796700000000-CreateSettlementCyclesAndReconciliation (new): settlement_cycles (id, period_start, period_end, payout_date, status OPEN|CALCULATED|APPROVED|PAID, created_by, approved_by, paid_by, bank_reference); settlement_batches + cycle_id, held, hold_reason, adjustment_paise; settlement_adjustments (id, batch_id, amount_paise, reason, created_by); recon_imports (id, file_name, sha256 unique, imported_by, imported_at, row_count); recon_rows (import_id, provider_reference, amount_paise, matched_payment_id null); recon_exceptions (id, import_id, kind, provider_reference, booking_id null, details, status OPEN|RESOLVED, resolution_action, resolution_reason, resolved_by)

### Jobs, events and adapters
- None new (cycles are started by people).
- BankPayoutAdapter + DevelopmentBankPayoutAdapter; GatewaySettlementFileAdapter (CSV parser for the documented mock format, D-22)


## 5. Out of scope
Fleet Portal statement screen; real bank or gateway integrations; partner bank details (M2-D4). Anything owned by another BELNOVA product (section 10 of the roadmap) stays out unless listed above.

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
1. **Plan first.** Write `docs/phases/phase-5-plan.md`: ordered steps, every file to create or change (paths), migrations, endpoint DTOs, tests, risks, and which roadmap decisions you rely on. Show me the plan, then build.
2. **Backend first:** migration (registered in `src/database/migrations/index.ts`) → entities → rules in one place (state machines like `compliance-rules.ts` / `booking-rules.ts`) → services → controllers with access decorators, Swagger request **and response** DTOs and documented errors → unit and e2e tests.
3. **Contract:** export the OpenAPI document (`.\infrastructure\scripts\export-openapi.ps1`) and regenerate the web types (`npm run api:generate`).
4. **Frontend:** screens matching the prototype; components from `@bellnova/ui` with the admin theme; state derived only from API responses; every action that needs a reason in the prototype opens a reason dialog and sends it; no business logic in the browser.
5. **Seed:** extend `npm run seed:admin-demo` with the prototype scenario for this phase (fictitious people and numbers; real hospital brands replaced by fictitious ones, D-27; money only as flagged placeholders).
6. **Tests:** as listed below, then the golden path.
7. Keep `teamcontext.md`-style evidence: commands with real output.

## 8. Tests to add
- Unit: cycle state machine, hold excludes batch from approve/paid, CSV writer (quotes, newlines, =+-@ prefix guard)
- Backend e2e: settlement-cycles.e2e-spec.ts (calculate idempotent, suspended partner auto-held, approve with same user refused, paid replay), reconciliation.e2e-spec.ts (same file twice → 409; mismatch and unknown reference exceptions; resolve writes ledger entries only via new rows), finance-reports.e2e-spec.ts
- Contract test: E5.12 response is a superset of the pre-Phase-5 response (snapshot of the old fields)
- Playwright: e2e/settlement.spec.ts, golden path GP-8, GP-9; axe light + dark

## 9. Golden path (`bellnova-web/admin-finance/e2e/golden-path.spec.ts`, one `test.step` per GP id, real backend)
Keep passing: GP-1, GP-2, GP-3, GP-4, GP-5, GP-6, GP-7.
- **GP-8** Settlement cycle on F-07: calculate → approve (second user) → paid; the partner statement shows the payout
- **GP-9** Reconciliation on F-08: import the mock gateway file, resolve both exceptions, zero open exceptions

## 10. Acceptance criteria (tick only with evidence)
- [ ] **P5-01** Cycle lifecycle Open → Calculated → Approved → Paid with the prototype's states; calculate is idempotent and reuses SettlementsService.createBatch — evidence: settlement-cycles.e2e-spec.ts
- [ ] **P5-02** Suspended partners are held automatically; manual hold/release and adjustments need a reason and are audited — evidence: settlement-cycles.e2e-spec.ts
- [ ] **P5-03** Approve and paid require Idempotency-Key; replays act once; approve by the calculator is refused when MAKER_CHECKER_ENABLED — evidence: settlement-cycles.e2e-spec.ts
- [ ] **P5-04** Paid goes through BankPayoutAdapter (mock labelled in the UI), records the bank reference and closes the partner payable through new ledger entries — evidence: settlement-cycles.e2e-spec.ts
- [ ] **P5-05** Partner statement API E5.12 shows entries, batches, cycles and holds, is read-only, scoped to the partner, and backward compatible (snapshot test) — evidence: billing.e2e-spec.ts
- [ ] **P5-06** Reconciliation import rejects a file already imported; matches rows; creates mismatch and unknown-reference exceptions; resolution requires action + reason; zero open exceptions after GP-9 — evidence: reconciliation.e2e-spec.ts
- [ ] **P5-07** F-09 reports generate JSON and CSV; CSV is RFC 4180 with formula-injection guard; every export audited — evidence: finance-reports.e2e-spec.ts
- [ ] **P5-08** Authorization matrix passes for every Phase 5 endpoint and role (Fleet Owner can read only its own statement) — evidence: authz blocks
- [ ] **P5-09** Golden path GP-8 and GP-9 pass; axe 0 violations on F-07, F-08, F-09 — evidence: e2e/golden-path.spec.ts
- [ ] **P5-10** Every privileged action in this phase is audited with a reason — evidence: audit query in report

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
5. Tick in the roadmap only the acceptance criteria that have real evidence: set those ids to `true` in the `ACCEPTANCE_DONE` object (e.g. `"P5-01": true`). Leave the rest false and explain why in the report.
6. Write `docs/phases/phase-5-report.md` from template J (scope delivered vs planned, acceptance table with evidence, measured test counts with commands and output, security checks, open decisions, rollback notes).
7. Update `CLAUDE.md` with anything Phase 6 needs (new commands, conventions, gotchas).
8. Do not commit or push unless I ask. Do not start Phase 6.
