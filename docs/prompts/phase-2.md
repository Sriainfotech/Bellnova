# BELNOVA Admin / Finance Console — Phase 2 of 6: Partner onboarding & compliance core

> Paste this whole prompt into a **fresh Claude Code session opened at the repository root** (the folder that contains `bellnova-backend/`, `bellnova-web/`, `docs/` and `teamcontext.md`). It is self-contained: it relies only on the repository and the three attachments (`belnova-admin-console.html`, `BELNOVA_Real_World_Product_Workflows.html`, `AGENT_SRIA_Roadmap.html`). Canonical copy: `docs/prompts/phase-2.md`.

You are the lead engineer of the **BELNOVA Admin / Finance Console**: one product (three areas — Admin & Compliance, Finance & Settlement, Analytics — sharing one sign-in and one role model) built inside the existing Bellnova monorepo. This session implements **Phase 2 only**. It unblocks: Fleet Portal and Command Centre (eligibility contract).

## 1. Read first (write no code before you have)
1. `CLAUDE.md` and `teamcontext.md`.
2. `docs/roadmap/belnova-admin-console-roadmap.html` — open the source; all tables live in the `<script id="roadmap-data">` block. Read section 1 (Decisions box), 2 (ground rules), 4 (domain model and state machines), 6 (code flows), 7 (endpoint catalogue, Phase 2 rows), 8 (screen catalogue), 9 (repo map), 10 (contracts), 11 → Phase 2 (A–K), 14 (ADRs), 15 (decisions).
3. `docs/phases/phase-1-report.md` — check every criterion of Phase 1 is verified; if not, stop and tell me.
4. Prototype `belnova-admin-console.html` (attachment): A-01, A-02 (+ detail), A-04 (+ detail), A-05 (+ detail), A-07: the M entries a-dash, a-orgs, a-veh, a-crew, a-policy, functions vOrgs/orgDetail/vVeh/vehDetail/vCrew/crewDetail/vPolicy/elig, seed() data. It is the source of truth for **screens, layout, states, copy, actions and rules**. The repository is the source of truth for the **stack, sign-in method (OQ-016) and roles (OQ-003)**; where they differ, the decision in roadmap section 15 says which wins.
5. `BELNOVA_Real_World_Product_Workflows.html` (attachment): sections 3 (Admin), 4 (Fleet Portal), 6 (Command Centre), 10 (Fleet vs Command). It is the source of truth for **which product owns what**.
6. `AGENT_SRIA_Roadmap.html` is a style reference only — ignore its content.
7. Code you will extend: `bellnova-backend/src/modules/fleet/compliance.service.ts, compliance-rules.ts, documents.service.ts, fleet.controller.ts, dto/fleet.dto.ts`, `bellnova-backend/src/common/events/domain-events.ts`, `bellnova-backend/src/cli/seed-admin-demo.ts`, `bellnova-web/admin-finance/src/app/(console)/admin/page.tsx`, `docs/api/openapi.json + admin-finance src/api/schema.d.ts`.
8. `bellnova-web/command-centre/AGENTS.md`: this Next.js version differs from older documentation — read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code.

## 2. Decisions this phase depends on
Check section 15 of the roadmap. If any of these is not marked **Accepted**, stop and ask me; do not decide for me.
- **D-08** — Partner organisation lifecycle. Prototype: Submitted, Under review, Corrections requested, Approved, Rejected, Suspended. Repo: DRAFT, PENDING, APPROVED, SUSPENDED, EXPIRED with RETURN.
  Default if accepted: Add REJECTED (terminal) and a review-started marker (not a state). Corrections requested = DRAFT after RETURN with reason. Keep the repo rule that Reactivate (REINSTATE) returns to review (PENDING), where the prototype goes straight back to Approved (OQ-018 #2). Fleet Portal contract change → confirm under OQ-018.
- **D-09** — Vehicle approval. Prototype: eligible as soon as every document is approved. Repo: explicit APPROVE decision after documents are verified and equipment recorded (OQ-018 #1).
  Default if accepted: Keep the repo rule. A-04.2 shows "Approve vehicle" once all documents are verified.
- **D-10** — Which document types are sensitive (masked by default).
  Default if accepted: Crew identity documents (government ID) and police verification are sensitive; stored as document_types.is_sensitive.
- **D-11** — Provider onboarding entry point: Fleet Portal self-signup vs admin-created.
  Default if accepted: Support both; show the source on A-02. Self-signup screens belong to the Fleet Portal, not here.

## 3. Objective
Organisation review lifecycle, vehicle and crew document decisions, sensitive-document masking, eligibility computation exposed as the eligibility API and event, the versioned compliance policy, and the admin dashboard.

**Done means:** A Compliance user can take ABC Ambulance Services from Submitted to Approved, make TS 09 AB 1234 eligible and verify Ravi K., and the Fleet Portal / Command Centre can read eligibility through a documented contract.

## 4. Scope
### Screens (build to match the prototype's layout, states, copy and rules; add `data-screen-id`)
- `A-01` Admin dashboard (work queues) → `/admin` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `A-02` Partner organisations (list) → `/admin/partners` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `A-02.2` Partner organisation detail and decision → `/admin/partners/[organizationId]` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `A-04` Vehicle compliance (list) → `/admin/vehicles` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `A-04.2` Vehicle detail: documents and eligibility → `/admin/vehicles/[vehicleId]` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `A-05` Driver & crew compliance (list) → `/admin/crew` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `A-05.2` Crew member detail: credentials (masked) → `/admin/crew/[membershipId]` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `A-07` Compliance policy (versioned) → `/admin/policy` (SUPER_ADMIN, COMPLIANCE_QUALITY)

### Endpoints (exact contracts, permissions, errors and file locations: roadmap section 7)
- `E2.01` GET `/api/v1/admin/summary` — Dashboard queue counts. Each count appears only if the caller holds the permission behind it · permission `platform.fleet.read` · status today: **Planned**
- `E2.02` GET `/api/v1/compliance/review-queue` — Partners, vehicles and crew waiting for a compliance decision · permission `platform.compliance.review` · status today: **Built**
- `E2.03` GET `/api/v1/compliance/partners` — Fleet-partner organisations with compliance status, onboarding source, declared fleet · permission `platform.fleet.read` · status today: **Planned**
- `E2.04` GET `/api/v1/compliance/partners/:organizationId` — Partner detail: profile, organisation documents, vehicles with eligibility, status history (from audit_logs) · permission `platform.fleet.read` · status today: **Planned**
- `E2.05` POST `/api/v1/compliance/partners/:organizationId/review-start` — Mark "review started" (prototype state Under review). A marker, not a new status (D-08) · permission `platform.compliance.review` · status today: **Planned**
- `E2.06` POST `/api/v1/organizations/:organizationId/compliance/reviews` — Decision on PARTNER, VEHICLE or CREW: APPROVE, RETURN (corrections), SUSPEND (block), REINSTATE. Phase 2 adds REJECT (D-08) · permission `compliance.review (platform override platform.compliance.review)` · status today: **Extend**
- `E2.07` POST `/api/v1/organizations/:organizationId/compliance-documents/:documentId/verification` — Verify or reject one document (reason required for reject) · permission `compliance.review (platform override)` · status today: **Built**
- `E2.08` GET `/api/v1/organizations/:organizationId/compliance-documents` — Documents of a partner, vehicle or crew member · permission `fleet.read (platform override platform.fleet.read)` · status today: **Built**
- `E2.09` GET `/api/v1/organizations/:organizationId/compliance-documents/:documentId/files/:fileId` — Stream an evidence file (every download audited). Phase 2: sensitive document types need a valid reveal first · permission `fleet.read (platform override)` · status today: **Extend**
- `E2.10` POST `/api/v1/organizations/:organizationId/compliance-documents/:documentId/reveal` — Unmask a sensitive document (number and file) for a short window. Reason required, audited · permission `platform.documents.reveal` · status today: **Planned**
- `E2.11` GET `/api/v1/compliance/vehicles` — Vehicles across partners with eligibility and document progress · permission `platform.fleet.read` · status today: **Planned**
- `E2.12` GET `/api/v1/compliance/vehicles/:vehicleId` — Vehicle detail: documents, equipment, assigned crew (read-only, from Fleet Portal data), eligibility reasons · permission `platform.fleet.read` · status today: **Planned**
- `E2.13` GET `/api/v1/compliance/vehicles/:vehicleId/eligibility` — Eligibility API (platform): status and machine-readable reasons. Never says "available" · permission `platform.fleet.read` · status today: **Planned**
- `E2.14` GET `/api/v1/organizations/:organizationId/vehicles/:vehicleId/eligibility` — Eligibility API for the Fleet Portal (own vehicles only). Same body as E2.13 · permission `fleet.read` · status today: **Planned**
- `E2.15` GET `/api/v1/compliance/crew` — Crew members across partners with credential status · permission `platform.fleet.read` · status today: **Planned**
- `E2.16` GET `/api/v1/compliance/crew/:membershipId` — Crew detail with credentials; sensitive numbers masked · permission `platform.fleet.read` · status today: **Planned**
- `E2.17` GET `/api/v1/compliance/catalogue` — Document types, service categories, equipment items and requirements · permission `platform.compliance.configure` · status today: **Built**
- `E2.18` PATCH `/api/v1/compliance/document-types/:code` — Change whether a document type is required · permission `platform.compliance.configure` · status today: **Built**
- `E2.19` POST `/api/v1/compliance/equipment-items` — Add an equipment item to the checklist catalogue · permission `platform.compliance.configure` · status today: **Built**
- `E2.20` PATCH `/api/v1/compliance/equipment-items/:id` — Rename or deactivate an equipment item · permission `platform.compliance.configure` · status today: **Built**
- `E2.21` PUT `/api/v1/compliance/service-categories/:code/required-equipment` — Set the equipment required for a service category · permission `platform.compliance.configure` · status today: **Built**
- `E2.22` GET `/api/v1/compliance/policy/versions` — Published compliance-policy versions (snapshots) and whether the live catalogue has unpublished changes · permission `platform.compliance.configure` · status today: **Planned**
- `E2.23` POST `/api/v1/compliance/policy/versions` — Publish the current requirements as version N+1 (reason required). Applies to new reviews · permission `platform.compliance.configure` · status today: **Planned**
- `E2.24` EVENT `vehicle.eligibility_changed (out)` — Published after commit when a vehicle's eligibility changes; also written as audit action compliance.eligibility_changed (durable source) · permission `— (internal)` · status today: **Planned**
"Built" means it exists — use it, do not re-implement it. "Extend" means change it in a backward-compatible way.

### Tables and migrations
- Migration 1796400000000-ExtendComplianceForConsole (new): partner_profiles + review_started_at, review_started_by_user_id, onboarding_source (FLEET_PORTAL|ADMIN); compliance_status check adds REJECTED (D-08); document_types + is_sensitive (D-10); compliance_policy_versions (version PK, snapshot jsonb, reason, published_by_user_id, published_at); document_reveals (id, document_id, user_id, reason, expires_at)
- Permission platform.documents.reveal (new) granted to SUPER_ADMIN and COMPLIANCE_QUALITY
- compliance-rules.ts: REJECT transition (PENDING → REJECTED, reason required, terminal)

### Jobs, events and adapters
- None new; eligibility is recomputed synchronously on every decision and published as vehicle.eligibility_changed after commit.
- None new. Notification of decisions to partners uses existing templates through the event processor (audit-log driven).


## 5. Out of scope
Fleet Portal upload screens (it submits documents); any dispatch logic or online status; expiry job changes (Phase 3); hospitals (Phase 3). Anything owned by another BELNOVA product (section 10 of the roadmap) stays out unless listed above.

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
1. **Plan first.** Write `docs/phases/phase-2-plan.md`: ordered steps, every file to create or change (paths), migrations, endpoint DTOs, tests, risks, and which roadmap decisions you rely on. Show me the plan, then build.
2. **Backend first:** migration (registered in `src/database/migrations/index.ts`) → entities → rules in one place (state machines like `compliance-rules.ts` / `booking-rules.ts`) → services → controllers with access decorators, Swagger request **and response** DTOs and documented errors → unit and e2e tests.
3. **Contract:** export the OpenAPI document (`.\infrastructure\scripts\export-openapi.ps1`) and regenerate the web types (`npm run api:generate`).
4. **Frontend:** screens matching the prototype; components from `@bellnova/ui` with the admin theme; state derived only from API responses; every action that needs a reason in the prototype opens a reason dialog and sends it; no business logic in the browser.
5. **Seed:** extend `npm run seed:admin-demo` with the prototype scenario for this phase (fictitious people and numbers; real hospital brands replaced by fictitious ones, D-27; money only as flagged placeholders).
6. **Tests:** as listed below, then the golden path.
7. Keep `teamcontext.md`-style evidence: commands with real output.

## 8. Tests to add
- Unit: compliance-rules.spec.ts (REJECT, RETURN, SUSPEND/REINSTATE, eligibility reasons table)
- Backend e2e: test/compliance-console.e2e-spec.ts (lists, detail, review-start, reveal audit, eligibility API both scopes, event published once after commit, conflict of interest 403)
- Authz matrix for every Phase 2 endpoint × SUPER_ADMIN, COMPLIANCE_QUALITY, FINANCE, FLEET_OWNER, anonymous
- Playwright: e2e/compliance.spec.ts (A-01 … A-07 states), golden path GP-2, GP-3, GP-4; axe light + dark

## 9. Golden path (`bellnova-web/admin-finance/e2e/golden-path.spec.ts`, one `test.step` per GP id, real backend)
Keep passing: GP-1.
- **GP-2** Approve ABC Ambulance Services: verify its 4 organisation documents on A-02.2, approve with a note
- **GP-3** TS 09 AB 1234 becomes ELIGIBLE: verify its documents on A-04.2, approve the vehicle; E2.13 returns ELIGIBLE
- **GP-4** Verify Ravi K.: verify his credentials on A-05.2 (sensitive ID revealed with a reason and audited)

## 10. Acceptance criteria (tick only with evidence)
- [ ] **P2-01** A-02 lists partners by status with search and paging; A-02.2 shows profile, documents, vehicles and status history from audit_logs — evidence: compliance-console.e2e-spec.ts, e2e/compliance.spec.ts
- [ ] **P2-02** Organisation lifecycle matches the prototype via the mapping in section 4: start review, request corrections (reason), reject (reason, terminal), approve (only when every organisation document is verified), suspend / reactivate (reason) — evidence: compliance-rules.spec.ts, e2e/compliance.spec.ts
- [ ] **P2-03** Document decisions (verify / reject with reason) on vehicles and crew; renewal documents decided the same way — evidence: fleet.e2e-spec.ts
- [ ] **P2-04** Eligibility API E2.13 and E2.14 return status + reason codes; the Fleet Portal scope sees only its own vehicles; nothing in either response describes availability — evidence: compliance-console.e2e-spec.ts
- [ ] **P2-05** vehicle.eligibility_changed is published exactly once per change, after commit, and an audit row compliance.eligibility_changed exists — evidence: compliance-console.e2e-spec.ts
- [ ] **P2-06** Sensitive documents are masked in every response; reveal needs a reason, is audited, expires; the file stream returns 423 without a valid reveal — evidence: compliance-console.e2e-spec.ts
- [ ] **P2-07** Reviewer conflict of interest returns 403 (OQ-018 #6) — evidence: compliance-console.e2e-spec.ts
- [ ] **P2-08** Policy A-07: requirement matrix and equipment lists editable by platform.compliance.configure; publishing creates version N+1 with reason; unpublished changes are flagged — evidence: compliance-console.e2e-spec.ts, e2e/compliance.spec.ts
- [ ] **P2-09** A-01 counts match the lists; counts the caller has no permission for are absent (not zero) — evidence: e2e/compliance.spec.ts
- [ ] **P2-10** Authorization matrix test passes for every Phase 2 endpoint and role — evidence: compliance-console.e2e-spec.ts authz block
- [ ] **P2-11** Golden path GP-2, GP-3, GP-4 pass; axe 0 violations on A-01, A-02, A-02.2, A-04, A-04.2, A-05, A-05.2, A-07 — evidence: e2e/golden-path.spec.ts
- [ ] **P2-12** Contract C-1 documented in docs/api (OpenAPI descriptions + this roadmap section 10) and openapi.json regenerated; api:check passes — evidence: npm run api:check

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
5. Tick in the roadmap only the acceptance criteria that have real evidence: set those ids to `true` in the `ACCEPTANCE_DONE` object (e.g. `"P2-01": true`). Leave the rest false and explain why in the report.
6. Write `docs/phases/phase-2-report.md` from template J (scope delivered vs planned, acceptance table with evidence, measured test counts with commands and output, security checks, open decisions, rollback notes).
7. Update `CLAUDE.md` with anything Phase 3 needs (new commands, conventions, gotchas).
8. Do not commit or push unless I ask. Do not start Phase 3.
