# Milestone 3 — Bookings, Dispatch and Trip Execution

| Item | Value |
|---|---|
| Branch | `feature/backend-m3-booking-dispatch` (stacked on Milestone 2) |
| Started | 2026-11-30 |
| Goal | A patient or hospital requests an ambulance; the system finds **eligible** online ambulances, offers the job to the best-ranked one at a time, and the crew executes the trip with live status and location |
| Out of scope | Fares and payments (booking shows "quote required"), scheduled bookings, WebSockets (polling APIs for now), routing/ETA provider, pickup OTP, notifications delivery, guest booking (OQ-013) |

## 1. Decisions (project lead, 2026-11-30)

| ID | Decision |
|---|---|
| M3-D1 (closes OQ-002) | **FTS §4 twelve states** internally; `CANCELLED` and `FAILED` are separate terminal states; patients see the **DRD §3.3 labels**; financial status is tracked separately (tariff milestone), so `COMPLETED` means operationally complete (destination reached and handover confirmed) |
| M3-D2 (closes OQ-014) | Only holders of `platform.dispatch.override` (Shift Supervisor, Super Admin) may override the ranking. A reason is mandatory, the override is audited, and an ineligible vehicle can never be chosen. Dispatchers send ranked offers, retry and reassign. |
| M3-D3 | Offers go **one at a time** to the best-ranked eligible ambulance, with a timeout (`DISPATCH_OFFER_TIMEOUT_SECONDS`, default 60). A decline or timeout moves the offer to the next candidate. |
| M3-D4 | Scope is **core dispatch**: immediate bookings (patient and hospital), search and ranking, offers, trip statuses, GPS heartbeat, cancellation. Fare is shown as "quote required". |

## 2. Booking state machine (M3-D1)

```text
CREATED ─▶ VALIDATED ─▶ SEARCHING ─▶ OFFERED ─▶ ACCEPTED ─▶ EN_ROUTE ─▶ ARRIVED ─▶ ON_TRIP ─▶ AT_DESTINATION ─▶ COMPLETED
                           ▲  │         │          │           │           │          │              │
                           │  │         │          └────── reassign (dispatcher, reason) ──▶ SEARCHING │
                           │  │         └─ decline / timeout ─▶ SEARCHING                            │
                           │  └─▶ FAILED (no suitable vehicle; dispatcher)          ON_TRIP / AT_DESTINATION ─▶ FAILED
  CANCELLED ◀── any state up to and including ARRIVED (requester or dispatcher, reason code)
```

- Every transition is checked against one transition table (`booking-rules.ts`) and written to
  an **append-only status history** (DRD §9.1 "immutable status history").
- **Patient labels** (DRD §3.3):

  | Internal states | Patient sees |
  |---|---|
  | `CREATED`, `VALIDATED` | Requested |
  | `SEARCHING`, `OFFERED` | Searching |
  | `ACCEPTED` | Assigned |
  | `EN_ROUTE` | En Route |
  | `ARRIVED` | Arrived |
  | `ON_TRIP`, `AT_DESTINATION` | On Trip |
  | `COMPLETED` | Completed |
  | `CANCELLED` | Cancelled |
  | `FAILED` | Not fulfilled, with public emergency numbers shown |

## 3. Dispatch

**Eligibility first** (FTS §5, DRD §6.2). A candidate must meet all of these:
- `ONLINE` with an on-duty driver;
- location heartbeat fresher than `DISPATCH_LOCATION_STALE_SECONDS` (default 120);
- **the same service category** as requested (*OQ-019: may a higher class serve a lower one?*);
- within `DISPATCH_MAX_RADIUS_KM` (default 50, *OQ-019*);
- the vehicle **and** the driver pass the Milestone 2 live compliance eligibility;
- no other open offer or active trip;
- not previously declined or timed out for this booking.

**Ranking:** straight-line distance to pickup (PostGIS). The other FTS/DRD factors, such as
acceptance history, partner score and hospital preferences, are Phase 2 (OQ-011) and plug into
the same ranking step. A real ETA needs the maps provider (TBD).

**Offers:** sequential (M3-D3).
- Database constraints allow at most one open offer per booking and one per vehicle.
- Accepting re-checks eligibility, in case a document expired after the offer was sent.
- With no candidates, the booking stays `SEARCHING` and is flagged in the dispatcher queue as
  "no eligible ambulance". The dispatcher can retry, or mark it `FAILED` with a reason.
- **Override** (M3-D2): a supervisor offers the job to a specific *eligible* vehicle, with a
  reason. This is audited.
- **Reassignment:** a dispatcher releases the assigned vehicle, with a reason, and the search
  restarts. The previous vehicle is excluded.

## 4. Locations and privacy

- The driver goes online by selecting an eligible vehicle of their fleet (FTS §3.2 "vehicle
  selection").
- The heartbeat sends location, accuracy, battery and network.
- Only the **latest** position is kept while online (needed for dispatch).
- **Position history is kept only while assigned to a booking** (`ACCEPTED`…`AT_DESTINATION`).
  This follows DRD §8 ("location only during authorised trips") and FTS §10 (preserve trip GPS
  events).
- The requester sees the vehicle's last position and **last-updated time** (with a stale flag)
  only from `ACCEPTED` to `AT_DESTINATION`. Location sharing stops at completion (DRD §13).
- Patient details (name, contact number, notes) are stored **separately** from booking
  metadata (FTS §14, DRD §10). They are shown only to:
  - the requester;
  - the requesting hospital;
  - the **currently assigned** crew;
  - dispatchers, with every viewing audited.

## 5. Permissions (seeded)

| Permission | Roles |
|---|---|
| `bookings.create`, `bookings.read` (organisation) | Hospital Desk Agent, Hospital Admin |
| `driver.operate` (organisation) | Driver/EMT |
| `platform.dispatch.read` | Dispatcher, Shift Supervisor, Super Admin |
| `platform.dispatch.manage` | Dispatcher, Shift Supervisor, Super Admin |
| `platform.dispatch.override` | Shift Supervisor, Super Admin |

Patients book and track their **own** bookings; no permission is needed.

## 6. API (under `/api/v1`)

| User | Endpoints |
|---|---|
| Patient | `POST /bookings` (requires an `Idempotency-Key` header); `GET /bookings`; `GET /bookings/{id}`; `POST /bookings/{id}/cancel` |
| Hospital | `POST`/`GET /organizations/{orgId}/bookings`; `GET .../bookings/{id}`; `POST .../bookings/{id}/cancel` |
| Driver | `POST`/`DELETE /organizations/{orgId}/driver/shift`; `POST .../driver/location`; `GET .../driver/offers/current`; `POST .../driver/offers/{offerId}/accept` and `/decline`; `GET .../driver/assignment`; `POST .../driver/bookings/{bookingId}/status` |
| Command centre | `GET /dispatch/queue`; `GET /dispatch/vehicles`; `GET /dispatch/bookings/{id}`; `GET .../candidates`; `POST .../retry-search`, `/reassign`, `/override`, `/cancel`, `/fail`; `POST /dispatch/offer-timeouts/run` |
| Reference | `GET /bookings/reference-data` (cancellation reasons, public emergency numbers) |

## 7. Engineering defaults pending client confirmation (OQ-019)

1. Exact category match only. An ALS ambulance is *not* offered for a BLS request.
2. Search radius 50 km, offer timeout 60 s, stale location after 120 s.
3. Cancellation reason codes: `PATIENT_REQUEST`, `ARRANGED_OTHER_TRANSPORT`, `DUPLICATE`,
   `NO_LONGER_REQUIRED`, `OTHER` (stored as data).
4. Requesters may cancel up to `ARRIVED`; after that only a dispatcher may end a trip, as `FAILED`.
5. Public emergency numbers shown on failure: 112 and 108 (configurable; verify before launch).
6. `ON_TRIP` is set manually by the crew. Pickup OTP verification (FTS §3.2) comes later.

## 8. Acceptance tests

- Booking creation is idempotent.
- An offer goes to the nearest *eligible* ambulance, and **never** to a closer one that is:
  non-compliant, of the wrong category, offline, stale, or busy.
- A decline or timeout moves the offer to the next candidate. Exhausted searches show in the
  queue.
- The full trip lifecycle works, and the status history is complete and immutable.
- Only the assigned driver can act on a trip.
- Patients and hospitals see only their own bookings.
- Hospital A can't see hospital B's bookings.
- Location sharing stops at completion.
- Override is refused to dispatchers, and refused for ineligible vehicles even for supervisors.
- Reassignment and cancellation require reasons.
- Patient details are shown only to the authorised parties, and dispatcher views are audited.

## 9. Status and verification (2026-11-30)

**Status: COMPLETED (backend).** Engineering defaults await client confirmation (OQ-019).

| Check (`infrastructure\scripts\backend-verify.ps1 -E2E`) | Result |
|---|---|
| Format, lint, type check, build | Passed |
| Unit tests | **167 passed** (13 suites), including 25 state-machine and booking-rule tests |
| End-to-end tests | **119 passed** (5 suites); the new dispatch suite has **22 tests** covering every acceptance test in §8 |
| Migration | `CreateBookingDispatch` runs, reverts and re-runs |

**Issues found during verification and fixed:**
- **Cancellation audit returned 500.** It used the metadata key `reasonCode`, which the audit
  guard rejects because it contains "code" (the guard keeps OTP codes out). The key was
  renamed to `cancellationReason`.
- **Test isolation.** Bookings left waiting by an interrupted earlier run were legitimately
  offered to this run's ambulances once offer timeouts were processed. The suite now closes
  leftover bookings in the test database before starting.

**Carried forward:**
- scheduled bookings;
- fare engine and payments;
- WebSockets (polling APIs today);
- maps provider (ETA, address search);
- pickup OTP;
- notifications (offer, assignment, arrival);
- escalation board and priority queue segments;
- Phase 2 ranking factors.
