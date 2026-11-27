# Open Questions and Decisions

Status values: **OPEN** (needs an answer), **ANSWERED** (answer recorded, not yet applied),
**CLOSED** (applied). Business rules may only be implemented once their question is closed
with an approved answer.

| ID | Topic | Owner | Status |
|---|---|---|---|
| OQ-001 | Client FTS and DRD documents not available | Client / project lead | OPEN (BLOCKER) |
| OQ-002 | Booking lifecycle differs between FTS and DRD | Client | OPEN (BLOCKER for booking state machine) |
| OQ-003 | User roles and organisation types | Client | OPEN (BLOCKER for Task 5) |
| OQ-004 | OTP / SMS provider | Client | OPEN |
| OQ-005 | Hosting provider, region and data residency | Client | OPEN |
| OQ-006 | Audit log retention period and access | Client / legal | OPEN |
| OQ-007 | Privileged access policy (super administrators) | Client | OPEN |
| OQ-008 | Storage of client documents in the repository | Client / project lead | OPEN |
| TD-001 | Backend framework and database stack | Project lead | CLOSED |

---

## OQ-001: Client FTS and DRD documents not available

**Context.** The master instructions name `docs/requirements/BELLNOVA_FTS.docx` and
`docs/requirements/BELLNOVA_DRD.docx` as the primary source of truth. Neither file was in the
repository or on the development machine on 2026-11-27.

**Impact.**
- `REQUIREMENTS_ANALYSIS.md` and `REQUIREMENTS_TRACEABILITY.md` cannot be written.
- The identity, organisation, role/permission and audit modules (Milestone 1, Tasks 5–6) are
  on hold, because roles, organisation types and audited actions come from the documents.
- Requirement-independent work went ahead with the project lead's approval: repository
  structure, backend bootstrap, PostgreSQL/PostGIS, Redis, health checks, tests and CI.

**Needed.** Both documents, placed in `docs/requirements/` locally.

---

## OQ-002: Booking lifecycle differs between FTS and DRD

**Context.** The project lead reports that the FTS and DRD describe the booking lifecycle at
different levels of detail. This cannot be checked until OQ-001 is resolved.

**Needed.** Once the documents are read, the two lifecycles will be compared side by side here.
The client must then approve a single set of states and transitions, including cancellation,
no-show, reassignment and failed-dispatch paths, before the booking state machine is built.

---

## OQ-003: User roles and organisation types

**Context.** Multi-organisation isolation and RBAC (Task 5) need the authoritative list of
roles (patient, partner or driver, crew, dispatcher, hospital staff, fleet manager, finance,
administrator, ...), organisation types (hospital, fleet partner, Bellnova operations, ...)
and each role's permissions.

**Needed.** This list from the FTS/DRD, plus confirmation of whether a user can belong to
more than one organisation, and with different roles in each.

---

## OQ-004: OTP / SMS provider

**Needed.** The production SMS/OTP provider (and any DLT registration requirements in India),
OTP length, expiry, resend limits and lockout policy, unless these are given in the FTS/DRD.
Until then only a development-only OTP adapter, disabled in production, will be built.

---

## OQ-005: Hosting, region and data residency

**Needed.** Target cloud provider and region, plus any requirement to keep data in India.
This affects managed PostgreSQL (PostGIS support), managed Redis and backup policy.

---

## OQ-006: Audit log retention and access

**Needed.** How long audit records must be kept, who may read them, and whether they must be
exportable for regulators or hospitals. Subject to legal review.

---

## OQ-007: Privileged access policy

**Needed.** Who may hold super-administrator rights, whether elevated access needs a recorded
reason or time limit (break-glass), and whether privileged users need a second factor beyond
OTP.

---

## OQ-008: Storing client documents in the repository

**Context.** The FTS and DRD are confidential. `.gitignore` currently keeps them out of Git.

**Needed.** Confirmation of whether they may be committed to the private repository, or
should stay in a separate controlled location.

---

## TD-001: Backend framework and database stack (CLOSED)

**Decision.** NestJS (TypeScript) with PostgreSQL/PostGIS, TypeORM and Redis; React (Next.js)
for web; Flutter for mobile. These follow the master development instructions.

**History.** On 2026-11-27 a switch of the backend to Python/Django was raised. The project
lead then confirmed the existing stack: *"don't change, use the existing ones only"*. Later
the same day the full repository architecture was formally confirmed as
[ADR-001](../architecture/TECHNOLOGY_DECISIONS.md#adr-001-one-repository-three-areas-centralised-backend-approved).
