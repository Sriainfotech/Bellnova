# BELNOVA Admin / Finance Console — Phase 3 of 6: Compliance operations & configuration

> Paste this whole prompt into a **fresh Claude Code session opened at the repository root** (the folder that contains `bellnova-backend/`, `bellnova-web/`, `docs/` and `teamcontext.md`). It is self-contained: it relies only on the repository and the three attachments (`belnova-admin-console.html`, `BELNOVA_Real_World_Product_Workflows.html`, `AGENT_SRIA_Roadmap.html`). Canonical copy: `docs/prompts/phase-3.md`.

You are the lead engineer of the **BELNOVA Admin / Finance Console**: one product (three areas — Admin & Compliance, Finance & Settlement, Analytics — sharing one sign-in and one role model) built inside the existing Bellnova monorepo. This session implements **Phase 3 only**. It unblocks: Hospital Portal (hospital organisations and users).

## 1. Read first (write no code before you have)
1. `CLAUDE.md` and `teamcontext.md`.
2. `docs/roadmap/belnova-admin-console-roadmap.html` — open the source; all tables live in the `<script id="roadmap-data">` block. Read section 1 (Decisions box), 2 (ground rules), 4 (domain model and state machines), 6 (code flows), 7 (endpoint catalogue, Phase 3 rows), 8 (screen catalogue), 9 (repo map), 10 (contracts), 11 → Phase 3 (A–K), 14 (ADRs), 15 (decisions).
3. `docs/phases/phase-2-report.md` — check every criterion of Phase 2 is verified; if not, stop and tell me.
4. Prototype `belnova-admin-console.html` (attachment): A-03 (+ detail), A-06, A-09, A-10, A-11: M entries a-hosp, a-exp, a-config, a-audit, a-notif; actions runExpiry, cfg*, checker, cmpNext, tplTest. It is the source of truth for **screens, layout, states, copy, actions and rules**. The repository is the source of truth for the **stack, sign-in method (OQ-016) and roles (OQ-003)**; where they differ, the decision in roadmap section 15 says which wins.
5. `BELNOVA_Real_World_Product_Workflows.html` (attachment): sections 3 (Admin), 8 (Hospital Portal), 6 (Command Centre owns incidents). It is the source of truth for **which product owns what**.
6. `AGENT_SRIA_Roadmap.html` is a style reference only — ignore its content.
7. Code you will extend: `bellnova-backend/src/modules/fleet/expiry.service.ts`, `bellnova-backend/src/modules/audit/audit.controller.ts, audit.service.ts, dto/audit.dto.ts`, `bellnova-backend/src/modules/notifications/providers.ts`, `bellnova-web/admin-finance/src/app/(console)/admin/hospitals/, hospitals/[organizationId]/, expiry/, configuration/, audit/, notifications/`.
8. `bellnova-web/command-centre/AGENTS.md`: this Next.js version differs from older documentation — read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code.

## 2. Decisions this phase depends on
Check section 15 of the roadmap. If any of these is not marked **Accepted**, stop and ask me; do not decide for me.
- **D-12** — Do hospital organisations live in this console, and are departments needed?
  Default if accepted: Yes (A-03). Use existing organizations(type HOSPITAL); add hospital_departments. Hospital users are memberships with HOSPITAL_ADMIN / HOSPITAL_DESK_AGENT.
- **D-13** — Service zones (OQ-011 #4).
  Default if accepted: Named zones as configuration only; no geometry and no dispatch effect until OQ-011 is answered.
- **D-14** — Maker-checker scope (prototype "to confirm"; OQ-020 #8).
  Default if accepted: Tariff publish, configuration approval, payout approval and ledger adjustments, behind MAKER_CHECKER_ENABLED (true in staging/production).
- **D-15** — Email channel (none exists, OQ-021 #8).
  Default if accepted: Add an EmailProvider port with a development adapter that records to the outbox; staging/production refuse it until a provider is chosen.
- **D-26** — Job runner.
  Default if accepted: Keep in-process interval jobs (existing pattern) guarded by Postgres advisory locks so only one instance runs each job, until the DRD §8 queue is chosen.

## 3. Objective
Expiry and renewals on a locked scheduler, hospital organisations with departments and portal admins, master configuration with maker-checker change requests, the platform-wide audit explorer, incidents (read-only) and complaints, notification templates with an email adapter.

**Done means:** Operations staff can run the compliance calendar, set up hospitals for the Hospital Portal, change configuration safely through two people, and answer "who did what, when and why" from one screen.

## 4. Scope
### Screens (build to match the prototype's layout, states, copy and rules; add `data-screen-id`)
- `A-03` Hospital organisations (list) → `/admin/hospitals` (SUPER_ADMIN)
- `A-03.2` Hospital detail: departments, portal admins, status → `/admin/hospitals/[organizationId]` (SUPER_ADMIN)
- `A-06` Expiry & renewals → `/admin/expiry` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `A-09` Master configuration (zones, categories, settings, change requests) → `/admin/configuration` (SUPER_ADMIN)
- `A-10` Quality & audit (audit explorer, incidents read-only, complaints) → `/admin/audit` (SUPER_ADMIN, COMPLIANCE_QUALITY)
- `A-11` Notification templates → `/admin/notifications` (SUPER_ADMIN)

### Endpoints (exact contracts, permissions, errors and file locations: roadmap section 7)
- `E3.01` GET `/api/v1/compliance/expiring` — Documents expiring within N days, and expired ones · permission `platform.fleet.read` · status today: **Built**
- `E3.02` POST `/api/v1/compliance/expiry-sweep` — Run the expiry check now (it also runs on a schedule) · permission `platform.compliance.review` · status today: **Built**
- `E3.03` JOB `compliance.expiry-sweep (scheduled)` — Runs every COMPLIANCE_EXPIRY_SWEEP_INTERVAL_MINUTES. Phase 3 adds a Postgres advisory lock (one runner across instances) and a run record · permission `— (system actor)` · status today: **Extend**
- `E3.04` GET `/api/v1/compliance/renewals` — Renewal documents submitted while the current one is still valid, awaiting review · permission `platform.compliance.review` · status today: **Planned**
- `E3.05` GET `/api/v1/admin/hospitals` — Hospital organisations with departments, portal admins and status (D-12) · permission `platform.organizations.read` · status today: **Planned**
- `E3.06` POST `/api/v1/organizations` — Create an organisation (type HOSPITAL here) · permission `platform.organizations.manage` · status today: **Built**
- `E3.07` GET `/api/v1/organizations/:organizationId` — Organisation detail · permission `organizations.read (platform override)` · status today: **Built**
- `E3.08` POST `/api/v1/organizations/:organizationId/status` — Activate or suspend an organisation (reason required). Activating a hospital needs at least one portal admin · permission `platform.organizations.manage` · status today: **Planned**
- `E3.09` GET `/api/v1/organizations/:organizationId/departments` — Departments of a hospital (D-12) · permission `organizations.read (platform override)` · status today: **Planned**
- `E3.10` POST `/api/v1/organizations/:organizationId/departments` — Add a department (D-12) · permission `platform.organizations.manage` · status today: **Planned**
- `E3.11` GET `/api/v1/config/service-zones` — Service zones as named configuration (no geometry and no dispatch effect until OQ-011, D-13) · permission `platform.config.read` · status today: **Planned**
- `E3.12` GET `/api/v1/config/settings` — Platform settings with value, placeholder flag and open-question reference · permission `platform.config.read` · status today: **Planned**
- `E3.13` GET `/api/v1/config/change-requests` — Change requests (zones, categories, settings, finance settings) · permission `platform.config.read` · status today: **Planned**
- `E3.14` POST `/api/v1/config/change-requests` — Propose a change (reason and sign-off reference required) · permission `platform.config.propose (finance settings: platform.finance.manage)` · status today: **Planned**
- `E3.15` POST `/api/v1/config/change-requests/:id/decision` — Approve (applies atomically) or reject. With MAKER_CHECKER_ENABLED the approver must differ from the proposer · permission `platform.config.approve (finance settings: platform.finance.approve)` · status today: **Planned**
- `E3.16` GET `/api/v1/audit-logs` — Platform-wide audit search: actor, action, entityType, entityId, organizationId, from, to, q; sequence paging · permission `platform.audit.read` · status today: **Planned**
- `E3.17` GET `/api/v1/organizations/:organizationId/audit-logs` — Audit records of one organisation (used for status history) · permission `audit.read (platform override platform.audit.read)` · status today: **Built**
- `E3.18` GET `/api/v1/audit-logs/integrity` — Verify the hash chain · permission `platform.audit.read` · status today: **Built**
- `E3.19` GET `/api/v1/incidents` — Incidents (read-only here; Command Centre owns them) · permission `platform.incidents.read` · status today: **Built**
- `E3.20` GET `/api/v1/incidents/:id` — Incident detail with timeline (read-only here) · permission `platform.incidents.read` · status today: **Built**
- `E3.21` GET `/api/v1/complaints` — Complaints queue · permission `platform.complaints.read` · status today: **Built**
- `E3.22` GET `/api/v1/complaints/:id` — Complaint detail · permission `platform.complaints.read` · status today: **Built**
- `E3.23` POST `/api/v1/complaints/:id/claim` — Start investigating (prototype "Investigating") · permission `platform.complaints.manage` · status today: **Built**
- `E3.24` POST `/api/v1/complaints/:id/resolve` — Resolve with a resolution note · permission `platform.complaints.manage` · status today: **Built**
- `E3.25` POST `/api/v1/complaints/:id/close` — Close a resolved complaint · permission `platform.complaints.manage` · status today: **Built**
- `E3.26` GET `/api/v1/admin/notification-templates` — Templates by event, channel and language, with versions · permission `platform.notifications.manage` · status today: **Built**
- `E3.27` POST `/api/v1/admin/notification-templates` — Save a new template version (draft). Phase 3 adds the EMAIL channel (D-15) · permission `platform.notifications.manage` · status today: **Extend**
- `E3.28` POST `/api/v1/admin/notification-templates/:id/activate` — Make a template version the active one · permission `platform.notifications.manage` · status today: **Built**
- `E3.29` POST `/api/v1/admin/notification-templates/:id/test` — Render with sample data and send to the caller through the channel adapter (development adapters only record it) · permission `platform.notifications.manage` · status today: **Planned**
- `E3.30` GET `/api/v1/admin/notifications` — Notification outbox (what was sent or recorded) · permission `platform.notifications.manage` · status today: **Built**
"Built" means it exists — use it, do not re-implement it. "Extend" means change it in a backward-compatible way.

### Tables and migrations
- Migration 1796500000000-CreatePlatformConfigAndHospitals (new): hospital_departments (id, organization_id, name, unique), service_zones (id, name, status), platform_settings (key PK, value jsonb, is_placeholder, open_question), config_change_requests (id, target, action, payload jsonb, reason, status, proposed_by, decided_by, decided_at, decision_reason), job_runs (id, job_key, started_at, finished_at, outcome, summary jsonb); notification_templates channel check adds EMAIL
- Permissions platform.config.read, platform.config.propose, platform.config.approve (new) — SUPER_ADMIN; read also COMPLIANCE_QUALITY

### Jobs, events and adapters
- compliance.expiry-sweep wrapped in pg_try_advisory_lock + job_runs (E3.03). Same pattern available to other jobs (ADR-007).
- EmailProvider port + DevelopmentEmailProvider (records to the outbox; refused in staging/production until configured, D-15)


## 5. Out of scope
Hospital Portal screens; incident handling (Command Centre owns it, M7d); real SMS/email providers; zone geometry. Anything owned by another BELNOVA product (section 10 of the roadmap) stays out unless listed above.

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
1. **Plan first.** Write `docs/phases/phase-3-plan.md`: ordered steps, every file to create or change (paths), migrations, endpoint DTOs, tests, risks, and which roadmap decisions you rely on. Show me the plan, then build.
2. **Backend first:** migration (registered in `src/database/migrations/index.ts`) → entities → rules in one place (state machines like `compliance-rules.ts` / `booking-rules.ts`) → services → controllers with access decorators, Swagger request **and response** DTOs and documented errors → unit and e2e tests.
3. **Contract:** export the OpenAPI document (`.\infrastructure\scripts\export-openapi.ps1`) and regenerate the web types (`npm run api:generate`).
4. **Frontend:** screens matching the prototype; components from `@bellnova/ui` with the admin theme; state derived only from API responses; every action that needs a reason in the prototype opens a reason dialog and sends it; no business logic in the browser.
5. **Seed:** extend `npm run seed:admin-demo` with the prototype scenario for this phase (fictitious people and numbers; real hospital brands replaced by fictitious ones, D-27; money only as flagged placeholders).
6. **Tests:** as listed below, then the golden path.
7. Keep `teamcontext.md`-style evidence: commands with real output.

## 8. Tests to add
- Unit: advisory-lock.spec.ts (second runner skips), change-request rules (maker ≠ checker when flag on)
- Backend e2e: hospitals.e2e-spec.ts, platform-config.e2e-spec.ts, audit search in identity.e2e-spec.ts, notifications test-send in realtime.e2e-spec.ts
- Expiry with a controlled clock: a document expiring yesterday makes the vehicle EXPIRED and ineligible; reminder notifications recorded
- Playwright: e2e/operations.spec.ts (A-03, A-03.2, A-06, A-09, A-10, A-11), golden path GP-5; axe light + dark

## 9. Golden path (`bellnova-web/admin-finance/e2e/golden-path.spec.ts`, one `test.step` per GP id, real backend)
Keep passing: GP-1, GP-2, GP-3, GP-4.
- **GP-5** Audit explorer A-10 shows GP-2…GP-4 with actor, role and reason; a config change is proposed by one admin and approved by another

## 10. Acceptance criteria (tick only with evidence)
- [ ] **P3-01** A-06 buckets (expired, ≤7, ≤15, ≤30 days) and renewals list match the data; "Run now" calls E3.02 and shows the job_runs result — evidence: e2e/operations.spec.ts
- [ ] **P3-02** The scheduled sweep runs once across two app instances (advisory lock) and records job_runs — evidence: advisory-lock.spec.ts, fleet.e2e-spec.ts
- [ ] **P3-03** An expired required document makes the subject EXPIRED and the vehicle ineligible; eligibility event published; reminders recorded at the configured lead times — evidence: fleet.e2e-spec.ts (controlled clock)
- [ ] **P3-04** A-03/A-03.2: create hospital, add departments, add a HOSPITAL_ADMIN by phone, activate (refused without an admin), suspend with reason — evidence: hospitals.e2e-spec.ts
- [ ] **P3-05** A-09: zones, categories and settings change only through change requests with reason; approval applies atomically; with MAKER_CHECKER_ENABLED the proposer cannot approve (403) — evidence: platform-config.e2e-spec.ts
- [ ] **P3-06** A-10 audit explorer filters by actor, action, entity, organisation and dates with sequence paging; integrity check shown — evidence: identity.e2e-spec.ts, e2e/operations.spec.ts
- [ ] **P3-07** Incidents are read-only here (no write controls rendered, write endpoints not called); complaints claim → resolve (note) → close work — evidence: incidents.e2e-spec.ts, e2e/operations.spec.ts
- [ ] **P3-08** A-11 edits create template versions, preview with sample data, test-send through the adapter; SMS/email shown as "provider not configured" while development adapters are active — evidence: realtime.e2e-spec.ts, e2e/operations.spec.ts
- [ ] **P3-09** Authorization matrix passes for every Phase 3 endpoint and role — evidence: authz blocks in Phase 3 e2e specs
- [ ] **P3-10** Every privileged action in this phase writes an audit row with a reason — evidence: audit query in report
- [ ] **P3-11** Golden path GP-5 passes; axe 0 violations on A-03, A-03.2, A-06, A-09, A-10, A-11 — evidence: e2e/golden-path.spec.ts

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
5. Tick in the roadmap only the acceptance criteria that have real evidence: set those ids to `true` in the `ACCEPTANCE_DONE` object (e.g. `"P3-01": true`). Leave the rest false and explain why in the report.
6. Write `docs/phases/phase-3-report.md` from template J (scope delivered vs planned, acceptance table with evidence, measured test counts with commands and output, security checks, open decisions, rollback notes).
7. Update `CLAUDE.md` with anything Phase 4 needs (new commands, conventions, gotchas).
8. Do not commit or push unless I ask. Do not start Phase 4.
