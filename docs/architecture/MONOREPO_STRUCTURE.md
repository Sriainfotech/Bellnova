# Monorepo Structure

> **Approved architecture (ADR-001, confirmed by the project lead on 2026-11-27).** This
> structure is fixed for all milestones. See
> [TECHNOLOGY_DECISIONS.md](TECHNOLOGY_DECISIONS.md#adr-001-one-repository-three-areas-centralised-backend-approved).

Bellnova uses **one Git repository** (`Sriainfotech/Bellnova`) with three independently
buildable codebases. There are no nested Git repositories and no root-level package manager
workspace. Each application owns its own dependencies and lockfile.

```text
Bellnova/
├── bellnova-backend/            NestJS API — own package.json / package-lock.json
├── bellnova-web/
│   ├── hospital-portal/         Next.js app (planned)
│   ├── command-centre/          Next.js app (Milestone 7, in progress)
│   ├── packages/ui/             Shared web design system (@bellnova/ui) + Storybook
│   ├── fleet-portal/            Next.js app: Fleet Owner Portal (planned)
│   └── admin-finance/           Next.js app (planned)
├── bellnova-mobile/
│   ├── patient-app/             Flutter app (planned)
│   └── partner-app/             Flutter app (planned)
├── docs/
│   ├── requirements/            Client documents (local only), analysis, traceability, open questions
│   ├── architecture/            This folder
│   ├── api/                     API conventions; exported OpenAPI contracts
│   ├── database/                Database and migration guide
│   ├── security/                Security policies and reviews
│   ├── development/             Setup and Git workflow
│   └── deployment/              Environments and release process
├── infrastructure/
│   ├── docker/                  docker-compose.yml for local PostgreSQL/PostGIS + Redis
│   └── scripts/                 PowerShell scripts (dev-up, dev-down, backend-verify)
└── .github/                     CI workflows, PR template, issue templates
```

## Rules

1. **Independent builds.** Each application installs, tests and builds from its own folder.
   CI workflows are scoped by path, so a backend change never triggers a mobile build, and
   the reverse.
2. **Dependencies stay local.** Never add an application's dependency at the repository root.
3. **Business logic lives only in the backend.** Web and mobile apps call the API and never
   duplicate rules such as eligibility, pricing, permissions or state transitions.
4. **Shared code has an owner.** Code shared between applications is added only when a real
   need appears, in a clearly named package with its owner and consumers documented here:
   - **Web:** a shared UI and API-client package under `bellnova-web/` (for example
     `bellnova-web/shared/`), consumed by the four portals.
   - **Mobile:** a shared Dart package under `bellnova-mobile/` (for example
     `bellnova-mobile/packages/bellnova_core/`), consumed by both apps.
   - **API types:** generated from the backend's OpenAPI document, never hand-copied.
5. **No cross-application imports by relative path** (for example a web app importing
   `../../bellnova-backend/src/...`). Integration happens only through the published API
   contract.

## Branch protection and CI

See [../development/GIT_WORKFLOW.md](../development/GIT_WORKFLOW.md).
