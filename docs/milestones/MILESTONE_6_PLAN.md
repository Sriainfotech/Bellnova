# Milestone 6 — Incidents, Complaints, Feedback and Escalation

| Item | Value |
|---|---|
| Branch | `feature/backend-m6-incidents-complaints` (stacked on Milestone 5) |
| Started | 2026-12-01 |
| Goal | One-tap incident reporting, immediate supervisor alerts, an escalation board, complaints and post-trip ratings (FTS §3.8, §10, §18; DRD §3.4, §6.1) |
| Out of scope | Staffed SOS routing, masked call/chat, e-mail, customer-support role (not in the approved role list), complaint categories managed as data, retention/purge jobs |

## 1. Decisions

Chosen by the project lead on 2026-12-01: the next step is the **backend incidents, complaints and
escalation work**, finishing the backend before the client apps start. The severities, categories,
timings and visibility rules below are **engineering defaults** pending client confirmation (OQ-022).

## 2. Incidents (FTS §10)

- **Reporting.** A driver or crew member reports in one step: category and severity, with optional
  description and location. The current vehicle (their active shift) and optionally their own
  assigned booking are linked automatically. Command-centre staff can report on behalf of a crew.
- **Fields (FTS §10):** severity, category, booking, vehicle, people involved (free text, minimum
  necessary), notes, attachments (PDF, JPEG or PNG) and escalation status.
- **Severity:** `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`. **Categories** are data: `BREAKDOWN`, `ACCIDENT`,
  `SAFETY_THREAT`, `CLINICAL_CONCERN`, `LATE_ARRIVAL`, `EQUIPMENT_FAILURE`, `CONDUCT`, `OTHER` (DRD §6.1
  escalation board topics).
- **Lifecycle:** `OPEN` → `ACKNOWLEDGED` → `INVESTIGATING` → `RESOLVED` → `CLOSED`.
  - Acknowledgement is required first.
  - A resolution note is required to resolve.
  - Only supervisors close; a resolved incident can be reopened.
  - Every step is an entry in an append-only incident timeline.
- **Supervisor alerts (immediate).** A `HIGH` or `CRITICAL` incident (on creation, or when raised to
  that level) notifies every active Shift Supervisor in the app and by SMS, and is pushed live to the
  command centre. Alerts contain the reference, severity and category only, never the description.
- **Automatic escalation.** An unacknowledged `CRITICAL` incident escalates after
  `INCIDENT_ACK_MINUTES_CRITICAL` (default 5) minutes, and a `HIGH` one after
  `INCIDENT_ACK_MINUTES_HIGH` (default 15). Each escalation raises the level (maximum 3), is audited,
  and alerts supervisors again. Acknowledging stops it.
- **Evidence.** An incident linked to a booking shows that booking's status timeline and the number of
  recorded GPS fixes. Trip history, GPS events and status history are append-only and are never
  deleted by this system (FTS §10); retention policy is OQ-006.
- **Visibility.** Command staff with `platform.incidents.read`, and the fleet partner for incidents of
  its own vehicles. Patients and hospitals do not see incident data.

## 3. Complaints and feedback

- **Complaint** (DRD §3.4 "complaint ticket"): a patient (own booking) or a hospital desk (own hospital
  booking) files a complaint with category (`SERVICE_DELAY`, `CREW_CONDUCT`, `BILLING`, `SAFETY`,
  `OTHER`) and a description of up to 2,000 characters. The lifecycle is `OPEN` → `IN_REVIEW` →
  `RESOLVED` → `CLOSED`.
  - Staff claim it, move it to review, and resolve it with a note the complainant can read.
  - At most 5 complaints per booking.
  - Staff see complaints with `platform.complaints.read` (Shift Supervisor, Compliance/Quality, Super
    Admin). **Every staff view is audited**, because complaints are written by patients.
  - Refunds stay a finance action (M4); the complaint shows the booking's payment status.
- **Feedback** (FTS §3.1, §18): the requester rates a **completed** booking from 1 to 5, once, with an
  optional comment. A rating at or below `FEEDBACK_LOW_RATING_THRESHOLD` (default 2) alerts
  supervisors and appears on the escalation board ("track and escalate lows", FTS §18).

## 4. Escalation board (DRD §6.1)

One prioritised list for the command centre:

| Item | Source |
|---|---|
| Incidents (unacknowledged ones flagged) | open and recent incidents |
| No eligible ambulance | `SEARCHING` bookings flagged by dispatch |
| Failed bookings | `FAILED` in the last 24 hours |
| Late arrival | `ACCEPTED` or `EN_ROUTE` longer than `ESCALATION_LATE_ARRIVAL_MINUTES` (default 30) |
| Open complaints | complaints not yet resolved |
| Low ratings | ratings at or below the threshold in the last 7 days |

## 5. Permissions (seeded)

| Permission | Roles |
|---|---|
| `platform.incidents.read` | Dispatcher, Shift Supervisor, Compliance/Quality, Super Admin |
| `platform.incidents.manage` | Dispatcher, Shift Supervisor, Super Admin |
| `platform.incidents.close` | Shift Supervisor, Super Admin |
| `platform.complaints.read` / `.manage` | Shift Supervisor, Compliance/Quality, Super Admin |
| `driver.operate` (existing) | Crew: report incidents |
| `fleet.read` (existing) | Fleet Owner: own incidents |

## 6. Acceptance tests

- A crew member reports an incident for their own trip, and **cannot** link another driver's booking.
- A `CRITICAL` or `HIGH` incident alerts every supervisor exactly once. `LOW` and `MEDIUM` alert nobody.
- Alerts contain no description text, names or phone numbers.
- The lifecycle rules, the resolution-note requirement and the supervisor-only close are enforced.
- An unacknowledged critical incident escalates when overdue, but not after acknowledgement.
- Attachments accept only real PDF, JPEG or PNG files and are downloadable by authorised staff only.
- A fleet owner sees its own incidents and no other partner's.
- Complaints: own bookings only, hospital isolation, staff permissions, audited views.
- Feedback: completed trips only, once, 1–5; a low rating alerts supervisors.
- The escalation board lists each source above.

## 7. Status and verification (2026-12-01)

**Status: COMPLETED (backend).** Severities, timings and visibility rules await the client (OQ-022).

| Check (`infrastructure\scripts\backend-verify.ps1 -E2E`) | Result |
|---|---|
| Format, lint, type check, build | Passed |
| Unit tests | **220 passed** (18 suites): incident and complaint lifecycle, escalation timing, board ordering, reference format |
| End-to-end tests | **178 passed** (8 suites); the new incidents suite has **24 tests** covering every acceptance test in §6 and passed in 4 consecutive runs |
| Migration | `CreateIncidentsComplaints` runs, reverts and re-runs |

**Found and fixed during verification:**
- **Board order.** Within the same priority the board listed the oldest incident first, so an
  incident someone had already acknowledged could sit above one nobody had seen. Unacknowledged
  incidents now come first, then the oldest. This is a product fix, covered by unit tests.
- **Test isolation (not product bugs):**
  - the shared test database keeps the supervisors and unprocessed alerts of earlier runs;
  - a helper forced a vehicle online while an earlier trip was still active on it;
  - a zero-minute late-arrival threshold needed a few seconds of margin against Docker's clock.

  Each is now handled in the test setup.

**Carried forward:**
- staffed SOS routing and escalation to emergency services (OQ-022);
- e-mail, masked calling and chat;
- a customer-support role (not in the approved list, OQ-003);
- complaint categories as data;
- retention and purge of incident, GPS and complaint data (OQ-006);
- KPI reporting endpoints (FTS §18).
