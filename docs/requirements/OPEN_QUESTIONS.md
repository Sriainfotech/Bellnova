# Open Questions and Decisions

Status values: **OPEN** (needs an answer), **ANSWERED** (answer recorded, not yet applied),
**CLOSED** (applied). Business rules may only be implemented once their question is closed
with an approved answer. Where engineering gives a _recommendation_, it is a proposal, not a
decision.

| ID     | Topic                                                                                    | Decision owner       | Blocks                                                                      | Status                      |
| ------ | ---------------------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------- | --------------------------- |
| OQ-001 | Client FTS and DRD documents                                                             | Project lead         | —                                                                           | CLOSED                      |
| OQ-002 | Booking lifecycle differs between FTS and DRD                                            | Client               | —                                                                           | CLOSED (M3-D1)              |
| OQ-003 | Final role list                                                                          | Client               | —                                                                           | CLOSED (DRD §2 roles)       |
| OQ-004 | OTP / SMS provider and OTP policy                                                        | Client               | Production OTP (dev adapter not blocked)                                    | OPEN                        |
| OQ-005 | Hosting provider, region, environments                                                   | Client               | Deployment, encryption at rest, backups                                     | OPEN                        |
| OQ-006 | Audit log retention and access                                                           | Client / legal       | Audit retention jobs                                                        | OPEN                        |
| OQ-007 | Privileged access policy and MFA method                                                  | Client               | Privileged MFA (**go-live blocker**)                                        | OPEN                        |
| OQ-008 | Storing client documents in the repository                                               | Project lead         | —                                                                           | OPEN                        |
| OQ-009 | Precedence between FTS and DRD                                                           | Client               | Every conflict below                                                        | OPEN                        |
| OQ-010 | Patient booking **web** surface (FTS §15)                                                | Client               | Architecture (ADR-001)                                                      | OPEN                        |
| OQ-011 | MVP vs Phase 2 conflicts                                                                 | Client               | Scheduled bookings, compliance blocking, zones, partner score, fleet portal | OPEN                        |
| OQ-012 | Users in more than one organisation                                                      | Client               | — (model allows it)                                                         | OPEN                        |
| OQ-013 | Guest emergency-request flow                                                             | Client / legal       | Patient booking                                                             | OPEN                        |
| OQ-014 | Who may override automated dispatch                                                      | Client               | —                                                                           | CLOSED (M3-D2)              |
| OQ-015 | Management decisions in DRD §15                                                          | Client management    | Payments, retention, launch                                                 | OPEN                        |
| OQ-016 | Login method for web users                                                               | Client               | —                                                                           | CLOSED (mobile OTP for all) |
| OQ-017 | Design mockup observations                                                               | Client / design      | UI milestones                                                               | OPEN                        |
| OQ-018 | Compliance workflow rules (Milestone 2)                                                  | Client               | Confirmation of engineering defaults                                        | OPEN                        |
| OQ-019 | Dispatch defaults (Milestone 3)                                                          | Client               | Confirmation of engineering defaults                                        | OPEN                        |
| OQ-020 | Fare formula, tax and money rules (Milestone 4)                                          | Client / tax adviser | Go-live of billing                                                          | OPEN                        |
| OQ-021 | Notification wording, languages and channels (Milestone 5)                               | Client               | Go-live of notifications                                                    | OPEN                        |
| OQ-022 | Incident, complaint and escalation defaults (Milestone 6)                                | Client / operations  | Go-live of incident handling                                                | OPEN                        |
| OQ-023 | Command Centre access and session policy (Milestone 7)                                   | Client / operations  | Go-live of the Command Centre                                               | OPEN                        |
| OQ-024 | Live operations definitions: segments, KPIs, freshness (Milestone 7b)                    | Client / operations  | Go-live of the Command Centre                                               | OPEN                        |
| OQ-025 | Dispatch console decisions: ranking factors, override, conflicts, retries (Milestone 7c) | Client / operations  | Go-live of the dispatch console                                             | OPEN                        |
| TD-001 | Backend framework and database stack                                                     | Project lead         | —                                                                           | CLOSED                      |

---

## OQ-001: Client FTS and DRD documents (CLOSED)

Received 2026-11-27 as PDFs: the FTS (_Bellnova 24x7 Digital Platform – Functional & Technical
Specification_, undated, no version number) and the DRD (_Mobile App & Web Platform Developer
Requirements Document_, v1.0, 14 November 2026, "confidential working draft"). Analysed in
[REQUIREMENTS_ANALYSIS.md](REQUIREMENTS_ANALYSIS.md).

**Follow-up:** each developer should keep local copies in `docs/requirements/` (git-ignored;
see OQ-008). Please ask the client for a version number and date on the FTS, so later
revisions can be traced.

---

## OQ-002: Booking lifecycle differs between FTS and DRD (CLOSED)

**Decision M3-D1 (project lead, 2026-11-30):** use the FTS §4 twelve states internally, with `CANCELLED` and `FAILED` as separate terminal states. Patients see the DRD §3.3 labels. Financial status is tracked separately, so `COMPLETED` means operationally complete. Implemented in `bellnova-backend/src/modules/dispatch/booking-rules.ts`; see [MILESTONE_3_PLAN.md](../milestones/MILESTONE_3_PLAN.md).

**Original question:**

Full comparison: [REQUIREMENTS_ANALYSIS.md §5](REQUIREMENTS_ANALYSIS.md#5-booking-and-trip-lifecycle-comparison-oq-002).

- **FTS §4:** 12 states: CREATED, VALIDATED, SEARCHING, OFFERED, ACCEPTED, EN ROUTE, ARRIVED,
  ON TRIP, AT DESTINATION, COMPLETED, CANCELLED, FAILED/UNFULFILLED.
- **DRD §6.3:** 8 states: CREATED, SEARCHING, ASSIGNED, EN_ROUTE, ARRIVED, ON_TRIP, COMPLETED,
  CANCELLED/FAILED.
- **DRD §4.2** adds driver steps _Patient Onboard, Destination Reached, Handover_.
- **DRD §3.3** uses patient labels _Requested → Searching → Assigned → ..._.

**Questions for the client:**

1. Which list is authoritative?
2. Are VALIDATED, OFFERED, AT_DESTINATION and HANDOVER separate states?
3. ACCEPTED or ASSIGNED?
4. Does COMPLETED include financial closure?
5. Are CANCELLED and FAILED separate?
6. Which reassignment and backward transitions are allowed?
7. Who confirms handover?

**Engineering recommendation (for discussion only):**

- Use the FTS's 12 states as the internal booking states, with CANCELLED and FAILED kept
  separate, and HANDOVER recorded as a required event before COMPLETED.
- Track **financial status separately** from operational status.
- Model dispatch offers as their own records, so one booking can have several offers.
- Show patients the DRD §3.3 labels as a simplified view of the internal states.

---

## OQ-003: Final role list (CLOSED)

**Decision (project lead, 2026-11-27):** use the **DRD §2 roles**: Patient/Attendant,
Driver/EMT, Fleet Owner, Hospital Desk Agent, Hospital Administrator, Dispatcher, Shift
Supervisor, Compliance/Quality, Finance, Super Admin. Customer Support, Business
Administrator and a separately authenticated EMT role (FTS-only) are **not** included.
Roles are seeded as data and can be extended later without code changes.

**Original question:**

FTS §2 lists 13 roles; DRD §2 lists 10 (comparison in REQUIREMENTS_ANALYSIS §2).
**Questions:**

1. Are **Customer Support** and **Business Administrator** (FTS only) required, and what may
   each do?
2. How do Business Administrator and Super Admin differ?
3. Do **EMT/medical crew** log in separately from drivers (FTS "where separately
   authenticated"), or share the Driver/EMT role (DRD)?
4. Is there a **fleet-side compliance staff** role (DRD §1.1 lists "compliance staff" as Fleet
   Portal users), separate from Bellnova's Compliance/Quality role?
5. Do you confirm the DRD §2 permission table as the starting point?

**Engineering approach meanwhile:** roles and permissions will be stored as **data** (seeded
by migration and editable by authorised admins, FTS §3.6), not hard-coded. Only the seed
content waits on this answer.

---

## OQ-004: OTP / SMS provider and OTP policy

**Needed:** production SMS/OTP provider (including India DLT template registration), OTP
length, validity period, resend limits, attempt limits and lockout duration. Until then, only a
development-only OTP adapter, disabled in production, is built, with policy values held as
configuration.

---

## OQ-005: Hosting, region and environments

FTS §12 and DRD §8 require India-region hosting, containers, managed DB, WAF, monitoring,
backups and separate dev/staging/production environments. **Needed:** the cloud provider and
account ownership. The deployment pipeline, encryption at rest and backup set-up depend on it.

---

## OQ-006: Audit log retention and access

**Needed:** how long audit records, trip timelines, GPS events and communication logs are kept
(FTS §9, §10; DRD §15 "tracking retention"), who may read and export them, and the legal basis.
Subject to legal review (DPDP Act).

---

## OQ-007: Privileged access policy and MFA method

**Interim state:** roles carry an `is_privileged` flag (proposed list below), but the second
factor is **not implemented** until the method is approved. **Production go-live is blocked**
until privileged MFA is in place (FTS §14, DRD §10).

FTS §14 and DRD §10 require MFA for privileged users. **Questions:**

1. Which roles count as privileged? Engineering proposes: Super Admin, Business Administrator,
   Finance, Shift Supervisor, Compliance/Quality, and Hospital Administrator.
2. Which second factor? Engineering proposes an authenticator app (TOTP), with recovery codes,
   in addition to the primary login.
3. Should super-admin elevated actions require a recorded reason or a time-limited
   ("break-glass") grant?

---

## OQ-008: Storing client documents in the repository

The FTS and DRD are marked confidential. `.gitignore` keeps `*.docx` and `*.pdf` in
`docs/requirements/` out of Git. **Needed:** confirmation that they should stay out of the
(private) repository and where the controlled master copy lives.

---

## OQ-009: Precedence between FTS and DRD

The FTS calls itself the "Primary Execution Document". The DRD calls itself the
"implementation-ready functional baseline" (v1.0, draft). **Needed:** which document wins
when they conflict (OQ-002, OQ-003, OQ-011, OQ-014), or a single reconciled baseline signed
off by the client (DRD §12 Discovery exit criterion: "signed requirements").

---

## OQ-010: Patient booking web surface

FTS §15 MVP includes a "patient booking **web**/app MVP". ADR-001 has no patient-facing web
app. **Question:** must patients be able to book from a web browser in the MVP? If so, should
this be a fifth app under `bellnova-web/`, part of the public website, or a responsive web
build of the Flutter Patient App? An ADR-001 amendment would be needed.

---

## OQ-011: MVP vs Phase 2 conflicts

See [REQUIREMENTS_ANALYSIS.md §8](REQUIREMENTS_ANALYSIS.md#8-mvp-vs-later-phases). **For each,
please confirm MVP or Phase 2:**

1. Scheduled bookings (_Schedule Later_).
2. Discharge planning queue and recurring transport.
3. Automatic blocking of expired or non-compliant resources. DRD §4.1 already says only
   approved resources are dispatchable.
4. Service-zone eligibility. Is the MVP a single Hyderabad zone?
5. Partner score in ranking.
6. Fleet Owner Portal scope in the MVP.
7. Telugu and Hindi.

---

## OQ-012: Users in more than one organisation

**Interim engineering approach:** the membership model lets one user belong to several
organisations with different roles in each. If the client says no, a validation rule is
added; no schema change is needed.

**Questions:** can one person belong to several organisations, for example a driver working
for two fleet owners, or a coordinator at two hospitals? Can they hold different roles in
each? Engineering will design the membership model to allow this, so a "no" answer is just a
validation rule.

---

## OQ-013: Guest emergency-request flow

DRD §3.1: a guest emergency request "where legally and operationally appropriate".
**Needed:** whether to offer it, what minimum verification applies (e.g. phone OTP only), and
how abuse is prevented. Legal/operational sign-off is required.

---

## OQ-014: Who may override automated dispatch (CLOSED)

**Decision M3-D2 (project lead, 2026-11-30):** only Shift Supervisors (and Super Admin) may override, through the `platform.dispatch.override` permission, which can be granted to dispatchers later without code changes. A reason is mandatory and every override is audited. An ineligible vehicle can never be chosen.

**Original question:**

FTS §5: "authorized **dispatchers**" may override ranking with a mandatory reason. DRD §2
assigns "override assignment with reason" to the **Shift Supervisor**, while Dispatchers
"assign/reassign". **Question:** may dispatchers override ranking, or only supervisors, or
dispatchers with supervisor approval?

---

## OQ-015: Management decisions in DRD §15

Legal operating entity; brand/domain control (`www.bellnovaemergency.com`); app-store
publisher accounts; payment collection (merchant of record, tax, refunds); partner fees
(commercial approval); emergency classification protocols (medical/legal advisers); hospital
desk rollout; tracking-data retention and share-link expiry; verified support number and email.
Payments (FIN-06) and launch depend on these.

---

## OQ-016: Login method for web users (CLOSED)

**Decision (project lead, 2026-11-27):** **mobile-number OTP for everyone**, including
hospital, fleet, command-centre and admin users. Privileged roles still need MFA (OQ-007).

**Original question:**

The documents specify OTP login for the mobile apps (FTS §3.1, DRD §3.1) and "hospital-specific
login" for the Hospital Portal (DRD §5), but not how hospital, fleet, command-centre and admin
users sign in. **Question:** mobile-number OTP for everyone, or e-mail/password (or company
SSO) for web users? Either way, privileged roles also need MFA (OQ-007).

---

## OQ-017: Design mockup observations

A dashboard mockup (booking panel, live map, nearby ambulances, hospitals, KPIs) was shared
on 2026-11-27. It is useful for the UI milestones. Points to confirm before it is used in
production:

1. **Which surface is it?** It mixes Command Centre (live map, live trips), Hospital (book
   ambulance) and Admin (fleet, billing, partner management) navigation.
2. **Real hospital brands and logos** appear in the "Hospitals Nearby" panel. Using them in
   production needs agreements with those hospitals.
3. The **support phone number** shown must be a verified operational number (DRD §11, §15).
4. **"Avg. Response Time" KPI.** DRD §10 says the software must not guarantee response times.
   Showing measured averages internally is fine; patient-facing wording needs review.
5. **"Neonatal"** patient option. Neonatal is a controlled extension, not in the pilot classes
   (DRD §1.2).
6. **Sample data** (names, vehicle registrations, booking IDs) must be replaced with clearly
   fictitious data in demos and never mixed with real records.

---

## TD-001: Backend framework and database stack (CLOSED)

**Decision.** NestJS (TypeScript) with PostgreSQL/PostGIS, TypeORM and Redis; React (Next.js)
for web; Flutter for mobile. This matches both client documents (FTS §12, DRD §8).

**History.** On 2026-11-27 a switch of the backend to Python/Django was raised. The project
lead then confirmed the existing stack: _"don't change, use the existing ones only"_. Later the
same day the full repository architecture was formally confirmed as
[ADR-001](../architecture/TECHNOLOGY_DECISIONS.md#adr-001-one-repository-three-areas-centralised-backend-approved).

---

## OQ-018: Compliance workflow rules (Milestone 2)

The DRD gives the compliance **states** (Draft / Pending / Approved / Suspended / Expired) but not
the transition rules. Milestone 2 implements these engineering defaults, all in
`bellnova-backend/src/modules/fleet/compliance-rules.ts`:

1. **Submit** needs every required document present, not rejected and not expired. **Approve**
   needs each one verified and unexpired, plus all required equipment recorded as present.
2. **Return**, **suspend** and **reinstate** need a reason. Reinstating leads back to `PENDING`,
   meaning a fresh review, not straight to `APPROVED`.
3. **Expiry:** an approved resource becomes `EXPIRED` when a required document lapses. A
   document is valid through its expiry date in India time. Renewing early keeps the resource
   eligible.
4. **Dispatch eligibility** needs the partner, the resource and all required documents to be
   valid.
5. **Editing:** vehicle and partner details can be edited only in `DRAFT`. Verified evidence
   can't be changed.
6. **Conflict of interest:** a reviewer can't review an organisation they belong to.

**Needed:** the client's confirmation or changes. Also needed: the reminder lead times for
expiry alerts (FTS §8, "configurable alerts"; delivery comes with the notifications module).

**Milestone 2 decisions recorded (project lead, 2026-11-30):** M2-D1 required documents = DRD
list; M2-D2 equipment checklist admin-managed and empty; M2-D3 S3-compatible storage
(SeaweedFS locally); M2-D4 bank details deferred. See
[MILESTONE_2_PLAN.md](../milestones/MILESTONE_2_PLAN.md).

---

## OQ-019: Dispatch defaults (Milestone 3)

Engineering defaults in Milestone 3, all configurable. Please confirm or change:

1. **Category matching:** exact category match only. An ALS ambulance is not offered for a
   BLS request. Should a higher class be allowed to serve a lower one?
2. **Thresholds:** search radius 50 km, offer timeout 60 s, location considered stale after 120 s.
3. **Cancellation reasons:** `PATIENT_REQUEST`, `ARRANGED_OTHER_TRANSPORT`, `NO_LONGER_REQUIRED`,
   `DUPLICATE`, `OTHER`.
4. **Who can cancel when:** requesters can cancel until the ambulance has arrived. After that,
   only a dispatcher can end the trip, as `FAILED`. Any cancellation fee is decided in the
   tariff milestone.
5. **Emergency numbers:** 112 and 108 are shown when no ambulance can be found. Verify these
   before launch.
6. **Trip start:** `ON_TRIP` is set manually by the crew. Pickup OTP verification (FTS §3.2) is
   planned.
7. **Reassignment:** a reassigned vehicle is taken offline, and the crew must go online again
   deliberately (the vehicle may have a fault).

**Decisions M3-D3 and M3-D4 (project lead, 2026-11-30):** offers go to one ambulance at a time;
the scope is core dispatch, with the fare shown as "quote required".

---

## OQ-020: Fare formula, tax and money rules (Milestone 4)

Decisions M4-D1..D4 (project lead, 2026-11-30) are recorded in
[MILESTONE_4_PLAN.md](../milestones/MILESTONE_4_PLAN.md). The following need client, tax-adviser or
legal sign-off before billing goes live. **No amounts are configured in the system**; finance enters
them all.

1. **Formula order:** base + distance + waiting, × category multiplier, + crew/equipment, then night
   surcharge, then adjustments, then tax; tolls and parking untaxed; total rounded to the rupee.
2. **Tax:** a single tax percentage per plan, applied to the taxable part. GST treatment (rates, place
   of supply, exemptions for ambulance services, invoice format and numbering `BN/<FY>/<n>`) needs a
   tax adviser.
3. **Merchant of record:** the ledger assumes Bellnova invoices the customer and owes the tax
   (OQ-015).
4. **Distance:** the final bill uses the GPS path recorded during the trip. When GPS is missing, the
   estimate distance is used and the bill is flagged for review.
5. **Waiting time** is billed from arrival to patient on board. Is this correct?
6. **Refund policy and credit notes:** refunds are manual and authorised. When is a refund due, and
   how much? Should a credit note be issued?
7. **Cancellation charges:** none until defined (OQ-019 #4).
8. **Settlements:** should a different person approve a payout than the one who created it
   (four-eyes)? Bank account details and the payout method come with the settlement-rails
   milestone (M2-D4).
9. **Outstation / return trips** and **coupons** (FTS §3.7, §6) are not yet modelled.

---

## OQ-021: Notification wording, languages and channels (Milestone 5)

Decisions M5-D1..D4 (project lead, 2026-11-30) are in
[MILESTONE_5_PLAN.md](../milestones/MILESTONE_5_PLAN.md). Please review before go-live:

1. **English wording.** All 20 seeded templates are drafts, written to avoid names, phone
   numbers, addresses and clinical details. They need client approval.
2. **Telugu and Hindi.** Approved translations are needed (machine translation is not
   acceptable for patient-facing medical messages). They are added as data, with no code change.
3. **SMS provider and DLT.** Indian SMS needs a registered sender ID and registered templates
   (DLT). The template wording above will have to be registered, so approve the final wording first (OQ-004).
4. **Which channels for which events.** The default set is listed in the plan. For example,
   should the patient also get an SMS when the trip starts or completes?
5. **Reminder lead times** for expiring documents: 30, 7 and 1 days (OQ-018).
6. **Retention of the communication log** (FTS §9, "according to policy"): OQ-006.
7. **Push provider** (for example Firebase). A real adapter needs a project and credentials.
8. **Missing from this milestone:** e-mail, masked calling and chat (DRD §3.3), and an
   escalation board with supervisor alerts for critical incidents (FTS §10).

---

## OQ-022: Incident, complaint and escalation defaults (Milestone 6)

Engineering defaults in [MILESTONE_6_PLAN.md](../milestones/MILESTONE_6_PLAN.md). Please confirm
or change them with the operations team:

1. **Severity levels and categories.** LOW, MEDIUM, HIGH, CRITICAL, with 8 categories from the
   DRD §6.1 board topics. Who decides what is "critical"?
2. **Acknowledgement deadlines.** CRITICAL escalates after 5 minutes unacknowledged, HIGH after 15,
   up to level 3. What should each level do (for example, call the duty manager)? Today every
   escalation alerts all Shift Supervisors again.
3. **Who is alerted.** Shift Supervisors only. Should Super Admins or the fleet owner also be alerted?
4. **Late-arrival threshold:** 30 minutes after assignment (a setting). Should it depend on the distance?
5. **Complaint categories** (service delay, crew conduct, billing, safety, other) and the limit of 5
   complaints per booking.
6. **Who handles complaints.** There is no Customer Support role in the approved list (OQ-003), so
   Shift Supervisor, Compliance/Quality and Super Admin handle them. Is that right?
7. **Low-rating threshold:** 2 out of 5 or less alerts supervisors (a setting).
8. **Escalation to the emergency services and the staffed SOS line** (DRD §3.3) are not built.
   They need the operational protocol (OQ-015, "emergency classification").
9. **Retention** of incident evidence, GPS history and complaints (OQ-006). Nothing is deleted today.

---

## OQ-023: Command Centre access and session policy (Milestone 7)

Engineering defaults in [MILESTONE_7_PLAN.md](../milestones/MILESTONE_7_PLAN.md). Please confirm or
change them:

1. **Who may enter the Command Centre, and what each role sees.** Today the console shows a screen only
   to people holding the matching backend permission: Dispatch needs dispatch access, Escalations needs
   incident access, Audit needs audit access. Compliance / Quality therefore sees only Escalations. Is
   that right?
2. **Idle and maximum session length** for control-room staff. The web app currently relies on the
   backend's token lifetimes and the browser cookie (an upper bound of 30 days). Control rooms often
   want an idle sign-out (for example 15 minutes) and a maximum shift length. Please give the values.
3. **Shared workstations.** Every sign-in needs a one-time code on the person's own mobile number
   (OQ-004, OQ-016). Is that acceptable on a shared control-room PC, or does the client want another
   method (for example single sign-on, or a hardware key under OQ-007)?
4. **Concurrent sessions.** May one person be signed in on several workstations at once?
5. **Map provider** for the dispatch map (OQ-015). Until chosen, the map is a clearly labelled stand-in.
6. **Wall-display session.** Will control rooms need a **read-only wall display** (a big screen showing the
   queue and escalation board) that stays signed in for the whole shift, without a person typing a code
   each time? If yes, it needs its own kind of account or device credential with read-only rights and a
   long, revocable session, and a decision on how it is issued and who can revoke it. Today every session
   needs a one-time code and is renewed only while a person's role is valid.
7. **Error-tracking provider.** Which service (if any) may receive browser error reports, and where may
   that data be stored? Reports are scrubbed of phone numbers and tokens before they reach any provider.
   Until chosen, reports go to a labelled development stand-in (the browser console).
8. **Web session architecture (ADR-002, accepted as interim).** The domain and hosting that let us move to option A, and whether
   the web apps and API will share one site (which would remove the web server routes).

---

## OQ-024: Live operations definitions (Milestone 7b)

Engineering defaults in [MILESTONE_7_PLAN.md](../milestones/MILESTONE_7_PLAN.md) §7. They are decided in
the backend (`queue-segments.ts`, `queue.service.ts`), not in the web app, so a change needs no screen
change. Please confirm or change them with operations:

1. **Queue segments.** The platform has no separate "emergency" classification yet (OQ-015), so:
   **Emergency** = requested directly by a patient or family; **Hospital** = booked by a hospital desk;
   **Unfulfilled** = still searching and no eligible ambulance was found; **Delayed** = accepted or en route
   for longer than 30 minutes since acceptance (same setting as the escalation board). **Scheduled** is
   always empty because scheduled bookings are not built (OQ-011). Are these the right meanings? Should a
   hospital transfer ever count as an emergency?
2. **Key numbers.** Which KPIs does the control room really want on the dashboard (FTS §18)? Today:
   active, awaiting an ambulance, in progress, longest wait, unfulfilled, delayed, median time to assign
   (last 24 hours), completed / cancelled / failed (last 24 hours), ambulances available / on a trip / with
   no recent location. Is a rolling 24 hours right, or a shift or calendar day (and in which time zone)? Median or average?
3. **Targets and colours.** The dashboard only marks non-zero unfulfilled and delayed counts. Does the client
   have target times (for example "assign within 3 minutes") that should turn a number amber or red?
4. **How fresh is fresh.** While live, the screen re-reads in the background every 30 seconds; when the live
   connection is down it polls every 5 seconds, and it labels data **out of date** after 15 seconds without
   a successful read. Are these acceptable for a control room? The live-update speed (about 1 second today) is set by the backend's
   event processing interval (`NOTIFICATIONS_PROCESS_INTERVAL_MS`, 1 second).
5. **Patient contact.** Hidden by default on a booking and shown only when a person presses "Show patient
   contact", which records one audit entry each time. Is that the right balance? Who besides dispatchers and
   supervisors may see it, and for how long is the audit record kept (OQ-006)?
6. **Personal data on screen.** The queue shows pickup addresses and booking references, no names or
   phone numbers. Is that acceptable for a shared or wall display (OQ-023 item 6)?
7. **Time display.** Times use the browser's own time zone. Should staff always see one fixed zone
   (for example India Standard Time)?
8. **Ambulance and partner names.** The booking detail shows only the end of the ambulance's id, because the
   backend's booking detail has no ambulance or partner names yet. They arrive with the dispatch console
   (M7c).

---

## OQ-025: Dispatch console decisions (Milestone 7c)

Engineering defaults in [MILESTONE_7_PLAN.md](../milestones/MILESTONE_7_PLAN.md) §9. Please confirm or
change them with operations:

1. **How ambulances are ranked.** Today: nearest eligible first (straight-line distance), ties by vehicle
   id. The "ranking breakdown" therefore shows only distance, how many eligible ambulances are ahead, and
   how much farther than the best. Does the client want other factors (road distance or ETA, which needs a
   map provider, partner rating, crew skills, current workload)? Each would be added in the backend.
2. **Which ambulances are listed.** The console lists ambulances that are **on shift** (available or busy)
   and explains why each is excluded. Ambulances that are off shift are not listed. Should they be?
3. **Override.** Supervisors and Super Admins only (OQ-014), one free-text reason, recorded in the audit log.
   Should there be reason categories, a second approval, or a limit on how often a supervisor may override?
4. **Two dispatchers at once.** The backend decides by the booking's state: the second person gets a
   conflict message and a refreshed view. There is no "another dispatcher is looking at this" indicator and
   no soft lock. Is that enough for the control-room volume, or do you want presence or locking?
5. **Retrying an action.** Each action carries an Idempotency-Key so a lost answer can be repeated safely.
   Keys are kept indefinitely today. How long should they be kept (OQ-006), and should keys also be required
   (today they are optional on the API and always sent by the console)?
6. **Reassign.** The released ambulance goes **offline** and its crew must go online again on purpose (a
   Milestone 3 rule, because the vehicle may have a problem). Is that right for every reassignment reason?
7. **Cancel and "mark failed"** exist in the backend but are not in the console yet. Do dispatchers need them
   there, and with what reasons?
8. **GPS freshness.** A location older than 120 seconds counts as out of date (a backend setting), and the
   console shows each ambulance's GPS age. Is 120 seconds right, and should an ambulance with an old
   location ever stay rankable?
9. **Map.** Until a provider is chosen (OQ-015) the map is a clearly labelled schematic stand-in, drawn to
   scale on a plain grid without streets.
