# Requirements Analysis

| Item | Value |
|---|---|
| Sources | **FTS**: *Bellnova 24x7 Digital Platform – Functional & Technical Specification* ("Primary Execution Document"), 5 pages, undated, unversioned. **DRD**: *Mobile App & Web Platform – Developer Requirements Document*, Version 1.0, 14 November 2026 (marked "confidential working draft"), 8 pages. |
| Received | 2026-11-27, as PDF files supplied by the project lead |
| Analysed by | Engineering, for Milestone 1 |
| Status | Analysis complete. **Conflicts and open decisions are listed in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) and must be resolved before the affected features are built.** |

References use `FTS §n` and `DRD §n`. Traceability to modules is in
[REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md).

> **Document precedence.** The FTS calls itself the "Primary Execution Document". The DRD calls
> itself the "implementation-ready functional baseline" and a "draft for technical scoping".
> Neither says which wins when they disagree, so this analysis does **not** assume precedence.
> Every conflict is raised as an open question (OQ-009).

---

## 1. Platform summary

Bellnova is a 24x7, multi-sided **medical mobility coordination platform**, piloting in the
Hyderabad metropolitan area with a multi-city architecture from day one (DRD §1.2, FTS §11).
Patients, hospitals and institutions request appropriate ambulance transport. The platform
finds **eligible** partner-owned vehicles, supports dispatch and live trip management, records
financial transactions, and provides compliance and management analytics (FTS §1).

Non-negotiable product boundaries:

- It is a **coordination and workflow system**. It must not diagnose patients, replace clinical
  judgement, suggest diagnoses or guarantee response times (FTS §1, DRD §1, §10).
- It is **not a substitute for public emergency services**. It must show public emergency
  numbers when partner availability is insufficient (DRD §1, §3.3, §10).
- The operating model is predominantly **partner-owned ambulances** with platform-led
  coordination (DRD §1.2).
- Ambulance classes for the pilot are **Patient Transport, BLS and ALS**. Neonatal, critical
  care and intercity are controlled extensions (DRD §1.2).

## 2. User roles

| # | FTS §2 | DRD §2 | Notes |
|---|---|---|---|
| 1 | Patient / Attendant | Patient / Attendant | Same |
| 2 | Driver | Driver / EMT | DRD combines Driver and EMT |
| 3 | EMT / Medical Crew *(where separately authenticated)* | — (merged into Driver / EMT) | **Conflict** (OQ-003) |
| 4 | Ambulance Owner / Fleet Manager | Fleet Owner | Naming only. DRD §1.1 also lists "compliance staff" as Fleet Portal users |
| 5 | Hospital Desk Executive | Hospital Desk Agent | Naming only |
| 6 | Hospital Administrator | Hospital Administrator | Same |
| 7 | Command Centre Dispatcher | Dispatcher | Same |
| 8 | Shift Supervisor | Shift Supervisor | Same |
| 9 | Quality / Compliance Officer | Compliance / Quality | Same |
| 10 | Finance / Settlement User | Finance | Same |
| 11 | Customer Support | — | **FTS only** (OQ-003) |
| 12 | Business Administrator | — | **FTS only** (OQ-003) |
| 13 | Super Administrator | Super Admin | Same |

Only the DRD gives permissions per role (DRD §2):

| Role | Typical permissions (DRD §2) |
|---|---|
| Patient / Attendant | Create bookings; view own trips, invoices and support |
| Driver / EMT | Receive assigned jobs; trip states; incident report; navigation |
| Fleet Owner | Manage own vehicles, crews, documents and settlements |
| Hospital Desk Agent | Create and track bookings for authorised hospital |
| Hospital Administrator | Manage hospital users, reports, contracts and billing |
| Dispatcher | View dispatch queue; assign/reassign; communicate |
| Shift Supervisor | Override assignment with reason; escalations; audit review |
| Compliance / Quality | Approve partner credentials; inspect incidents and scorecards |
| Finance | Tariffs, receipts, partner payouts, reconciliation |
| Super Admin | System configuration, city boundaries, access and audit |

**Implications for the identity model (Milestone 1, Task 5)**

- Roles fall into **organisation types**:
  - **Bellnova operations**: Dispatcher, Shift Supervisor, Compliance/Quality, Finance,
    Customer Support, Business Administrator, Super Admin.
  - **Hospital**: Desk Agent, Hospital Administrator.
  - **Fleet partner**: Fleet Owner, fleet compliance staff, Driver, EMT.
  - **Individual patients**: no organisation.
- "Organisation-level data isolation" is mandatory (DRD §2). Every sensitive action is logged
  with actor, timestamp, record ID and, where applicable, reason (DRD §2).
- Role *and purpose*-based access, MFA for privileged users, device/session management and
  periodic access review are required (FTS §14, DRD §10).

## 3. Application surfaces

| Surface | FTS name | DRD name | Repository location (ADR-001) | Primary users |
|---|---|---|---|---|
| Patient App (Android/iOS) | Patient App | Patient App | `bellnova-mobile/patient-app` | Patients, attendants |
| Partner / Driver App | Partner/Driver App | Ambulance Partner App | `bellnova-mobile/partner-app` | Drivers, crew, vehicle owners |
| Hospital Portal | Hospital Portal | Hospital Web Portal / Hospital Mobility Desk Portal | `bellnova-web/hospital-portal` | Hospital desk, coordinators, administrators |
| Command Centre | Command Centre | Command Centre Web | `bellnova-web/command-centre` | Dispatchers, supervisors |
| Fleet Owner Portal | Fleet Owner Portal | Fleet/Partner Portal | `bellnova-web/fleet-portal` | Fleet owners, partner compliance staff |
| Admin & Finance | Admin & Compliance + Finance & Settlement + Analytics ("Admin & Analytics") | Admin/Finance Console | `bellnova-web/admin-finance` | Super admins, finance, quality/compliance |
| **Patient booking web** | "patient booking **web**/app MVP" (FTS §15) | — | **Not in ADR-001** | Patients | 

**Gap:** FTS §15 lists a patient booking **web** MVP. ADR-001 has no patient web surface
(OQ-010).

## 4. Functional requirements by domain

### 4.1 Identity, access and organisations
- OTP-based mobile login (FTS §3.1, DRD §3.1).
- A guest emergency-request flow "where legally and operationally appropriate" (DRD §3.1; OQ-013).
- Profiles for self, dependants and attendants; family profiles; emergency contacts; minimal
  patient details (FTS §3.1, DRD §3.1).
- Hospital-specific login with department/team access and booking permissions; hospital user
  management (DRD §5). Authorised hospital users (FTS §3.4).
- Fleet owner user management (FTS §3.3).
- RBAC, organisation isolation, role permissions configuration, audit trail (FTS §3.6, DRD §2).
- MFA for privileged users; device/session management (FTS §14, DRD §10).

### 4.2 Patient booking
- Pickup: current location, map pin, search, manual text, landmark fallback, contact details
  (FTS §3.1, DRD §3.1–3.2).
- Destination; service category (Patient Transport / BLS / ALS); mobility needs, oxygen and
  equipment requests, notes (DRD §3.2).
- Book Now, Schedule Later, Inter-Hospital Transfer entry points (DRD §3.2; FTS §3.1 "now/scheduled").
- Fare estimate or "quote required", inclusions/exclusions and cancellation terms **before**
  confirmation (DRD §3.2, FTS §3.1).
- Availability shown as **provisional** until a partner accepts (DRD §3.2).
- Never require unnecessary clinical data. Hospital-originated bookings may carry an
  authorised reference number (DRD §3.2).
- Cancellation with reason code (FTS §3.1, §4).

### 4.3 Live tracking and communications
- Booking progress shown to patient (DRD §3.3). See the lifecycle conflict in §5.
- Map tracking with last-updated time, approximate ETA, vehicle and crew identifiers (DRD §3.3).
- Masked call/chat where available. Share a trip link with a trusted contact using an
  **expiring token**, without raw patient identifiers or exact locations (DRD §3.3, §9.1).
- Driver/vehicle change notifications, escalation path, offline and **GPS-stale warnings** (DRD §3.3).
- SOS/support button routed to staffed escalation, showing public emergency numbers (DRD §3.3).

### 4.4 Partner onboarding and compliance
- Partner KYC, business and banking information, owner agreement, city authorisation (DRD §4.1).
- Vehicle RC, permit, fitness, insurance, classification, equipment checklist, photographs (DRD §4.1, FTS §3.6).
- Driver licence and crew credentials with validity dates, review status and re-verification
  reminders (DRD §4.1).
- Each document record: type, number, issuing authority, issue date, expiry date, verification
  status, verifier, evidence attachment (FTS §8).
- Compliance states: **Draft / Pending / Approved / Suspended / Expired**. **Only approved
  resources are dispatchable** (DRD §4.1).
- Configurable pre-expiry alerts. Critical expiry *may* automatically block availability
  until revalidated (FTS §8; phasing conflict, OQ-011).
- Suspension/delisting (FTS §3.6).

### 4.5 Driver / partner trip workflow
- Vehicle selection, online/offline, GPS heartbeat, battery/network indicators (FTS §3.2, DRD §4.2).
- Job offer with category, pickup zone, distance/ETA and operational requirements;
  accept/decline within a **configured timeout** (DRD §4.2).
- Navigation; statuses En Route → Arrived → Patient Onboard → Destination Reached → Handover →
  Completed, geofenced or manually verified (DRD §4.2).
- OTP or equivalent pickup verification (FTS §3.2).
- Additional-charge authorisation; trip proof; incident notes; cancellation reasons (FTS §3.2, DRD §4.2).
- Earnings, settlements, compliance expiry alerts, support (FTS §3.2).
- Show drivers only the minimum necessary patient information (DRD §4.2).
- Background location **only during authorised trips** (DRD §8).

### 4.6 Fleet owner portal
- Vehicles, drivers/crew, assignment, availability, live status, utilisation, service history
  (FTS §3.3, DRD §4.3).
- Compliance documents, expiry dashboard, suspensions, audit findings, training records (DRD §4.3).
- Booking history, revenue, ratings, incidents (FTS §3.3).
- Trip ledger, platform fees, taxes, deductions, payout batches, disputes, downloadable
  statements (DRD §4.3).

### 4.7 Hospital portal
- New, scheduled, discharge, referral, inter-hospital transfer requests; patient/reference ID
  (FTS §3.4, §7, DRD §5).
- Clinically selected transport category and handover requirements. **The clinician remains
  responsible for clinical fitness** (DRD §5).
- System returns availability and estimated arrival where possible. On acceptance the hospital
  sees the assigned vehicle and trip status (FTS §7).
- Booking queue, live tracking, escalation, receiving-hospital details, trip closure (DRD §5).
- Discharge planning with future slots and a queue of planned discharges; recurring transport
  (FTS §3.4, §7).
- Enterprise accounts: cost centre, department, payer type, monthly billing references; credit
  account; credit limits; account tariffs; invoices (FTS §7, DRD §5).
- MIS, SLA dashboard, monthly service-level reports, complaints (FTS §3.4, DRD §5).
- Consent/privacy notices, audit and export controls (DRD §5).

### 4.8 Command centre and dispatch
- Live city map of available, busy, offline and non-compliant vehicles, with stale-GPS
  indicators (FTS §3.5, DRD §6.1).
- Demand queue segmented by emergency priority, scheduled, hospital and unfulfilled (DRD §6.1).
- Booking timeline, call notes, contact history, vehicle contact, customer communication
  (FTS §3.5, DRD §6.1).
- Escalation board for failed dispatch, late arrival, breakdown, clinical concern, complaints
  and safety incidents (DRD §6.1).
- Reassignment, incident flag, payment status, supervisor controls (FTS §3.5).
- **Eligibility before ranking.** Exclude vehicles that are offline, suspended, non-compliant,
  outside the service zone, the wrong service category, or missing required equipment or crew
  capability (FTS §5, DRD §6.2).
- **Ranking by configurable factors:** ETA/distance, verified category, crew/equipment
  capability, acceptance and cancellation history, partner score, hospital preference/contract
  rules, current workload (FTS §5, DRD §6.2).
- **Never dispatch an incompatible ambulance just because it is nearest** (DRD §6.2).
- Offers go out sequentially or in a controlled batch (DRD §6.3).
- Manual override by authorised dispatchers (FTS §5) or **shift supervisors** (DRD §2, §6.1),
  with a mandatory reason and an immutable audit trail (OQ-014 on who may override).

### 4.9 Fare engine, payments, billing, settlement
- Configurable tariff components: base fare, included distance/time, per-km, waiting,
  outstation/return, service-category multiplier, crew/equipment charge, toll/parking,
  night/peak where lawful, taxes, institutional contract rates, approved manual quotation
  (FTS §6, DRD §7).
- Every post-booking price change is attributable to a rule or authorised adjustment. Estimate
  is distinguished from final bill. Customer approval workflow for material changes (FTS §6, DRD §3.4).
- Quote versioning: quoted amount, accepted terms, approved adjustments (DRD §7).
- Coupons and authorised concessions (FTS §3.7).
- Payment gateway, UPI, cash, online, enterprise credit. **No card storage on Bellnova
  servers** (FTS §3.7, DRD §3.4).
- Webhook verification and **idempotent** payment posting; partial, refunded and failed statuses (DRD §7).
- Trip ledger; partner ledger with gross booking value, platform fee, taxes, adjustments and
  net payable (FTS §3.7, DRD §7).
- Settlement batches configurable per agreement (e.g. T+2 or weekly), reconciliation and an
  exception queue (DRD §7).
- Hospital/corporate credit billing, ageing, collections, tax documents, export (FTS §3.7, DRD §7).
- **No financial assumptions or commission percentage hard-coded** (DRD §7). Partner fees
  configurable by city, channel and contract (DRD §15).

### 4.10 Notifications
- Push, SMS and other approved channels for booking confirmation, partner offer, assignment,
  arrival, trip start/end, payment, cancellation, document expiry, escalation (FTS §9).
- Templates centrally managed, **versioned and multilingual**. Communication logs retained per
  policy (FTS §9, FTS §3.6).

### 4.11 Safety, incidents, complaints
- One-tap incident reporting by drivers/partners and command users, with severity, category,
  booking, vehicle, people involved, notes, attachments and escalation status (FTS §10).
- Critical events trigger immediate supervisor alerts (FTS §10).
- Preserve the trip timeline, GPS events and material communications for investigation,
  subject to lawful retention (FTS §10).
- Complaints and feedback/ratings (FTS §3.1, §3.4, DRD §3.4).

### 4.12 Analytics and KPIs
- Bookings, completion, cancellation, response/assignment time, ETA, partner acceptance,
  utilisation, revenue/GBV, hospital performance, geographic demand, complaints, ratings,
  compliance, receivables/payables (FTS §3.8).
- Minimum management KPIs and pilot targets (FTS §18): completed trips, assignment time,
  partner acceptance, cancellation rate, active fleet (50–100 onboarded), hospital usage
  (5–10 anchor hospitals), customer rating, platform revenue, partner settlement age,
  critical incidents.

### 4.13 Administration
- Tariff configuration, service zones, city boundaries, vehicle classification, equipment
  checklist, crew credentials, content/notification templates, role permissions
  (FTS §3.6, DRD §2).

## 5. Booking and trip lifecycle: comparison (OQ-002)

| FTS §4 (12 states) | DRD §6.3 (8 states) | DRD §3.3 patient view | DRD §4.2 driver steps |
|---|---|---|---|
| CREATED – request captured | CREATED – booking submitted | Requested | — |
| VALIDATED – information confirmed | *(part of CREATED "next action")* | — | — |
| SEARCHING – eligible fleet queried | SEARCHING – candidates requested | Searching | — |
| OFFERED – offered to partner(s) | *(not a state; offers made from SEARCHING)* | — | Job offer |
| ACCEPTED – vehicle committed | ASSIGNED – partner accepted | Assigned | Accept |
| EN ROUTE | EN_ROUTE | En Route | En Route |
| ARRIVED | ARRIVED | Arrived | Arrived |
| ON TRIP – transport commenced | ON_TRIP – patient boarded / trip started | On Trip | Patient Onboard |
| AT DESTINATION | *(absent)* | — | Destination Reached |
| *(absent)* | *(absent; "handover confirmed" is COMPLETED's entry condition)* | — | Handover |
| COMPLETED – operational **and financial** closure | COMPLETED – destination and handover confirmed; **then** finalise fare | Completed | Completed |
| CANCELLED – with reason code | CANCELLED / FAILED (combined) | — | — |
| FAILED/UNFULFILLED | (combined above) | — | — |

**Differences to resolve:**
1. Are `VALIDATED`, `OFFERED`, `AT_DESTINATION` and `HANDOVER` booking states, or events within
   a state?
2. `ACCEPTED` vs `ASSIGNED`: which name? And does a dispatcher assignment without partner
   acceptance count?
3. `COMPLETED`: does it require financial closure (FTS) or only operational handover (DRD)?
   Engineering recommends **separating operational status from financial status**, because
   hospital credit billing can close weeks after the trip.
4. Are `CANCELLED` and `FAILED` separate terminal states? (They have different reasons,
   refunds and KPIs.)
5. Which transitions are allowed backwards or sideways, e.g. reassignment after `ACCEPTED`
   or `EN_ROUTE`, or vehicle breakdown?
6. Is "Handover" a mandatory confirmation step, and by whom (crew, receiving hospital, or both)?

## 6. Non-functional requirements

| Area | Requirement | Source |
|---|---|---|
| Availability | 99.9% monthly for production core services, excluding planned maintenance (after stabilisation) | FTS §11, DRD §13 |
| Performance | Ordinary transactional APIs generally < 2 s under normal load (excluding external dependencies and complex geospatial queries); load profile and SLOs defined before launch | FTS §11, DRD §8, §13 |
| Scalability | Horizontal scaling; multi-city (and later multi-country) configuration | FTS §11, §17, DRD §1.2 |
| Security | Secure authentication, least-privilege RBAC, privileged MFA, secrets management and rotation, rate limiting, encryption in transit and at rest, periodic access review | FTS §11, §14, DRD §9.1, §10 |
| Audit | Tamper-evident / immutable audit records; immutable status history | FTS §11, DRD §6.1, §9.1 |
| Privacy | Privacy by design, data minimisation, separate sensitive patient notes from booking metadata, consent/notice, retention/deletion, data-subject requests, breach response, vendor controls, DPDP Act (legal review) | FTS §14, DRD §10 |
| Operations | Centralised logging, monitoring, backups, restore drills, DR, incident response, business continuity | FTS §11, DRD §10 |
| Security testing | SAST, dependency checks, penetration test before go-live, recurring vulnerability management | DRD §10 |
| APIs | Versioned REST/JSON, OpenAPI 3.x, event/webhook contracts, scoped authorisation, validation, rate limiting, pagination, structured error codes, idempotency keys, correlation IDs | FTS §13, DRD §9.1 |
| Real-time | WebSockets or managed real-time with polling fallback; queue/event bus for resilient async processing | FTS §12, DRD §8 |
| Data | PostgreSQL + PostGIS; Redis for cache/real-time state; durable queue for notifications, dispatch timeouts and webhooks; object storage for documents | FTS §12, DRD §8 |
| Integrations | Pluggable maps/geocoding/routing; SMS/OTP; payment gateway; email; push; optional HIS/CRM; future KYC, ERP, public systems | FTS §12–13, DRD §8 |
| Hosting | India region first; containers; managed DB; CI/CD; WAF; backups; separate dev/staging/production | FTS §12, DRD §8 |
| Accessibility | WCAG 2.2 AA-aligned; keyboard support; screen-reader labels; large touch targets | DRD §11 |
| Localisation | English first; Telugu and Hindi planned; localisation tokens; multilingual templates | DRD §3.1, §11, FTS §9 |
| UX | Responsive; loading/error/empty/offline states; brand navy/red; no fictitious app-store links, QR codes or contacts | DRD §11 |
| Mobile | Android and iOS; background location only during authorised trips | DRD §8 |
| Vendor neutrality | Documented, no undisclosed lock-in, data portability, IP ownership | DRD §8, §14 |

## 7. Technology alignment

Both documents list NestJS as an acceptable backend and recommend a **modular monolith**
(DRD §8), PostgreSQL + PostGIS, Redis, React/Next.js and Flutter. The approved architecture
([ADR-001](../architecture/TECHNOLOGY_DECISIONS.md)) matches. Items the foundation does not
cover yet and that need technology decisions later:

- durable job queue (DRD §8);
- object storage for documents and evidence (FTS §12);
- a maps/geocoding/routing provider behind an abstraction (FTS §12);
- WebSocket gateway with polling fallback;
- encryption at rest for sensitive fields.

## 8. MVP vs later phases

The two documents phase the work differently. FTS §15–17 uses *Phase 1 (0–90 days) /
Phase 2 (90–180) / Phase 3 (6–12 months)*. DRD §12 uses *Discovery (weeks 1–3) / MVP Build
(4–12) / Pilot Hardening (13–16) / Pilot Operation (17–20) / Phase 2*.

**MVP / Phase 1 (FTS §15):** patient booking web/app; partner/driver app; command-centre
dispatch; hospital booking portal; vehicle/partner onboarding; GPS/live status; basic fare
engine; digital payment integration; trip history; invoices; partner settlement ledger;
notifications; complaints; essential MIS; role-based administration. "Pilot architecture
should be production-grade even where advanced features are deferred."

**Phase 2 (FTS §16):** intelligent dispatch scoring; scheduled/recurring transport; hospital
enterprise billing; partner score; advanced SLA dashboards; automated compliance blocking;
heat maps; multi-language UI; corporate accounts; configurable service zones; improved
reconciliation; hospital/enterprise APIs. DRD Phase 2: fleet portal depth, corporate
contracts, automation, multilingual, integrations.

**Phase 3 (FTS §17):** multi-city/multi-country configuration; intercity; specialised
transfers; forecasting; capacity planning; fleet SaaS; enterprise APIs; air-medical;
fraud/risk detection; country compliance and currencies.

**Phasing conflicts (OQ-011):**

| Feature | Listed as MVP in | Listed as Phase 2 in |
|---|---|---|
| Scheduled bookings ("Schedule Later") | FTS §3.1 ("now/scheduled"), DRD §3.2 | FTS §16 ("scheduled/recurring transport") |
| Discharge planning / recurring transport | FTS §3.4, §7 (module scope) | FTS §16 |
| Automatic blocking of non-compliant/expired resources | DRD §4.1 ("only approved resources dispatchable"), FTS §5 (eligibility filter) | FTS §16 ("automated compliance blocking") |
| Service-zone eligibility | FTS §5 (filter), DRD §6.2 ("geography") | FTS §16 ("configurable service zones") |
| Ranking by partner score | FTS §5 | FTS §16 ("partner score", "intelligent dispatch scoring") |
| Fleet Owner Portal | FTS §3.3 (module) and DRD §4.3 | DRD §12 ("fleet portal depth" post-pilot); absent from FTS §15 MVP list |
| Telugu/Hindi | DRD §3.1 ("planned") | FTS §16 ("multi-language UI") |

## 9. Acceptance criteria (both documents)

No module is accepted because its screens are complete (FTS §19). Acceptance requires:
- agreed functional test cases, including immediate, scheduled, cancelled and reassigned trips;
- role/permission tests and access-isolation tests;
- auditability;
- mobile-device testing;
- dispatch simulations, with non-compliant, wrong-category and offline vehicles excluded and
  overrides logged;
- stale-GPS and dropped-connection handling, and location sharing that stops at the right
  lifecycle point;
- payment/settlement reconciliation across receipt, gateway, platform fee, partner ledger and
  bank;
- failure/retry tests; security checks; vulnerability scan and penetration test;
- backup/restore validation; a load profile; pilot UAT sign-off by all operational teams;
- documented rollback, monitoring, incident response and support ownership
  (FTS §19, DRD §13).

## 10. Management decisions listed in DRD §15

Legal operating entity; brand/domain control; app-store publisher accounts; payment collection
(merchant of record, tax, refunds); partner fees (configurable, commercial approval); emergency
classification protocols (medical/legal advisers); hospital desk rollout; tracking-data
retention and share-link expiry; verified support number/email. These are tracked as OQ-015.

## 11. Impact on Milestone 1 (Tasks 5–6)

The documents now give enough to design identity, organisations, RBAC and audit. Implementing
them still needs these answers: OQ-003 (role list), OQ-007 (privileged MFA method and
super-admin policy) and OQ-012 (multiple memberships). See OPEN_QUESTIONS.md.
