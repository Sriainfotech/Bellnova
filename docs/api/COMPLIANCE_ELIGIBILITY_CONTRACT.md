# Contract C-1: vehicle eligibility

Status: built in Phase 2. Owner: `bellnova-backend`, module `fleet`. Consumers: dispatch (later phases), the
Admin Console (A-04, A-04.2), the Fleet Portal.

## The one idea

**Eligibility is not availability.** Eligibility answers "may this vehicle ever be offered a booking?". It comes
from compliance facts only: the partner's review, the vehicle's review, verified and unexpired documents, and
the equipment checklist. It never says whether a vehicle is online, on a trip or has a crew on shift. That is
dispatch's question, and nothing in this contract carries it.

One rule set (`src/modules/fleet/compliance-rules.ts`) produces both the readable sentences dispatch has always
shown (`reasonText`) and the machine reason codes in this contract, so the two cannot disagree.

## Statuses

| Status           | Meaning                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------- |
| `ELIGIBLE`       | Nothing holds the vehicle back. It may be offered bookings.                              |
| `PENDING_REVIEW` | Waiting on a reviewer, or on first-time setup. The partner has nothing to fix.           |
| `INELIGIBLE`     | Something the partner must fix: a rejected or expired document, or a suspended partner.   |
| `BLOCKED`        | The vehicle itself is suspended by staff.                                                |

## Reason codes

Each reason is `{ code, subject, documentTypeCode?, equipmentItemId? }`. `subject` is `PARTNER`, `VEHICLE` or
`CREW`.

`PARTNER_PROFILE_MISSING`, `PARTNER_ORGANISATION_SUSPENDED`, `PARTNER_NOT_APPROVED`, `VEHICLE_NOT_APPROVED`,
`VEHICLE_BLOCKED`, `CREW_NOT_APPROVED`, `DOCUMENT_MISSING`, `DOCUMENT_PENDING_REVIEW`, `DOCUMENT_REJECTED`,
`DOCUMENT_EXPIRED`, `EQUIPMENT_MISSING`.

New codes may be added. A consumer that meets a code it does not know shows the code and treats the vehicle as
not eligible.

## Read it

`GET /api/v1/organizations/{organizationId}/vehicles/{vehicleId}/eligibility` (E2.14, the Fleet Portal's own
vehicles). Needs `fleet.read` in the organisation. Console staff read any vehicle through `GET /api/v1/compliance/vehicles/{vehicleId}/eligibility` (E2.13, needs
`platform.fleet.read`). Both return the same body.

```json
{
  "vehicleId": "…",
  "status": "INELIGIBLE",
  "reasons": [{ "code": "DOCUMENT_EXPIRED", "subject": "VEHICLE", "documentTypeCode": "VEHICLE_FITNESS" }],
  "computedAt": "2026-12-04T09:30:00.000Z"
}
```

`computedAt` is when the answer was worked out. Nothing is cached: every call reads the current facts.

## Listen for changes

The domain event `vehicle.eligibility_changed` (E2.24) is published **once per change, after the transaction commits**.
It is not published when a decision leaves the status as it was.

```json
{
  "type": "vehicle.eligibility_changed",
  "vehicleId": "…",
  "organizationId": "…",
  "from": "PENDING_REVIEW",
  "to": "ELIGIBLE",
  "reasons": [],
  "at": "2026-12-04T09:30:00.000Z"
}
```

`reasons` describes the state after the change. The same change writes the audit row
`compliance.eligibility_changed` inside the transaction, with the policy version in force (`policyVersion`,
empty until a version is published).

What can change a vehicle's eligibility: a review decision on the vehicle, its partner or its crew; a document
verified or rejected; a document replaced; equipment recorded; a suspension or reinstatement.

## Known limit

A document that simply passes its expiry date changes eligibility with the clock, not through a request. The
event for that is published by the expiry sweep, which is built in Phase 3 (decision P2-D5). Until the sweep
runs, the eligibility **read** is always right (it checks the date each time); only the **event** is late.

## Things this contract does not do

- It does not say a vehicle is online, assigned or free.
- It does not carry any money value.
- It does not expose document numbers. Sensitive numbers are masked and revealed only through the audited
  reveal endpoint (E2.10).
