# Technology Decisions

Each decision records context, choice and consequences. New frameworks or major libraries
need a new entry here before they are introduced.

---

## ADR-001: One repository, three areas, centralised backend (APPROVED)

**Status.** Approved by the project lead on 2026-11-27. Applies to all milestones and may only
be changed by a new approved decision.

**Decision.**

1. One GitHub repository, `Sriainfotech/Bellnova`, with exactly three development areas:

   | Area | Contents | Technology |
   |---|---|---|
   | `bellnova-backend/` | The complete, centralised backend | NestJS, Node.js, TypeScript |
   | `bellnova-web/` | Four separate web apps: Hospital Portal, Command Centre, Fleet Owner Portal, Admin & Finance Portal | React / Next.js, TypeScript |
   | `bellnova-mobile/` | Two separate apps: Patient App, Ambulance Partner App | Flutter, Dart |

2. All six applications communicate with the backend **only** through secured, versioned
   APIs (`/api/v1/...`, see [API_CONVENTIONS.md](../api/API_CONVENTIONS.md)).
3. **All** business logic, authentication, authorisation, dispatch, pricing, payments,
   database operations and audit functionality live in the backend. Web and mobile apps
   present data and collect input. They never duplicate these rules and never access the
   database directly.
4. No separate backend repositories, and no additional backends such as Next.js API routes
   containing business logic or "backend-for-frontend" services.
5. The web and mobile applications are implemented only in their planned milestones.

**Consequences.** PR reviews reject business rules found in web or mobile code. Next.js
server features may be used only for rendering and for forwarding requests to the backend,
never for business logic or data storage.

---

## TDR-001: NestJS 11 (CommonJS) rather than NestJS 12

**Context.** The master instructions specify NestJS with TypeScript. On 2026-11-27 the latest
major is NestJS 12 (released 2026-08), which ships as **ESM-only**. NestJS 11 is CommonJS and
still receives patches (11.2.12 was published 2026-11-25).

**Decision.** Use NestJS 11.

**Reasons.** Mature, well-understood CommonJS tooling (Jest, ts-node, the TypeORM CLI) with no
ESM interop risk at project start; still maintained.

**Consequences.** Plan an upgrade to NestJS 12 as a dedicated, tested change once the ESM
tooling story has settled.

---

## TDR-002: TypeORM 1.x

**Context.** The master instructions specify TypeORM. The `latest` npm tag is 1.1.3; the 0.3.x
line is tagged `legacy`, and 0.3.31 pulls in `glob`/`minimatch` versions with moderate
advisories (GHSA-3g3m-2fjr-6pw4, GHSA-g3hv-75wg-m249). `@nestjs/typeorm` 11 supports TypeORM 1.x.

**Decision.** Use TypeORM 1.x.

**Consequences.**
- `npm audit --omit=dev` is clean.
- Migrations are registered explicitly in `src/database/migrations/index.ts`, because
  glob-based loading produced invalid paths on Windows under Jest. A unit test enforces the
  registry.

---

## TDR-003: No Nest CLI; plain `tsc` + `node --watch`

**Context.** `@nestjs/cli` 11 depends on `glob`/`minimatch` versions with moderate advisories;
the only fix is the ESM-only CLI 12.

**Decision.** Build with `tsc -p tsconfig.build.json`. Develop with
`node --watch -r ts-node/register/transpile-only src/main.ts`.

**Consequences.** Fewer dependencies and a clean full `npm audit`. Code generators
(`nest g ...`) are not available, so modules are created by hand following the existing
layout.

---

## TDR-004: PostgreSQL 17 + PostGIS 3.5

**Decision.** Docker image `postgis/postgis:17-3.5` for local development and CI.

**Reasons.** PostGIS is required for GPS, service zones and distance-based dispatch. PostgreSQL
17 is widely available on managed cloud databases.

**Consequences.** Production must use a managed PostgreSQL offering that supports the
`postgis`, `pgcrypto` and `citext` extensions.

---

## TDR-005: Redis 7.4, never the system of record

**Decision.** Docker image `redis:7.4-alpine`, client `ioredis`.

**Intended uses:** caching reconstructable reads; rate limits and OTP attempt counters;
latest-known GPS positions and presence; background job queues.

**Not allowed:** being the only store of bookings, dispatch decisions, trips, payments,
settlements or audit records. Those are always written to PostgreSQL first.

**Client behaviour.** The offline queue is disabled and retries per request are capped at 1,
so commands fail fast instead of piling up while Redis is unavailable.

---

## TDR-006: Configuration validated with class-validator

**Decision.** The environment schema is a `class-validator` class (`src/config/env.validation.ts`),
reusing the library already used for request DTOs instead of adding Joi or Zod.

**Production safeguards.** In `staging`/`production` the app refuses to start unless database
TLS is on, logs are JSON, and the database and Redis passwords are real secrets (16+
characters, no placeholder text). Error messages name variables, never values.

---

## TDR-007: Logging with Nest ConsoleLogger

**Decision.** Use Nest's built-in `ConsoleLogger` (with `json: true` in deployed environments)
instead of adding pino or winston for now.

**Consequences.** Request logs include method, path without query string, status, duration
and correlation ID. Revisit if log shipping needs richer structured fields.

---

## TDR-008: Local host ports 55432 (PostgreSQL) and 56379 (Redis)

**Context.** Developer machines often already run PostgreSQL or Redis on the default ports,
as the first development machine did.

**Decision.** Docker Compose publishes on `127.0.0.1:55432` and `127.0.0.1:56379` by default
(configurable in `infrastructure/docker/.env`).

---

## TDR-009: Web on React/Next.js; mobile on Flutter

**Decision.** As specified in the master instructions and confirmed by the project lead on
2026-11-27 (see TD-001 in [OPEN_QUESTIONS.md](../requirements/OPEN_QUESTIONS.md)).
Implementation starts after the backend foundation and API contracts are in place.

---

## TDR-012: Socket.IO for real-time, with the Redis adapter

**Decision (M5-D4).** `@nestjs/platform-socket.io` (Socket.IO 4.x) in namespace `/realtime`, with
`@socket.io/redis-adapter` so events reach clients on every server (DRD §8 horizontal scaling).

**Why.** Automatic reconnection, rooms, and official Flutter and web clients; plain WebSockets would
mean hand-building all three.

**Consequences.**
- Authorisation is enforced by the gateway, not by the HTTP guards, which skip WebSocket traffic.
- Delivery is best effort, and REST remains the source of truth.
- Mobile and web clients must send `auth.token` and re-subscribe after reconnecting.

---

## TDR-011: In-process domain events between modules

**Context.** Billing must react to dispatch (booking created, trip completed, closed without trip)
without dispatch depending on billing.

**Decision.** A small in-process `DomainEvents` bus (`src/common/events/domain-events.ts`).
- Events are published **after** the originating transaction commits.
- Handler failures are logged and never affect the publisher.
- Billing handlers are idempotent; anything they cannot finish appears in the finance review queue.

**Consequences.** Delivery is best-effort and in-memory. It is replaced by the durable job queue
(DRD §8) when that technology is chosen.

---

## TDR-010: S3-compatible object storage; SeaweedFS for local development

**Context.** FTS §12 requires object storage for documents. Milestone 2 stores compliance
evidence (document scans, vehicle photos). The project lead chose S3-compatible storage with
MinIO locally (M2-D3). On 2026-11-30, MinIO community images on Docker Hub and Quay required
registry authentication to pull, so they can't be the default for every developer.

**Decision.**
- The backend uses `@aws-sdk/client-s3` against any S3-compatible service (`STORAGE_ENDPOINT`;
  leave it empty for AWS S3).
- Local development and CI run **SeaweedFS 4.53** (`chrislusf/seaweedfs`, Apache-2.0), with
  authenticated S3 access only.

**Rules.**
- Objects are private. Files are streamed through the API after an authorisation check, and
  every download is audited.
- Keys contain only IDs.
- File types are detected from content (PDF, JPEG, PNG only), with a size limit
  (`STORAGE_MAX_UPLOAD_MB`).
- In staging/production, `STORAGE_SERVER_SIDE_ENCRYPTION=true` (encryption at rest) and an
  https endpoint are enforced at startup.

**Consequences.**
- The production provider follows the hosting decision (OQ-005). AWS S3 and most clouds' S3
  APIs work without code changes.
- Malware scanning of uploads is not yet implemented and should be added before go-live.
