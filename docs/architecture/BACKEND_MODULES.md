# Backend Modules

> **Status: DRAFT.** The module list comes from the master development instructions. Each
> module's responsibilities and entities will be confirmed against the client FTS/DRD before
> it is implemented ([OQ-001](../requirements/OPEN_QUESTIONS.md#oq-001-client-fts-and-drd-documents-not-available)).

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
| 1 | `auth` | OTP login, provider abstraction, sessions/tokens | M1 Task 5 | BLOCKED (OQ-001, OQ-003, OQ-004) |
| 2 | `users` | User accounts and profiles | M1 Task 5 | BLOCKED |
| 3 | `organizations` | Hospitals, fleet partners, operations organisations | M1 Task 5 | BLOCKED |
| 4 | `memberships` | User ↔ organisation membership and role assignment | M1 Task 5 | BLOCKED |
| 5 | `access-control` | Roles, permissions, guards | M1 Task 5 | BLOCKED |
| 6 | `audit` | Tamper-resistant record of sensitive actions | M1 Task 6 | BLOCKED |
| 7 | `patients` | Patient records (minimum necessary data) | Later | Not started |
| 8 | `partners` | Ambulance partner onboarding | Later | Not started |
| 9 | `fleet` | Fleet management | Later | Not started |
| 10 | `hospitals` | Hospital management and workflows | Later | Not started |
| 11 | `vehicles` | Vehicles, categories, equipment | Later | Not started |
| 12 | `crew` | Crew and capability records | Later | Not started |
| 13 | `compliance` | Documents, expiry, suspension | Later | Not started |
| 14 | `bookings` | Booking intake and lifecycle | Later | Not started; lifecycle blocked on OQ-002 |
| 15 | `dispatch` | Eligibility, ranking, assignment, audited overrides | Later | Not started |
| 16 | `trips` | Trip execution and status | Later | Not started |
| 17 | `locations` | GPS heartbeat, stale-location handling | Later | Not started |
| 18 | `tariffs` | Configurable tariffs and fare estimation | Later | Not started |
| 19 | `payments` | Payment processing | Later | Not started |
| 20 | `invoices` | Final bills and invoices | Later | Not started |
| 21 | `settlements` | Partner settlements | Later | Not started |
| 22 | `notifications` | SMS, push, e-mail | Later | Not started |
| 23 | `incidents` | Operational incidents | Later | Not started |
| 24 | `complaints` | Complaints handling | Later | Not started |
| 25 | `reports` | Reporting and analytics | Later | Not started |

## Business rules to preserve (from the master instructions)

These guide future modules. Their exact parameters must come from the FTS/DRD.

- **Dispatch:** only *eligible* vehicles are considered. Eligibility covers online
  availability, compliance, service category, crew capability, equipment, service zone and
  suspension status. The nearest vehicle is never chosen if it is ineligible. A dispatcher
  override needs permission, a recorded reason and an audit entry.
- **Finance:** estimated fares and final bills are distinct. No rate, fee, commission,
  settlement frequency or refund rule is hard-coded.
- **Patient safety:** the platform coordinates transport and never diagnoses or replaces
  clinical judgement.
- **Privacy:** patient data is restricted to the minimum necessary roles.
