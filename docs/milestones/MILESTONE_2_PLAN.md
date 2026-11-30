# Milestone 2 — Fleet Partner, Vehicle, Crew and Compliance Master Data

| Item | Value |
|---|---|
| Branch | `feature/backend-m2-fleet-compliance` (based on `chore/milestone-1-foundation`) |
| Started | 2026-11-30 |
| Goal | The verified-resource foundation dispatch will rely on: only **approved** partners, vehicles and crew may ever be dispatched (DRD §4.1, FTS §5, §8) |
| Out of scope | Dispatch, bookings, trips, live location, driver–vehicle assignment, notifications delivery, bank details, web/mobile UI |

## 1. Decisions (project lead, 2026-11-30)

| ID | Decision |
|---|---|
| M2-D1 | **Required documents:** use the DRD §4.1 list. **Vehicle:** registration certificate (RC), permit, fitness certificate, insurance. **Driver/EMT:** driving licence. Stored as data (`document_types.is_required`), so admins can change it later. *Pending client confirmation.* |
| M2-D2 | **Equipment checklist:** admin-managed, **seeded empty**. Compliance/Super Admin define items and which are required per service category. The client supplies the clinical list. |
| M2-D3 | **Evidence files:** S3-compatible object storage behind a storage interface. *Local server:* MinIO community images now require authentication to pull, so local development uses **SeaweedFS 4.53** (Apache-2.0, S3-compatible). The application speaks only the S3 API, so any S3-compatible service can be used in production (OQ-005). |
| M2-D4 | **Bank details:** deferred to the settlement milestone (with field-level encryption). |

## 2. Requirements covered

DRD §4.1 (onboarding and verification), §4.3 (fleet portal: vehicles, documents, expiry
dashboard, suspensions); FTS §3.3, §3.6 (partner onboarding, document verification, vehicle
classification, equipment checklist, crew credentials, suspension/delisting), FTS §8 (partner
compliance engine). Traceability IDs: CMP-01 to CMP-08, FLT-01 (partial), FLT-02, ADM-01.

## 3. Compliance model

**Resources:** a fleet partner (its organisation), each **vehicle**, and each **crew member**
(a membership with the `DRIVER_EMT` role).

**Resource states (DRD §4.1):** `DRAFT`, `PENDING`, `APPROVED`, `SUSPENDED`, `EXPIRED`.

```text
         submit (owner)            approve (reviewer)
DRAFT ───────────────────▶ PENDING ───────────────────▶ APPROVED
  ▲                          │  │                          │
  └──── return (reviewer) ───┘  │ suspend (reviewer)       │ required document expired (system)
                                ▼                          ▼
                            SUSPENDED ◀── suspend ──── EXPIRED
                                │                          │
                                └─ reinstate ─▶ PENDING ◀──┘ submit (owner, after renewal)
```

Engineering rules (*pending client confirmation*; recorded as OQ-018):
- **Submit** requires every *required* document type to have a document that is not rejected
  and not expired.
- **Approve** requires every required type to have a **verified**, unexpired document, and, for
  vehicles, every equipment item required for the vehicle's category recorded as present.
- **Return**, **suspend** and **reinstate** need a reason. Reinstating goes back to `PENDING`
  for a fresh review, not straight to `APPROVED`.
- **Expiry:** a document is valid up to and including its expiry date, measured in
  `COMPLIANCE_TIMEZONE` (default `Asia/Kolkata`). An `APPROVED` resource whose required
  documents are no longer all valid becomes `EXPIRED`. This runs on a periodic sweep and can
  also be triggered manually.
- **Dispatch eligibility** (used by the future dispatch module) is always computed live, so it
  never depends on the sweep timing. It requires:
  - the partner, the vehicle (or crew member) and the organisation all `APPROVED`/`ACTIVE`;
  - a verified, unexpired document for every required type;
  - for vehicles, all required equipment present.
- **Renewal:** a new document can be added while an older verified one is still valid. Both
  count until the old one expires, so renewing early never makes a resource ineligible.
- Vehicle details can be edited only in `DRAFT`. Documents can't be edited after creation;
  corrections are made by adding a new document.
- **Conflict of interest:** a reviewer can't review an organisation they are a member of.
- Every state change, document action and file download is audited. Document numbers and
  file names are never written to the audit log.

**Document record (FTS §8):** type, number, issuing authority (optional), issue date, expiry
date (mandatory for types that expire), verification status (`PENDING`/`VERIFIED`/`REJECTED`),
verifier, verification time, rejection reason, and evidence files.

**Evidence files:**
- Only PDF, JPEG and PNG are accepted, detected from the file content rather than the
  extension, up to `STORAGE_MAX_UPLOAD_MB` each.
- Stored privately under keys that contain no personal data.
- Downloads are streamed through the API with an authorisation check and an audit record.
  There are no public links.
- A document needs at least one file before it can be verified.

## 4. Permissions (seeded)

| Permission | Granted to | Purpose |
|---|---|---|
| `fleet.read` | Fleet Owner | View own partner profile, vehicles, crew, documents, expiry list |
| `fleet.manage` | Fleet Owner | Edit profile, add vehicles, record equipment, add documents and files, submit for review |
| `platform.fleet.read` | Compliance/Quality, Super Admin | View any fleet partner's data (audited override) |
| `platform.compliance.review` | Compliance/Quality, Super Admin | Verify/reject documents; approve/return/suspend/reinstate; run the expiry sweep |
| `platform.compliance.configure` | Compliance/Quality, Super Admin | Required document types, equipment items, category requirements |

## 5. API (all under `/api/v1`)

| Area | Endpoints |
|---|---|
| Catalogue | `GET /compliance/catalogue`; `PATCH /compliance/document-types/{code}`; `POST /compliance/equipment-items`; `PATCH /compliance/equipment-items/{id}`; `PUT /compliance/service-categories/{code}/required-equipment` |
| Partner | `GET`/`PUT /organizations/{orgId}/partner-profile` |
| Vehicles | `GET`/`POST /organizations/{orgId}/vehicles`; `GET`/`PATCH .../vehicles/{vehicleId}`; `PUT .../vehicles/{vehicleId}/equipment` |
| Crew | `GET /organizations/{orgId}/crew` |
| Documents | `GET`/`POST /organizations/{orgId}/compliance-documents`; `POST .../{documentId}/files`; `GET .../{documentId}/files/{fileId}` |
| Workflow | `POST /organizations/{orgId}/compliance/submit` (owner); `POST /organizations/{orgId}/compliance/reviews` (reviewer); `POST .../compliance-documents/{documentId}/verification` (reviewer) |
| Oversight | `GET /compliance/review-queue`; `GET /compliance/expiring`; `GET /organizations/{orgId}/compliance/expiring`; `POST /compliance/expiry-sweep` |

## 6. Acceptance tests

- Fleet A cannot see or change Fleet B's vehicles, crew, documents or files.
- Hospitals and drivers have no fleet management access.
- Submission and approval are refused while required documents or equipment are missing.
- Rejected and expired documents don't count. A file is required before verification.
- A reviewer can't review their own organisation.
- An expired required document turns an `APPROVED` vehicle `EXPIRED` and makes it ineligible.
- Early renewal keeps the vehicle eligible.
- Only real PDF/JPEG/PNG files are accepted, and oversized files are rejected.
- Downloads are authorised and audited.
- Catalogue changes are restricted to configure permission.

## 7. Status and verification (2026-11-30)

**Status: COMPLETED (backend).** The compliance transition rules await client confirmation (OQ-018).

| Check (`infrastructure\scripts\backend-verify.ps1 -E2E`) | Result |
|---|---|
| Format, lint, type check, build | Passed |
| Unit tests | **142 passed** (12 suites), including compliance rules, file-type detection and storage configuration safeguards |
| End-to-end tests | **97 passed** (4 suites); the new fleet suite has **35 tests** covering every acceptance test in §6 |
| Docker services | PostgreSQL, Redis and object storage healthy |
| Readiness | Returns 503 with `storage: down` when object storage is stopped; recovers on restart (checked manually) |
| Migration | `CreateFleetCompliance` runs, reverts and re-runs; e2e reverts and re-applies all migrations |
| `npm audit` | 0 vulnerabilities |

**Not in Milestone 2 (carried forward):**
- delivery of expiry alerts (notifications module);
- driver–vehicle assignment and utilisation;
- crew capability records;
- training records;
- bank details (settlement milestone);
- malware scanning of uploads;
- service zones (OQ-011).
