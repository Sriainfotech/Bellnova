# Milestone 1 — Project Foundation: Completion Report

| Item | Value |
|---|---|
| Branch | `chore/milestone-1-foundation` (not yet pushed or merged) |
| Report date | 2026-11-30 |
| Scope | Master Development Instructions, Milestone 1 (Tasks 1–7, CI, documentation) |
| Overall status | **COMPLETED** for backend foundation. Two client decisions block **production go-live** (not development): OQ-004 and OQ-007. |

---

## A. Repository report

### Final structure

```text
Bellnova/
├── bellnova-backend/            NestJS 11 + TypeScript API (modular monolith)  ← implemented
│   ├── src/
│   │   ├── bootstrap/           HTTP pipeline (helmet, CORS, /api prefix, versioning, validation, Swagger)
│   │   ├── config/              Validated environment schema with production safeguards
│   │   ├── common/              Correlation IDs, request logging, standard errors
│   │   ├── database/            TypeORM options, CLI data source, migrations (+ registry, check)
│   │   ├── redis/               Shared Redis client + health indicator
│   │   ├── health/              /api/health/live, /api/health/ready
│   │   ├── modules/             users, roles, organizations, auth, access-control, audit, account
│   │   └── cli/                 bootstrap-super-admin
│   └── test/                    End-to-end suites (app, infrastructure, identity)
├── bellnova-web/                hospital-portal, command-centre, fleet-portal, admin-finance  (READMEs only)
├── bellnova-mobile/             patient-app, partner-app                                       (READMEs only)
├── docs/                        requirements, architecture, api, database, security, development,
│                                deployment, milestones
├── infrastructure/
│   ├── docker/                  docker-compose.yml (PostGIS 17-3.5, Redis 7.4) + init script
│   └── scripts/                 dev-up.ps1, dev-down.ps1, backend-verify.ps1
├── .github/                     backend-ci.yml, PR template, issue templates
├── .gitignore  .gitattributes  .editorconfig  README.md  CONTRIBUTING.md
```

### Size

129 tracked files: 60 backend source files (~3,800 lines), 10 unit-test files, 3 end-to-end
suites, and 20+ documents.

### Applications initialised

| Application | State |
|---|---|
| bellnova-backend | Implemented, tested and documented |
| 4 web portals, 2 mobile apps | Folder structure and boundary documentation only, as Milestone 1 requires (ADR-001) |

### Backend modules created

| Module | Responsibility |
|---|---|
| config, common, database, redis, health | Infrastructure foundation |
| users | User accounts |
| roles | 10 DRD roles + permission catalogue (seeded data) |
| organizations | Platform / hospital / fleet-partner organisations and memberships |
| auth | Mobile OTP login, sessions, access and refresh tokens |
| access-control | Global deny-by-default authorisation, organisation isolation, platform override |
| audit | Append-only, hash-chained audit log + read and integrity APIs |
| account | `/users/me` self-service |

### Commits (chronological)

```text
5227325 chore(repo): initialise Bellnova monorepo structure
6b07ab5 feat(infra): add local PostgreSQL/PostGIS and Redis services
1ffba65 feat(backend): bootstrap NestJS foundation with database and Redis
1104251 ci: add backend CI workflow and GitHub templates
d026d4f docs: add architecture, API, database, development and security docs
176e404 docs(requirements): add requirements analysis, traceability and open questions
0d95058 feat(backend): add OTP authentication, organisation isolation, RBAC and audit
4660ead docs: document identity, access control and audit; record OQ-003/OQ-016 decisions
```

---

## B. Architecture report

| Topic | Summary | Detail |
|---|---|---|
| Decisions | One repo, three areas, all business logic in the backend (ADR-001). NestJS 11 (CommonJS; v12 is ESM-only), TypeORM 1.x, PostgreSQL 17 + PostGIS 3.5, Redis 7.4, no Nest CLI (clean audit). | [TECHNOLOGY_DECISIONS.md](../architecture/TECHNOLOGY_DECISIONS.md) |
| Database foundation | Migrations only (`synchronize` hard-coded off), explicit migration registry with a guard test, reversible migrations, separate `bellnova_test` database, `migration:check` gate | [DATABASE.md](../database/DATABASE.md) |
| Authentication | Mobile OTP for every user (OQ-016) behind a provider abstraction; HMAC-hashed codes; attempt, cooldown and hourly limits; short JWT access tokens re-checked against the session; rotating refresh tokens with reuse detection; device/session management | [SECURITY_ARCHITECTURE.md §3](../architecture/SECURITY_ARCHITECTURE.md) |
| Organisation isolation | Organisation taken from the URL and verified against an ACTIVE membership in an ACTIVE organisation; uniform 403; body organisation IDs rejected; nested resources scoped to the URL organisation; role scope must match organisation type | [SECURITY_ARCHITECTURE.md §4](../architecture/SECURITY_ARCHITECTURE.md) |
| RBAC | 10 DRD roles (OQ-003) as data; permissions seeded per module; deny-by-default route policies; audited platform override for Super Admin | same |
| Audit | Same-transaction writes; DB triggers block UPDATE/DELETE/TRUNCATE; SHA-256 hash chain + integrity endpoint; sensitive metadata rejected | [SECURITY_ARCHITECTURE.md §5](../architecture/SECURITY_ARCHITECTURE.md) |
| API conventions | `/api/v1`, OpenAPI at `/api/docs`, standard error shape with correlation ID, Bearer auth | [API_CONVENTIONS.md](../api/API_CONVENTIONS.md) |
| Security approach | Helmet, CORS allow-list, strict validation, masked 500s, no query strings or secrets in logs, fail-fast production config, TLS to DB in production, dependency audit in CI | [SECURITY_ARCHITECTURE.md §1–2](../architecture/SECURITY_ARCHITECTURE.md) |

---

## C. Execution report

| # | Task (master instructions §5, §12) | Status | Notes |
|---|---|---|---|
| 1 | Repository initialisation | COMPLETED | Clone not possible at the time (private repo, no credentials); `git init` + `origin` per instructions |
| — | Read client documents; requirements analysis | COMPLETED | FTS + DRD received 2026-11-27; analysis, traceability (≈130 rows), 17 open questions |
| — | Architecture documentation (6 documents) | COMPLETED | Plus ADR-001 approved by the project lead |
| 2 | Backend initialisation | COMPLETED | |
| 3 | Database foundation (PostGIS, migrations, health) | COMPLETED | |
| 4 | Redis foundation | COMPLETED | |
| 5 | Identity and access foundation | COMPLETED (development) | Production SMS provider (OQ-004) and privileged MFA (OQ-007) not yet decided; both block go-live |
| 6 | Audit foundation | COMPLETED | Retention period pending OQ-006 |
| 7 | Automated tests | COMPLETED | 102 unit + 62 e2e |
| — | GitHub Actions CI | COMPLETED (not yet run on GitHub) | Runs on first push / pull request |
| — | Verify complete setup | COMPLETED | Fresh-clone verification, see section D |
| — | Push to GitHub | NOT STARTED | Awaiting project lead approval |

---

## D. Verification report

All results below were produced by commands actually run, on Windows 11, Node 22.13.1,
Docker 29.9.3.

**Fresh-clone verification (2026-11-30).** The branch was cloned into an empty temporary
folder, `.env` files were created from the committed examples, then `npm ci` and
`infrastructure\scripts\backend-verify.ps1 -E2E` were run:

| Check | Result |
|---|---|
| `npm ci` | Succeeded; **0 vulnerabilities** |
| Format (`prettier --check`) | Passed |
| Lint (`eslint --max-warnings=0`) | Passed |
| Type check (`tsc --noEmit`) | Passed |
| Unit tests | **102 passed / 102** (10 suites) |
| Build (`tsc -p tsconfig.build.json`) | Passed |
| Docker startup (`dev-up.ps1`) | PostgreSQL and Redis containers **healthy** |
| End-to-end tests | **62 passed / 62** (3 suites) |

**Additional checks run during the milestone:**

| Check | Result |
|---|---|
| Database connectivity | e2e: connects to `bellnova_test`; PostGIS distance query; `gen_random_uuid()` |
| Redis connectivity | e2e: set/get/TTL round trip; readiness reports `redis: down` (503) when Redis is stopped and recovers when it restarts |
| Backend startup | `npm run start:dev` and compiled `node dist/main.js` both start; production mode with example secrets **refuses to start** and names the variables without values |
| Health endpoints | `/api/health/live` 200; `/api/health/ready` 200 with database and Redis up |
| Migrations | `migration:run`, `migration:revert`, `migration:run` cycle; e2e reverts **all** migrations and re-applies them; `migration:check` exits 1 when pending and 0 when up to date |
| Live login smoke test | Bootstrap Super Admin → OTP request (202) → verify (200) → `/users/me` shows the platform membership; second OTP request within 60 s → 429; server log contains neither the OTP nor the phone number |
| Security tests (e2e) | Cross-organisation reads and writes denied; role-scope violations rejected; refresh-token reuse revokes the session; logout immediate; route without a policy → 403; audit UPDATE/DELETE/TRUNCATE blocked; modified audit row detected by the hash chain; no phone numbers, OTPs or tokens in audit records |

**Not yet verified:** GitHub Actions CI on GitHub (nothing pushed), deployment (no
environment exists), backup/restore (OQ-005).

---

## E. Remaining work

### Client decisions required

| ID | Decision | Impact |
|---|---|---|
| OQ-004 | SMS/OTP provider and OTP policy | **Go-live blocker.** Deployed environments refuse to start without it. |
| OQ-007 | Privileged MFA method and super-admin policy | **Go-live blocker** (FTS §14, DRD §10) |
| OQ-002 | Booking lifecycle (FTS 12 states vs DRD 8) | Blocks the booking state machine |
| OQ-009 | Which document wins when FTS and DRD conflict | Affects all conflicts |
| OQ-010 | Patient booking web surface | May amend ADR-001 |
| OQ-011 | MVP vs Phase 2 conflicts | Scope of next milestones |
| OQ-012 | Multi-organisation membership (allowed by default) | Confirmation only |
| OQ-013, OQ-014 | Guest emergency booking; who may override dispatch | Booking and dispatch milestones |
| OQ-005, OQ-006, OQ-008, OQ-015, OQ-017 | Hosting/region, audit retention, document storage, DRD §15 management decisions, mockup observations | Deployment, retention, launch, UI |

Full register: [OPEN_QUESTIONS.md](../requirements/OPEN_QUESTIONS.md).

### Technical items carried forward

- General API rate limiting (OTP limits only today).
- Scheduled clean-up of expired OTP challenges and sessions (with the job queue).
- Database role separation in production so the application cannot alter `audit_logs`.
- API for editing role permissions (roles are data, but there is no admin endpoint yet).
- Upgrade path to NestJS 12 (ESM) as a dedicated change.
- Departments/teams within hospitals (IAM-08).

### Suggested next milestone (for approval)

**Milestone 2 — Partner, fleet and compliance master data**, the foundation that dispatch
depends on:
- partner (fleet) onboarding: KYC and business details;
- vehicles with category and equipment;
- crew and credentials;
- compliance documents with Draft/Pending/Approved/Suspended/Expired states;
- object storage for evidence files;
- service zones (pending OQ-011).

Booking and dispatch would follow once OQ-002 and OQ-014 are answered.

---

## F. Developer handover

Prerequisites: Git, Node.js 22 LTS, Docker Desktop (running). Full guide:
[SETUP.md](../development/SETUP.md).

```powershell
git clone https://github.com/Sriainfotech/Bellnova.git
cd Bellnova
git checkout chore/milestone-1-foundation        # until merged into main

.\infrastructure\scripts\dev-up.ps1               # PostgreSQL/PostGIS :55432, Redis :56379

cd bellnova-backend
npm ci
Copy-Item .env.example .env
npm run migration:run
npm run admin:bootstrap -- +919900000001          # first Super Admin (fictitious number)
npm run start:dev                                  # http://localhost:3000/api/docs
```

Sign in through Swagger or PowerShell with the OTP flow. The development code is
`DEV_OTP_CODE` in `.env`.

Before every pull request: `.\infrastructure\scripts\backend-verify.ps1 -E2E`.

Key documents for a new developer, in order:
1. [README.md](../../README.md)
2. [REQUIREMENTS_ANALYSIS.md](../requirements/REQUIREMENTS_ANALYSIS.md)
3. [SYSTEM_ARCHITECTURE.md](../architecture/SYSTEM_ARCHITECTURE.md)
4. [SECURITY_ARCHITECTURE.md](../architecture/SECURITY_ARCHITECTURE.md)
5. [BACKEND_MODULES.md](../architecture/BACKEND_MODULES.md)
6. [CONTRIBUTING.md](../../CONTRIBUTING.md)
