# Backend Modules

> **Status: DRAFT.** The module list comes from the master development instructions and now
> traces to the client FTS/DRD in [REQUIREMENTS_TRACEABILITY.md](../requirements/REQUIREMENTS_TRACEABILITY.md).
> Responsibilities will be refined as open questions close.

## Module rules

1. Each domain module lives in `bellnova-backend/src/modules/<module>/` and exports a Nest
   module plus a **public service** API.
2. A module owns its tables. Other modules never inject its repositories or query its tables
   directly; they call its exported service.
3. Dependencies point in one direction only (no cycles). Cross-cutting reactions (for example
   "booking created → notify") use domain events, not direct calls back into the caller.
4. Every request-handling path passes through authentication, organisation-context
   resolution and permission checks (see [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md)).
5. Configurable business values (commission, fees, settlement frequency, refund rules,
   hospital contract rates) are **data**, never constants in code.

## Infrastructure modules (implemented)

| Module | Path | Responsibility |
|---|---|---|
| Config | `src/config/` | Validated, typed environment configuration |
| Database | `src/database/` | TypeORM connection, migrations registry, CLI data source |
| Redis | `src/redis/` | Shared Redis client |
| Health | `src/health/` | Liveness and readiness endpoints |
| Common | `src/common/` | Correlation IDs, request logging, standard errors |

## Domain modules (planned)

| # | Module | Purpose (to be confirmed against FTS/DRD) | Milestone | Status |
|---|---|---|---|---|
| 1 | `auth` | Mobile OTP login, provider abstraction, sessions, access/refresh tokens | M1 Task 5 | DONE (production SMS adapter: OQ-004; MFA: OQ-007) |
| 2 | `users` | User accounts (phone, display name, status) | M1 Task 5 | DONE |
| 3 | `organizations` | Platform, hospitals, fleet partners **and their memberships** | M1 Task 5 | DONE |
| 4 | `roles` | Roles and permissions catalogue (seeded data) | M1 Task 5 | DONE |
| 5 | `access-control` | Global authorisation guard, deny-by-default policies, platform override | M1 Task 5 | DONE |
| 6 | `audit` | Append-only, hash-chained audit log; read and integrity APIs | M1 Task 6 | DONE |
| 6a | `account` | `/users/me` self-service | M1 Task 5 | DONE |
| 7 | `patients` | Patient records (minimum necessary data) | Later | Not started |
| 8 | `partners` → **`fleet`** | Partner profile (KYC details) | M2 | DONE (bank details deferred) |
| 9 | `fleet` | Fleet management (vehicles, crew lists, live eligibility) | M2 | PARTIAL (assignment/utilisation later) |
| 10 | `hospitals` | Hospital management and workflows | Later | Not started |
| 11 | `vehicles` → **`fleet`** | Vehicles, categories, equipment | M2 | DONE |
| 12 | `crew` → **`fleet`** | Crew compliance (Driver/EMT memberships) | M2 | DONE (capabilities later) |
| 13 | `compliance` → **`fleet`** | Documents, evidence files, review workflow, expiry, suspension | M2 | DONE (rules: OQ-018) |
| 14 | `bookings` → **`dispatch`** | Booking intake and lifecycle | M3 | DONE (immediate bookings) |
| 15 | `dispatch` | Eligibility, ranking, sequential offers, audited overrides | M3 | DONE |
| 16 | `trips` → **`dispatch`** | Trip execution and status | M3 | DONE |
| 17 | `locations` → **`dispatch`** | GPS heartbeat, stale-location handling | M3 | DONE (polling; WebSockets later) |
| 18 | `tariffs` → **`billing`** | Configurable tariffs and fare estimation | M4 | DONE (values from finance) |
| 19 | `payments` → **`billing`** | Payment recording, gateway webhooks, refunds | M4 | PARTIAL (no real gateway yet) |
| 20 | `invoices` → **`billing`** | Final bills and invoices | M4 | DONE |
| 21 | `settlements` → **`billing`** | Partner ledger, settlement batches, reconciliation | M4 | DONE (payout rails later) |
| 22 | `notifications` + `realtime` | SMS, push, in-app, templates, communication log, WebSocket updates | M5 | DONE (dev adapters; e-mail later) |
| 23 | `incidents` | Operational incidents, escalation, evidence | M6 | DONE (defaults OQ-022) |
| 24 | `complaints` → **`incidents`** | Complaints and trip feedback | M6 | DONE |
| 25 | `reports` | Reporting and analytics | Later | Not started |

## Business rules to preserve (from the master instructions)

These guide future modules. They are confirmed by FTS §5–6 and DRD §6–7.

- **Dispatch:** only *eligible* vehicles are considered. Eligibility covers online
  availability, compliance, service category, crew capability, equipment, service zone and
  suspension status. The nearest vehicle is never chosen if it is ineligible. A dispatcher
  override needs permission, a recorded reason and an audit entry.
- **Finance:** estimated fares and final bills are distinct. No rate, fee, commission,
  settlement frequency or refund rule is hard-coded.
- **Patient safety:** the platform coordinates transport and never diagnoses or replaces
  clinical judgement.
- **Privacy:** patient data is restricted to the minimum necessary roles.
