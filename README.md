# Bellnova — Emergency & Medical Mobility Platform

Bellnova coordinates emergency and scheduled medical transport between patients,
ambulance partners, hospitals and an operations command centre.

> **Status: Milestone 1 — Project Foundation (backend foundation complete; awaiting push and review).**
> Infrastructure, requirements analysis, OTP authentication, organisation isolation, RBAC and the
> tamper-evident audit log are implemented and tested. Go-live blockers: production SMS provider
> (OQ-004) and privileged MFA (OQ-007). See [docs/requirements/OPEN_QUESTIONS.md](docs/requirements/OPEN_QUESTIONS.md).

## Repository layout

This is a single repository (monorepo) holding three independently buildable codebases.

```text
Bellnova/
├── bellnova-backend/        NestJS + TypeScript API (modular monolith)   ← active
├── bellnova-web/            React / Next.js web surfaces                 ← planned
│   ├── hospital-portal/
│   ├── command-centre/
│   ├── fleet-portal/
│   └── admin-finance/
├── bellnova-mobile/         Flutter apps                                 ← planned
│   ├── patient-app/
│   └── partner-app/
├── docs/                    Requirements, architecture, API, DB, security, dev, deployment
├── infrastructure/
│   ├── docker/              Local PostgreSQL/PostGIS + Redis (Docker Compose)
│   └── scripts/             Windows PowerShell helper scripts
└── .github/                 CI workflows, PR and issue templates
```

Details: [docs/architecture/MONOREPO_STRUCTURE.md](docs/architecture/MONOREPO_STRUCTURE.md).

## Technology

| Area | Choice |
|---|---|
| Backend | Node.js 22, TypeScript, NestJS 11, REST + OpenAPI |
| Database | PostgreSQL 17 + PostGIS 3.5, TypeORM 1.x (migrations only) |
| Cache / jobs | Redis 7.4 (never the system of record) |
| Object storage | S3-compatible (SeaweedFS locally) for compliance evidence |
| Web | React with Next.js, TypeScript (later milestone) |
| Mobile | Flutter / Dart for Android and iOS (later milestone) |
| Tooling | Docker Desktop, GitHub Actions, ESLint, Prettier, Jest |

Rationale: [docs/architecture/TECHNOLOGY_DECISIONS.md](docs/architecture/TECHNOLOGY_DECISIONS.md).

## Quick start (Windows, PowerShell)

Prerequisites: Git, Node.js 22 LTS, Docker Desktop (running).

```powershell
git clone https://github.com/Sriainfotech/Bellnova.git
cd Bellnova

# 1. Start PostgreSQL/PostGIS and Redis (creates infrastructure\docker\.env on first run)
.\infrastructure\scripts\dev-up.ps1

# 2. Install and configure the backend
cd bellnova-backend
npm ci
Copy-Item .env.example .env

# 3. Apply database migrations and start the API
npm run migration:run
npm run admin:bootstrap -- +919900000001   # first Super Admin (fictitious number)
npm run start:dev
```

Then open:

- Liveness: <http://localhost:3000/api/health/live>
- Readiness (DB + Redis): <http://localhost:3000/api/health/ready>
- API docs (Swagger): <http://localhost:3000/api/docs>

Full guide: [docs/development/SETUP.md](docs/development/SETUP.md).

## Documentation index

| Topic | Document |
|---|---|
| **Milestone 1 completion report** | [docs/milestones/MILESTONE_1_REPORT.md](docs/milestones/MILESTONE_1_REPORT.md) |
| Requirements status and open questions | [docs/requirements/](docs/requirements/) |
| System architecture | [docs/architecture/SYSTEM_ARCHITECTURE.md](docs/architecture/SYSTEM_ARCHITECTURE.md) |
| Backend modules | [docs/architecture/BACKEND_MODULES.md](docs/architecture/BACKEND_MODULES.md) |
| Security architecture | [docs/architecture/SECURITY_ARCHITECTURE.md](docs/architecture/SECURITY_ARCHITECTURE.md) |
| API conventions | [docs/api/API_CONVENTIONS.md](docs/api/API_CONVENTIONS.md) |
| Database and migrations | [docs/database/DATABASE.md](docs/database/DATABASE.md) |
| Development setup | [docs/development/SETUP.md](docs/development/SETUP.md) |
| Git workflow | [docs/development/GIT_WORKFLOW.md](docs/development/GIT_WORKFLOW.md) |
| Deployment | [docs/deployment/README.md](docs/deployment/README.md) |
| Contributing | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Confidentiality

This repository contains a client project. Client source documents (FTS, DRD) are
kept out of version control by `.gitignore`. Never commit credentials, real patient
data or `.env` files.
