# BELNOVA Admin / Finance Console — Phase 1 of 6: Foundations, auth & access

> Paste this whole prompt into a **fresh Claude Code session opened at the repository root** (the folder that contains `bellnova-backend/`, `bellnova-web/`, `docs/` and `teamcontext.md`). It is self-contained: it relies only on the repository and the three attachments (`belnova-admin-console.html`, `BELNOVA_Real_World_Product_Workflows.html`, `AGENT_SRIA_Roadmap.html`). Canonical copy: `docs/prompts/phase-1.md`.

You are the lead engineer of the **BELNOVA Admin / Finance Console**: one product (three areas — Admin & Compliance, Finance & Settlement, Analytics — sharing one sign-in and one role model) built inside the existing Bellnova monorepo. This session implements **Phase 1 only**. It unblocks: Every later phase.

## 1. Read first (write no code before you have)
1. `CLAUDE.md` does not exist yet — you create it in this phase. Read `teamcontext.md` instead.
2. `docs/roadmap/belnova-admin-console-roadmap.html` — open the source; all tables live in the `<script id="roadmap-data">` block. Read section 1 (Decisions box), 2 (ground rules), 4 (domain model and state machines), 6 (code flows), 7 (endpoint catalogue, Phase 1 rows), 8 (screen catalogue), 9 (repo map), 10 (contracts), 11 → Phase 1 (A–K), 14 (ADRs), 15 (decisions).
3. (Phase 1: there is no previous report.)
4. Prototype `belnova-admin-console.html` (attachment): Shell, AU-01…AU-12, A-08, S-01, S-03 (AUTH object, M entries a-iam, s-profile, map) and the TOUR array. It is the source of truth for **screens, layout, states, copy, actions and rules**. The repository is the source of truth for the **stack, sign-in method (OQ-016) and roles (OQ-003)**; where they differ, the decision in roadmap section 15 says which wins.
5. `BELNOVA_Real_World_Product_Workflows.html` (attachment): sections 2 (system map), 3 (Admin / Finance), 12 (ownership quick rules). It is the source of truth for **which product owns what**.
6. `AGENT_SRIA_Roadmap.html` is a style reference only — ignore its content.
7. Code you will extend: `bellnova-backend/src/modules/auth/auth.service.ts, auth.controller.ts, dto/auth.dto.ts`, `bellnova-backend/src/modules/account/account.controller.ts`, `bellnova-backend/src/config/env.validation.ts`, `bellnova-web/command-centre/*`.
8. `bellnova-web/command-centre/AGENTS.md`: this Next.js version differs from older documentation — read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code.

## 2. Decisions this phase depends on
Check section 15 of the roadmap. If any of these is not marked **Accepted**, stop and ask me; do not decide for me.
- **D-01** — Staff sign-in method. Repo: OQ-016 CLOSED = mobile OTP for everyone. Prototype: email + password.
  Default if accepted: Keep mobile OTP + add TOTP two-step. Keep screen IDs AU-03…AU-06 and AU-09 but repurpose them as account-recovery screens (no passwords exist).
- **D-02** — Business Admin and a separate Quality/Audit Officer are not approved roles (OQ-003).
  Default if accepted: Business Admin duties → SUPER_ADMIN; Compliance Officer + Quality/Audit → COMPLIANCE_QUALITY. Roles are data, so a new role later is a migration, not a code change.
- **D-04** — Two-step method (OQ-007, go-live blocker).
  Default if accepted: Authenticator app (TOTP, RFC 6238, implemented with node:crypto) + 8 single-use backup codes for privileged roles (roles.is_privileged). Enforced by MFA_ENFORCED: required true in staging/production, default false locally so the Command Centre keeps working until it adds the AU-02 step.
- **D-05** — "Three web apps" vs one deployable.
  Default if accepted: One Next.js app bellnova-web/admin-finance (ADR-001 lists one Admin & Finance Portal) with three areas /admin, /finance, /analytics, one sign-in and an app switcher. Port 3003.
- **D-06** — Visual identity: prototype (euphoria blue, warm sand, Plus Jakarta Sans) vs shared @bellnova/ui tokens.
  Default if accepted: Add an "admin" theme layer to @bellnova/ui (CSS custom properties under [data-theme="admin"]); the Command Centre keeps its current tokens.
- **D-07** — ADR-002 says the four /session/* routes move to a shared package when the second portal is built.
  Default if accepted: Extract them to bellnova-web/packages/web-session in Phase 1 and switch the Command Centre to it, with its tests green. Keep exactly four routes: /session/verify forwards one of three steps (OTP verify, two-step verify, two-step enrolment confirm), still token transport only, so the ADR-002 guard test keeps passing.
- **D-27** — Seed data and real brands.
  Default if accepted: Local demo seed uses the prototype scenario names but replaces real hospital brands with fictitious ones (OQ-017 #2, #6); all money values in the seed are flagged placeholders.

## 3. Objective
A runnable admin-finance web app with the shared shell, the BELNOVA admin theme, staff sign-in with mobile OTP plus TOTP two-step, account recovery, idle timeout, 403 with access requests, sessions, staff and role management, the screen map, the demo seed, CI, CLAUDE.md, and the first golden-path step.

**Done means:** You can run the backend and http://localhost:3003, sign in as the demo Super Admin with OTP + two-step, see the shell with the environment badge and app switcher, manage staff and the permission matrix on A-08, and every later screen ID already exists in the screen map (locked or "coming in Phase N").

## 4. Scope
### Screens (build to match the prototype's layout, states, copy and rules; add `data-screen-id`)
- `Shell` App shell: top bar, app switcher, module rail, environment badge, notifications, user menu → `(layout)` (Any signed-in staff)
- `AU-01` Sign in (mobile number + one-time code; D-01) → `/login` (Public)
- `AU-02` Two-step verification (TOTP or backup code) → `/login/two-step` (Public (challenge))
- `AU-03` Can't sign in (recovery request; replaces "Forgot password" under D-01) → `/recovery` (Public)
- `AU-04` Request sent (replaces "Check your email") → `/recovery/sent` (Public)
- `AU-05` Re-enrol two-step after an approved recovery (replaces "Set a new password") → `/recovery/re-enrol` (Public (challenge))
- `AU-06` Two-step reset complete (replaces "Password updated") → `/recovery/done` (Public)
- `AU-07` First sign-in: confirm your name (replaces "Accept invite") → `/welcome` (Invited staff)
- `AU-08` Set up two-step verification + backup codes → `/two-step/setup` (Staff with enrolment challenge)
- `AU-09` Re-enrolment required after an admin reset (replaces "Change your password") → `/two-step/re-enrol` (Staff with reset two-step)
- `AU-10` Account locked (too many code attempts) → `/locked` (Public)
- `AU-11` Session expired (idle timeout; returns to the previous screen) → `/session-expired` (Public)
- `AU-12` Access denied (403) + request access → `/forbidden (and inline)` (Any signed-in staff)
- `S-01` Profile & security: two-step, backup codes, sessions → `/account/security` (Any signed-in staff)
- `S-03` Screen map (every screen ID, links, 403 marker) → `/screen-map` (Any signed-in staff)
- `A-08` Users & access: staff, roles & permission matrix, access requests → `/admin/access` (SUPER_ADMIN (BA→SA, D-02))

### Endpoints (exact contracts, permissions, errors and file locations: roadmap section 7)
- `E1.01` POST `/api/v1/auth/otp/request` — Request a sign-in code for a mobile number (OQ-016: mobile OTP for everyone) · permission `@Public` · status today: **Built**
- `E1.02` POST `/api/v1/auth/otp/verify` — Verify the code. Phase 1 adds: privileged roles with MFA_ENFORCED get an MFA challenge instead of tokens · permission `@Public` · status today: **Extend**
- `E1.03` POST `/api/v1/auth/mfa/verify` — Complete sign-in with an authenticator (TOTP) code or a backup code · permission `@Public (bound to mfaChallengeId)` · status today: **Planned**
- `E1.04` POST `/api/v1/auth/mfa/enrol` — Start authenticator enrolment; returns the otpauth URI and manual key once · permission `@Public (bound to enrolment challenge)` · status today: **Planned**
- `E1.05` POST `/api/v1/auth/mfa/confirm` — Confirm the first code; returns 8 single-use backup codes once, then issues tokens · permission `@Public (bound to enrolment challenge)` · status today: **Planned**
- `E1.06` POST `/api/v1/auth/mfa/backup-codes` — Regenerate backup codes (old codes stop working); needs a current TOTP code · permission `@Authenticated` · status today: **Planned**
- `E1.07` POST `/api/v1/auth/recovery-requests` — "Can't sign in": ask a Super Admin to reset two-step. Same answer whether or not the number exists · permission `@Public (rate-limited)` · status today: **Planned**
- `E1.08` POST `/api/v1/auth/refresh` — Rotate the single-use refresh token (through the web /session/refresh route, ADR-002) · permission `@Public (refresh token)` · status today: **Built**
- `E1.09` POST `/api/v1/auth/logout` — End the current session · permission `@Authenticated` · status today: **Built**
- `E1.10` GET `/api/v1/auth/sessions` — List my active sessions · permission `@Authenticated` · status today: **Built**
- `E1.11` DELETE `/api/v1/auth/sessions/:sessionId` — Sign out one of my other sessions · permission `@Authenticated` · status today: **Built**
- `E1.12` GET `/api/v1/users/me` — Caller, memberships, roles, platformPermissions. Phase 1 adds mfa {enrolled, backupCodesRemaining} · permission `@Authenticated` · status today: **Extend**
- `E1.13` PATCH `/api/v1/users/me` — Update my display name (first sign-in confirms the name) · permission `@Authenticated` · status today: **Built**
- `E1.14` GET `/api/v1/iam/staff` — Platform staff list: roles, membership status, two-step status, last active; filters and paging · permission `platform.memberships.read` · status today: **Planned**
- `E1.15` POST `/api/v1/organizations/:organizationId/memberships` — Add a person by mobile number with roles (this is the "invite"). Phase 1 adds the invite SMS through the notifications adapter · permission `platform.memberships.manage (or memberships.manage in own org)` · status today: **Extend**
- `E1.16` PATCH `/api/v1/organizations/:organizationId/memberships/:membershipId` — Change roles, suspend or revoke a membership (reason required, audited) · permission `platform.memberships.manage` · status today: **Built**
- `E1.17` POST `/api/v1/iam/staff/:userId/mfa-reset` — Reset someone's two-step (reason required). Their next sign-in forces re-enrolment (AU-09) · permission `platform.roles.manage` · status today: **Planned**
- `E1.18` GET `/api/v1/iam/roles` — Roles with their permission codes (the permission matrix) · permission `platform.memberships.read` · status today: **Planned**
- `E1.19` PUT `/api/v1/iam/roles/:roleCode/permissions` — Replace one role's permissions (reason required; SUPER_ADMIN is immutable; audited with before/after) · permission `platform.roles.manage` · status today: **Planned**
- `E1.20` POST `/api/v1/iam/access-requests` — Ask for access to a screen from the 403 page · permission `@Authenticated` · status today: **Planned**
- `E1.21` GET `/api/v1/iam/access-requests` — Access and recovery requests (filter by kind and status) · permission `platform.roles.manage` · status today: **Planned**
- `E1.22` POST `/api/v1/iam/access-requests/:id/decision` — Approve or reject an access or recovery request (reason required). Approving RECOVERY resets two-step · permission `platform.roles.manage` · status today: **Planned**
- `E1.23` GET `/api/v1/meta/environment` — Environment tier and adapter modes (mock or live) for the shell badges; never secrets · permission `@Authenticated` · status today: **Planned**
"Built" means it exists — use it, do not re-implement it. "Extend" means change it in a backward-compatible way.

### Tables and migrations
- Migration 1796300000000-CreateMfaAndAccessRequests (new): user_mfa (user_id PK, secret_ciphertext, enabled_at, last_used_step), mfa_backup_codes (id, user_id, code_hash, used_at), mfa_challenges (id, user_id, purpose LOGIN|ENROL, attempts, expires_at, consumed_at), access_requests (id, kind ACCESS|RECOVERY, user_id null, phone_e164 null, screen_id, reason, status PENDING|APPROVED|REJECTED, decided_by_user_id, decided_at, decision_reason)
- Permission platform.roles.manage (new) granted to SUPER_ADMIN
- Register the migration in src/database/migrations/index.ts (TDR-002)

### Jobs, events and adapters
- None new. Idle-timeout is client-side (value from configuration, OQ-023 #2) plus the existing token lifetimes.
- Invite SMS through the existing SmsProvider (development adapter records it in the notification outbox)
- Shared web session package (ADR-012)

## Phase 1 specifics
- **Create the app** `bellnova-web/admin-finance` by copying the Command Centre's proven setup (Next.js 16, React 19, TypeScript strict, ESLint, Prettier, Vitest + Testing Library, Playwright + @axe-core/playwright, openapi-typescript + openapi-fetch, `file:../packages/ui`), port **3003**. Read `node_modules/next/dist/docs` for the routing APIs you use. Route groups: `(auth)` for AU-xx, `(console)` with the shell for everything else; areas `/admin`, `/finance`, `/analytics`, `/account/security` (S-01), `/screen-map` (S-03).
- **Screen registry** `src/screens/registry.ts`: one entry per screen ID in the roadmap screen catalogue (section 8) with route, app, required permission(s) and phase. Screens of later phases render a labelled "Coming in Phase N" placeholder (still permission-checked) so S-03 is complete from day one. A unit test asserts every catalogue ID appears exactly once.
- **Shell** (prototype `vShell`): top bar with brand, app switcher (apps the caller can open; others disabled), environment badge from `GET /api/v1/meta/environment` (shows MOCK for each development adapter), notifications placeholder, user menu (S-01, S-03, sign out). Sand module rail; locked items show a lock and open AU-12.
- **Admin theme** (ADR-011): `packages/ui/src/styles/admin-theme.css` with tokens under `[data-theme="admin"]`: euphoria blue #2F4CF5 leads (actions, focus, active), warm sand #E8DAC0 / #F3EADA supports (ground, rail, cards), coral #C22E39 only for trouble; light and dark (prefers-color-scheme); Plus Jakarta Sans via `next/font/google` (self-hosted at build, so no runtime call to Google). The Command Centre's look must not change.
- **Session package** (ADR-012, D-07): move `command-centre/src/app/session/*`, `src/auth/token-store.ts`, `src/server/{backend,refresh-cookie,same-origin,single-flight}.ts` into `bellnova-web/packages/web-session` without behaviour change first; run the Command Centre suites; then use it in both apps. Keep exactly four routes; `/session/verify` forwards a `step` of `otp`, `mfa` or `mfa-confirm`. Move the guard test with the code.
- **Two-step in the Command Centre**: add the AU-02 step to its login form (it receives `mfaRequired`), so `MFA_ENFORCED=true` works there too. Its Playwright suite runs with MFA off by default and one new test runs with it on.
- **Backend** `auth/mfa`: TOTP per RFC 6238 with `node:crypto` (HMAC-SHA1, 30 s, 6 digits, ±1 step, reject an already-used step), secret encrypted with AES-256-GCM under `MFA_ENCRYPTION_KEY`, 8 backup codes stored as SHA-256 hashes, challenge TTL 5 minutes, 5 attempts. `env.validation.ts`: `MFA_ENFORCED` (default false; required true in staging/production), `MFA_ENCRYPTION_KEY` (required when any user can enrol; 32 bytes base64), `MAKER_CHECKER_ENABLED` (default false; required true in staging/production), `ADMIN_IDLE_TIMEOUT_MINUTES` (default 30, OQ-023 #2 placeholder).
- **QR code** for AU-08: add a small QR renderer to admin-finance only after recording it in ADR-016 (e.g. `qrcode`); always show the manual key as well.
- **Seed** `npm run seed:admin-demo` (new CLI, re-runnable, refuses to run when NODE_ENV is staging/production): Super Admin, a second Super Admin (for maker-checker), Compliance/Quality, Finance A and Finance B, all with fictitious numbers in the existing +9199999xxxxx range, printed at the end. Later phases extend this seed.
- **Pagination convention** for new lists: `page` (1-based) and `pageSize` (default 25, max 100) → `{items, page, pageSize, total}`; audit keeps sequence paging. Write it into `docs/api/API_CONVENTIONS.md`.
- **CLAUDE.md** at the repo root (new): purpose of the repo; the 13 rules above in short form; commands (dev-up, backend start/test/e2e/migrations/seeds, admin-finance dev/test/e2e, command-centre, export-openapi, verify scripts); conventions (screen IDs, permission codes, audit, idempotency, adapters, placeholders, generated API types, paging); the screen-ID → route map; "read docs/roadmap/belnova-admin-console-roadmap.html and the latest docs/phases/phase-N-report.md before any work"; gotchas from teamcontext.md section 7. Keep it under ~200 lines.
- **ADRs**: record ADR-003 … ADR-016 from the roadmap in `docs/architecture/TECHNOLOGY_DECISIONS.md` with the status shown in section 14 (Accepted only where the decision box says Accepted).
- **CI**: `.github/workflows/web-admin-finance-ci.yml` modelled on `web-command-centre-ci.yml` (format, lint, types, api:check, unit tests, build, Playwright against a real backend with Postgres/Redis services).

## 5. Out of scope
Password sign-in and email (D-01); Fleet Portal, Hospital Portal, Patient App and Partner App screens; any compliance or finance screen beyond its placeholder in the screen map; changing dispatch. Anything owned by another BELNOVA product (section 10 of the roadmap) stays out unless listed above.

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
1. **Plan first.** Write `docs/phases/phase-1-plan.md`: ordered steps, every file to create or change (paths), migrations, endpoint DTOs, tests, risks, and which roadmap decisions you rely on. Show me the plan, then build.
2. **Backend first:** migration (registered in `src/database/migrations/index.ts`) → entities → rules in one place (state machines like `compliance-rules.ts` / `booking-rules.ts`) → services → controllers with access decorators, Swagger request **and response** DTOs and documented errors → unit and e2e tests.
3. **Contract:** export the OpenAPI document (`.\infrastructure\scripts\export-openapi.ps1`) and regenerate the web types (`npm run api:generate`).
4. **Frontend:** screens matching the prototype; components from `@bellnova/ui` with the admin theme; state derived only from API responses; every action that needs a reason in the prototype opens a reason dialog and sends it; no business logic in the browser.
5. **Seed:** extend `npm run seed:admin-demo` with the prototype scenario for this phase (fictitious people and numbers; real hospital brands replaced by fictitious ones, D-27; money only as flagged placeholders).
6. **Tests:** as listed below, then the golden path.
7. Keep `teamcontext.md`-style evidence: commands with real output.

## 8. Tests to add
- Unit: totp.spec.ts (RFC 6238 test vectors, ±1 step window, replay of the same step rejected), backup-codes.spec.ts
- Backend e2e: test/mfa.e2e-spec.ts (OTP → challenge → TOTP → tokens; enrolment; backup code; lockout), test/iam.e2e-spec.ts (staff list, role matrix PUT with reason, SUPER_ADMIN immutable, access & recovery requests)
- Authz: every new route 401 without token, 403 without permission
- Web unit: screens registry covers every screen ID exactly once; shell; permission-driven rail
- Playwright: e2e/auth.spec.ts, e2e/access.spec.ts, e2e/account.spec.ts, e2e/golden-path.spec.ts (GP-1), axe light + dark on every Phase 1 screen
- Command Centre: full vitest + Playwright still green after the session package switch

## 9. Golden path (`bellnova-web/admin-finance/e2e/golden-path.spec.ts`, one `test.step` per GP id, real backend)
- **GP-1** Sign in as the demo Super Admin with OTP + two-step and land on A-01 (and Finance Officer lands on F-01)

## 10. Acceptance criteria (tick only with evidence)
- [ ] **P1-01** bellnova-web/admin-finance builds, type-checks, lints and serves on port 3003; npm run build output pasted in the report — evidence: npm run build / typecheck / lint
- [ ] **P1-02** Sign-in: OTP (E1.01/E1.02) then TOTP (E1.03) issues tokens only after both factors when MFA_ENFORCED=true; with false, non-privileged flow unchanged — evidence: test/mfa.e2e-spec.ts
- [ ] **P1-03** Enrolment AU-08 shows the QR/manual key once, confirms the first code and shows 8 backup codes once; codes stored hashed; TOTP secret encrypted (AES-256-GCM) — evidence: mfa.e2e-spec.ts + DB inspection in report
- [ ] **P1-04** A reused TOTP step and a used backup code are rejected; 5 wrong codes lock the challenge (AU-10) — evidence: totp.spec.ts, mfa.e2e-spec.ts
- [ ] **P1-05** Recovery AU-03→AU-04→(admin approves on A-08)→AU-05→AU-06 works end to end; the public endpoint answers the same for unknown numbers — evidence: iam.e2e-spec.ts, e2e/auth.spec.ts
- [ ] **P1-06** Idle timeout (ADMIN_IDLE_TIMEOUT_MINUTES) shows AU-11 and returns to the previous screen after sign-in — evidence: e2e/session.spec.ts
- [ ] **P1-07** A-08: list staff, add by phone with roles (invite SMS recorded by the development adapter), change roles, suspend/revoke with reason, reset two-step, edit the matrix with reason; SUPER_ADMIN role immutable; last Super Admin cannot be removed — evidence: iam.e2e-spec.ts, e2e/access.spec.ts
- [ ] **P1-08** Every new endpoint returns 401 without a token and 403 without its permission (generated authz test) — evidence: test/iam.e2e-spec.ts authz block
- [ ] **P1-09** Every Phase 1 privileged action writes an audit row with actor, action, entity and reason; audit integrity check still valid — evidence: audit query in report + /audit-logs/integrity
- [ ] **P1-10** Shell: app switcher, module rail driven by platformPermissions, environment badge from E1.23 showing mock adapters; S-03 lists every screen ID in this roadmap exactly once — evidence: src/screens/registry.test.ts, e2e/access.spec.ts
- [ ] **P1-11** AU-12: opening a screen without permission shows 403 with Request access (E1.20); the request appears on A-08 — evidence: e2e/access.spec.ts
- [ ] **P1-12** Command Centre uses packages/web-session; its vitest and Playwright suites pass unchanged in count — evidence: command-centre npm test, npm run test:e2e
- [ ] **P1-13** Golden path GP-1 passes; axe reports 0 violations (light and dark) on every Phase 1 screen — evidence: e2e/golden-path.spec.ts, e2e/a11y
- [ ] **P1-14** CLAUDE.md exists with rules, commands, conventions, screen-ID map and pointer to this roadmap; CI workflow for admin-finance added — evidence: CLAUDE.md, .github/workflows/web-admin-finance-ci.yml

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
2. Web: in `bellnova-web/packages/ui`, `bellnova-web/admin-finance` and `bellnova-web/command-centre`: `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build && npm run test:e2e`; `npm run api:check` where present. Paste the summary lines.
3. Export the OpenAPI document (`.\infrastructure\scripts\export-openapi.ps1`), regenerate web types, and confirm `api:check` passes.
4. Update the roadmap `docs/roadmap/belnova-admin-console-roadmap.html`: in the `ENDPOINTS` array set `status` (Planned or Extend → Built, or Verified when an acceptance test proves it) and correct the three "where to find it" paths for every endpoint of this phase; in `SCREENS` correct the test file paths.
5. Tick in the roadmap only the acceptance criteria that have real evidence: set those ids to `true` in the `ACCEPTANCE_DONE` object (e.g. `"P1-01": true`). Leave the rest false and explain why in the report.
6. Write `docs/phases/phase-1-report.md` from template J (scope delivered vs planned, acceptance table with evidence, measured test counts with commands and output, security checks, open decisions, rollback notes).
7. Update `CLAUDE.md` with anything Phase 2 needs (new commands, conventions, gotchas).
8. Do not commit or push unless I ask. Do not start Phase 2.
