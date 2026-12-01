# Technology Decisions

Each decision records context, choice and consequences. New frameworks or major libraries
need a new entry here before they are introduced.

---

## ADR-001: One repository, three areas, centralised backend (APPROVED)

**Status.** Approved by the project lead on 2026-11-27. Applies to all milestones and may only
be changed by a new approved decision.

**Decision.**

1. One GitHub repository, `Sriainfotech/Bellnova`, with exactly three development areas:

   | Area                | Contents                                                                                            | Technology                  |
   | ------------------- | --------------------------------------------------------------------------------------------------- | --------------------------- |
   | `bellnova-backend/` | The complete, centralised backend                                                                   | NestJS, Node.js, TypeScript |
   | `bellnova-web/`     | Four separate web apps: Hospital Portal, Command Centre, Fleet Owner Portal, Admin & Finance Portal | React / Next.js, TypeScript |
   | `bellnova-mobile/`  | Two separate apps: Patient App, Ambulance Partner App                                               | Flutter, Dart               |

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

---

## ADR-002: How the web apps hold the session in production (ACCEPTED, INTERIM)

**Status.** **Accepted (interim)** by the project lead on 2026-12-01, for **development and staging
only**. It is a **temporary exception to ADR-001 point 4** (no backend-for-frontend). The exception is
**removed under option A** (the backend sets the cookie) as soon as Bellnova's domain and hosting are
confirmed (OQ-005); production should not go live on option B without a new decision. Until then the
exception is kept narrow by a test: `src/app/session/session-routes.test.ts` fails if any route other
than the four token routes appears under `/session/*`, and the routes may do nothing but move tokens.

**Accepted risk (2026-12-01).** Combining concurrent refresh requests (the single-flight in
`src/server/single-flight.ts`) happens **per server instance**. With several web instances, two tabs'
simultaneous renewals can reach different instances and both call the backend with the same single-use
token; **only Web Locks then protects a single browser** (one tab renews at a time). Browsers without Web
Locks, or a tab that was suspended and wakes up with an old token, can still be signed out in that case.
This is accepted for development and staging (one instance) and disappears under option A, where the API
alone decides.

**Context.** The backend issues a short-lived access token and a **single-use** refresh token in the
response body (the same contract the mobile apps use). A browser must keep the refresh token where page
scripts cannot read it, otherwise one script-injection bug steals a long-lived credential. That means an
HTTP-only cookie, and something has to set that cookie.

**Options.**

|                     | A. Backend sets the cookie (same site)                                                                                                                                       | B. A Next.js server route sets the cookie (current)                                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| How                 | Web at `app.example.com`, API at `api.example.com` (same registrable domain). The backend gets a cookie variant of login/refresh/logout. The browser calls the API directly. | Each web app has four tiny server routes (`/session/*`) that forward to the backend and keep the refresh token in a cookie scoped to the web origin. |
| ADR-001             | Fits: no web server code at all.                                                                                                                                             | Stretches point 4: a "backend-for-frontend", but with **no business logic** (token transport only).                                                  |
| Hosting             | Needs the web and API on one site. Not possible if they end up on unrelated domains.                                                                                         | Works with any hosting, as long as the web server can reach the API.                                                                                 |
| Backend work        | New cookie endpoints, CORS with credentials, CSRF protection, cookie-based session tests.                                                                                    | None.                                                                                                                                                |
| Cookie              | `Domain=.example.com`, shared with every subdomain (wider exposure).                                                                                                         | Host-only, `Path=/session`, `__Secure-` prefix in production (smaller exposure).                                                                     |
| Several web servers | Not an issue: the API is the only authority.                                                                                                                                 | The single-flight protection is per process (see below).                                                                                             |
| Mobile apps         | Unchanged.                                                                                                                                                                   | Unchanged.                                                                                                                                           |

**Decision (proposed).** Use **B for now** and design it so that **A can replace it** without touching any
screen: all token handling is behind `/session/*` and `src/auth/token-store.ts`. Revisit when hosting is
decided (OQ-005). If the web apps and API end up on one site, prefer A, because it removes the web server
routes entirely.

**Rules for B (what the code does today).**

1. Cookie `bn_rt` (`__Secure-bn_rt` in production): `HttpOnly`, `SameSite=Strict`, `Secure` in production,
   `Path=/session`, host-only. The access token lives in browser memory only.
2. Session routes accept only JSON and a same-host `Origin` (on top of `SameSite=Strict`).
3. The routes contain **no business logic**: no permission checks, no data. Anything else belongs in the
   backend. The four routes are the same in every web app and move to a shared package when the second
   portal is built.
4. **Concurrent renewals.** Refresh tokens work once, so two tabs renewing together could end the session.
   Chosen fix, in order: (a) **Web Locks**, one tab renews at a time; (b) a **BroadcastChannel**, so the
   tab that renewed shares the new access token (same origin, memory only) and everyone learns about
   sign-out at once; (c) the refresh route serves concurrent requests carrying the same token with **one**
   backend call. A short **grace window in the backend** was rejected: it weakens reuse detection (the
   control that ends a session when a stolen token is replayed) for every client, including mobile, to
   solve a browser-only race.
5. **Deployment requirements for B:** TLS everywhere; the web server must reach the API over a private
   network; with several web instances, route a user's `/session/*` calls to the same instance (the
   single-flight map is per process) or accept the risk above; the CSP `connect-src` must list the API
   origin.
6. **Guard against growth.** Only `logout`, `otp-request`, `refresh` and `verify` exist under `/session`,
   enforced by a test. Adding anything there needs a new decision.
7. **Error reports** use an **allowlist** (error type, route name, request id, status code, stack frames);
   see `src/observability/error-tracker.ts`.

**Consequences.** Four extra routes per web app to maintain until A becomes possible. The browser keeps
working in several tabs and across reloads. A script-injection bug can use the access token for its
short lifetime but can never steal the refresh token.
