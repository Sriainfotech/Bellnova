# BELLNOVA: Team Context

Last updated: 2026-12-01. This is the single page a new team member (or a new Claude Code session) reads first.
Detailed material lives in `docs/`; this file says where we are, what is done, what is left, and the rules.

## 1. What this is

**Bellnova** is an emergency and medical mobility platform (ambulance booking, dispatch, partner fleets,
hospitals, billing, incidents). Built for a real client from their FTS and DRD documents.

- Repository: `https://github.com/Sriainfotech/Bellnova.git` (origin; the only remote). **Never push to any
  other remote. Never force-push `main`.**
- Git author: `gdurgaprasad03`. Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## 2. Architecture (ADR-001, fixed, do not change the stack)

One repository, three areas:

| Area | Technology | Status |
|---|---|---|
| `bellnova-backend/` | NestJS 11, TypeScript, PostgreSQL 17 + PostGIS, Redis, S3-compatible storage (SeaweedFS locally), Socket.IO | **Complete for the MVP scope** (M1 to M6) plus M7 additions |
| `bellnova-web/` | Next.js 16 / React 19: 4 apps planned (command-centre, hospital-portal, fleet-portal, admin-finance) + shared `packages/ui` | **Command Centre in progress** (M7a to M7c done); the other 3 not started |
| `bellnova-mobile/` | Flutter: patient-app and partner-app | **Not started** (folders and READMEs only) |

Rules: **all business logic, authorisation, dispatch, pricing, payments, audit live in the backend only.** Web and
mobile apps display and collect input; they never decide eligibility, ranking, permissions, fares or state changes.
Migrations only (`synchronize` is always false). Money in integer paise. Tamper-evident append-only audit log.
No secrets in Git. Never invent client business rules: record them in `docs/requirements/OPEN_QUESTIONS.md`.

ADR-002 (accepted as interim): the web apps keep the refresh token in an HTTP-only cookie through four tiny
Next.js `/session/*` routes (token transport only, guarded by a test). Temporary exception to ADR-001 point 4;
to be replaced by option A (the backend sets the cookie) once the domain and hosting are confirmed.

## 3. Done so far

### Backend (milestones M1 to M6), all tested

| M | What |
|---|---|
| M1 | Foundation: mobile-number OTP login for everyone, 10 roles and permissions, organisations, tamper-evident audit log, CI |
| M2 | Fleet and compliance: vehicles, crew, documents, expiry sweep, eligibility |
| M3 | Bookings and dispatch: 12-state booking machine, sequential offers, driver trip flow, command-centre data |
| M4 | Fares, invoices, payments, ledgers, settlements, reconciliation (integer paise, configurable, gateway stand-in) |
| M5 | Notifications and real-time (Socket.IO), event processor with durable cursors, dev adapters |
| M6 | Incidents, escalation, complaints, feedback, escalation board |

### Web: Command Centre (`bellnova-web/command-centre`) and shared UI (`bellnova-web/packages/ui`)

| Slice | What |
|---|---|
| M7a (+ review fixes) | Sign-in, guards driven by backend `platformPermissions`, shell, typed API client generated from OpenAPI, cross-tab session renewal (Web Locks + BroadcastChannel + single-flight), axe checks, shared design system with Storybook, error-tracking adapter (allowlist), CI |
| M7b | Live operations: KPIs, segmented queue (server-side paging and filtering), booking detail and timeline, live updates with polling fallback, stale data never shown as current; free text never in unaudited views; patient contact only after an audited "show" |
| M7b follow-ups | Socket re-auth and reconnect after server disconnects, jitter and capped backoff, server-time freshness, volume seed |
| M7c | Dispatch console: candidates ranked or excluded with every backend reason, offer, reassign (reason), supervisor override (reason, audited), Idempotency-Key on every action, conflict handling between two dispatchers, labelled stand-in map behind an adapter |

### Test status (last full runs, 2026-12-01)

Backend: 234 unit, 214 end-to-end. Shared UI: 17. Command Centre: 132 unit/component, 54 Playwright (real backend,
real sign-in limits, axe light and dark). Every response the web app reads has a documented schema
(`npm run api:coverage`), and real responses are validated against the OpenAPI schemas in backend e2e tests.

## 4. Remaining work

**Web, Command Centre (user reviews each slice before the next, one commit per slice):**

- **M7d** Escalation board and incident workflow: acknowledge, investigate, resolve, supervisor-only close, live alerts.
- **M7e** Supervisor audit view, accessibility pass (axe 0 violations everywhere), large-screen (control-room) layout.

**Other apps (not started, in suggested order):** Patient App (Flutter), Partner App (Flutter), Hospital Portal,
Fleet Owner Portal, Admin and Finance (Next.js). Reuse `@bellnova/ui` and the generated-client approach.

**Backend items not built:** real providers (SMS, push, payments, maps/ETA, error tracking: none chosen), pickup
OTP, scheduled bookings, privileged-user MFA (OQ-007, go-live blocker), KPI reporting endpoints, staffed SOS,
masked calling/chat, e-mail, retention and purge jobs, cancel/fail in the console UI, backend-set web cookie (ADR-002 option A).

**Process:** the GitHub Actions workflows (`backend-ci.yml`, `web-command-centre-ci.yml`) have never run on GitHub.
Verify them after the first push.

## 5. Open questions waiting for the client (`docs/requirements/OPEN_QUESTIONS.md`)

OQ-004 SMS/OTP provider and policy · OQ-007 privileged MFA (go-live blocker) · OQ-011 MVP vs phase 2 ·
OQ-015 management decisions (merchant of record, maps, emergency classification) · OQ-018 compliance rules ·
OQ-019 dispatch defaults · OQ-020 fare formula and GST · OQ-021 notification wording and languages ·
OQ-022 incident/complaint/escalation defaults · OQ-023 console access and session policy (incl. wall-display
session) · OQ-024 live-operations definitions (segments, KPIs, freshness) · OQ-025 dispatch console decisions.

## 6. Run it locally (Windows, PowerShell)

```powershell
.\infrastructure\scripts\dev-up.ps1            # PostgreSQL/PostGIS, Redis, object storage (Docker)
cd bellnova-backend; npm install; npm run migration:run
npm run seed:demo-staff                        # fictional staff, Demo Hospital, Demo Fleet (see command-centre README)
npm run start:dev                              # API on http://localhost:3000, OpenAPI at /api/docs
cd ..\bellnova-web\packages\ui; npm install    # shared design system (npm run storybook)
cd ..\command-centre; npm install; npm run dev # http://localhost:3002
```

Dev sign-in code is `DEV_OTP_CODE` in the backend `.env`. Everything in one command:
`.\infrastructure\scripts\backend-verify.ps1 -E2E` and `.\infrastructure\scripts\web-verify.ps1 -E2E`.
Other scripts: `export-openapi.ps1` (refresh `docs/api/openapi.json` and the web types),
`npm run seed:volume` (500 bookings and 100 vehicles; `-- --remove` cancels it), `npm run test-support:reset-otp`.

## 7. Conventions and gotchas

- Web types are **generated** from `docs/api/openapi.json`; never hand-write API types. Add response DTOs in the
  backend for any endpoint a screen uses, re-export, regenerate. OpenAPI 3.0: no nullable **objects** (flatten).
- Unaudited views (queue, timeline, live events) carry **no free text** or personal data.
- Dispatch actions carry an Idempotency-Key; the UI never repeats a state change without its key.
- Every new screen needs a Playwright test calling `expectNoA11yViolations` (light and dark) and keyboard operation.
- Stand-ins (sign-in code, map, error reporting) are always labelled on screen.
- Browser tests keep the backend's real OTP limits and reset local counters per test; run the backend with
  `AUTH_ACCESS_TOKEN_TTL_SECONDS=60` for the token-lifetime test (the verify script does this).
- The shared test database is never reset: suites isolate themselves. History tables are append-only.
- Realtime: the client must wait for the server's `ready` event before subscribing.
- Port 3000 must be free for the backend (another project's dev server on IPv6 once broke a run).
- Tooling quirk: long inline `bash`/`node -e` scripts with mixed quotes fail; write files with the editor tools.

## 8. Branches and pushing

Stacked branches, each on top of the previous: `main` (M0 structure) → `chore/milestone-1-foundation` →
`feature/backend-m2-fleet-compliance` → `feature/backend-m3-booking-dispatch` → `feature/backend-m4-fares-ledgers` →
`feature/backend-m5-notifications-realtime` → `feature/backend-m6-incidents-complaints` →
`feature/web-m7-command-centre` (current). Open pull requests in that order, each against the previous branch.

## 9. Key documents

`docs/milestones/MILESTONE_*_PLAN.md` (one per milestone, with verification) · `docs/architecture/` (system,
modules, security, ADRs in `TECHNOLOGY_DECISIONS.md`) · `docs/api/` (conventions, `openapi.json`) ·
`docs/requirements/` (analysis, traceability, open questions) · `docs/development/` (setup, git workflow) ·
`bellnova-web/command-centre/README.md` and `bellnova-web/packages/ui/README.md`.
