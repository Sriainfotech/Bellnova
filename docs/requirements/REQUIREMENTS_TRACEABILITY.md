# Requirements Traceability Matrix

Links client requirements (FTS / DRD) to backend modules, the surfaces that use them, the
client's phase and the implementation status. Analysis and conflicts:
[REQUIREMENTS_ANALYSIS.md](REQUIREMENTS_ANALYSIS.md), [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).

**Surfaces:** PA = Patient App, DA = Partner/Driver App, HP = Hospital Portal,
CC = Command Centre, FP = Fleet Owner Portal, AF = Admin & Finance, PW = Patient booking web
(see OQ-010), ALL = every surface.

**Phase:** MVP = FTS §15 / DRD MVP build; P2 = FTS §16 / DRD Phase 2; P3 = FTS §17;
? = phase conflict (OQ-011).

**Status:** `DONE` implemented and tested · `PARTIAL` foundation in place · `PLANNED` not
started · `BLOCKED` waiting on an open question.

All business logic is implemented in `bellnova-backend` (ADR-001). Surfaces only consume the APIs.

## Platform foundation and non-functional

| ID | Requirement | Source | Module | Surface | Phase | Status |
|---|---|---|---|---|---|---|
| NFR-01 | Versioned REST/JSON APIs | FTS §13, DRD §9.1 | bootstrap | ALL | MVP | DONE (`/api/v1`) |
| NFR-02 | OpenAPI 3.x specification | DRD §9.1 | bootstrap | ALL | MVP | DONE (`/api/docs/openapi.json`) |
| NFR-03 | Request validation | DRD §9.1 | bootstrap | ALL | MVP | DONE (global ValidationPipe) |
| NFR-04 | Structured error codes | DRD §9.1 | common/errors | ALL | MVP | DONE |
| NFR-05 | Correlation IDs | DRD §9.1 | common/request-context | ALL | MVP | DONE |
| NFR-06 | PostgreSQL + PostGIS for transactional and geospatial data | FTS §12, DRD §8 | database | — | MVP | DONE (PostgreSQL 17 / PostGIS 3.5) |
| NFR-07 | Redis for caching / real-time state | FTS §12, DRD §8 | redis | — | MVP | DONE (client + health) |
| NFR-08 | Separate dev / staging / production environments | DRD §8 | config | — | MVP | PARTIAL (env validation; no deployed envs) |
| NFR-09 | Centralised logging | FTS §11 | common/logging | — | MVP | PARTIAL (structured JSON logs; no shipping yet) |
| NFR-10 | Monitoring / health | FTS §11, DRD §8 | health | — | MVP | PARTIAL (liveness/readiness) |
| NFR-11 | CI/CD | DRD §8, §14 | .github | — | MVP | PARTIAL (CI only; no CD, OQ-005) |
| NFR-12 | Dependency checks | DRD §10 | CI | — | MVP | DONE (`npm audit` in CI) |
| NFR-13 | Encryption in transit | FTS §11, DRD §10 | config | — | MVP | PARTIAL (DB TLS enforced in prod; HTTPS at load balancer, OQ-005) |
| NFR-14 | Rate limiting | FTS §11, DRD §9.1 | common | ALL | MVP | PARTIAL (OTP cooldown + hourly cap; general API limits planned) |
| NFR-15 | Pagination | DRD §9.1 | common | ALL | MVP | PARTIAL (keyset paging on audit logs) |
| NFR-16 | Idempotency keys (booking submission, payment callbacks, settlement) | DRD §9.1 | common + bookings/payments | ALL | MVP | PLANNED |
| NFR-17 | Durable queue (notifications, dispatch timeouts, webhooks) | DRD §8 | jobs | — | MVP | PLANNED (technology decision pending) |
| NFR-18 | Object storage for documents | FTS §12 | storage | — | MVP | DONE (S3-compatible storage; SeaweedFS locally; TDR-010) |
| NFR-19 | WebSockets / real-time with polling fallback | FTS §12, DRD §8 | realtime | PA, DA, HP, CC | MVP | DONE (Socket.IO with Redis adapter; REST polling fallback; M5-D4) |
| NFR-20 | Pluggable maps / geocoding / routing provider | FTS §12, DRD §8 | maps | ALL | MVP | PLANNED |
| NFR-21 | Encryption at rest for sensitive data | FTS §11, DRD §10 | database | — | MVP | PLANNED (managed DB + field-level, OQ-005) |
| NFR-22 | Backups, restore drills, DR | FTS §11, DRD §10 | infra | — | MVP | PLANNED (OQ-005) |
| NFR-23 | 99.9% availability; horizontal scaling | FTS §11 | infra | — | MVP | PARTIAL (stateless app design) |
| NFR-24 | Ordinary APIs < 2 s; load profile and SLOs before launch | FTS §11, DRD §13 | — | — | MVP | PLANNED |
| NFR-25 | Multi-city configuration from day one | DRD §1.2, FTS §11 | admin-config | AF | MVP / P3 | PLANNED |
| NFR-26 | India-region hosting, WAF, secrets management | FTS §12, DRD §8 | infra | — | MVP | BLOCKED (OQ-005) |
| NFR-27 | SAST, pen test before go-live, vulnerability management | DRD §10 | CI / process | — | MVP | PLANNED |
| NFR-28 | WCAG 2.2 AA, responsive, localisation tokens | DRD §11 | web / mobile | ALL UI | MVP | PLANNED (UI milestones) |

## Identity, access, organisations, audit (Milestone 1, Tasks 5–6)

| ID | Requirement | Source | Module | Surface | Phase | Status |
|---|---|---|---|---|---|---|
| IAM-01 | OTP-based mobile login | FTS §3.1, DRD §3.1 | auth | PA, DA | MVP | PARTIAL (works with dev OTP adapter; production SMS provider BLOCKED on OQ-004) |
| IAM-02 | Login for web users (hospital, fleet, command, admin) | DRD §5, FTS §3.4 | auth | HP, CC, FP, AF | MVP | DONE (mobile OTP for all users, OQ-016) |
| IAM-03 | MFA for privileged users | FTS §14, DRD §10 | auth | CC, AF | MVP | BLOCKED (OQ-007): roles flagged `is_privileged`; go-live blocker |
| IAM-04 | Device / session management | FTS §14 | auth | ALL | MVP | DONE (list/revoke own sessions; rotation; reuse detection) |
| IAM-05 | Roles per FTS §2 / DRD §2 | FTS §2, DRD §2 | access-control | ALL | MVP | DONE (10 DRD roles seeded, OQ-003) |
| IAM-06 | Configurable role permissions | FTS §3.6 | access-control | AF | MVP | PARTIAL (roles/permissions are data; admin editing API planned) |
| IAM-07 | Organisation-level data isolation | DRD §2 | organizations, memberships | ALL | MVP | DONE (server-side membership checks; e2e isolation tests) |
| IAM-08 | Hospital department/team access | DRD §5 | organizations | HP | MVP | PLANNED (departments/teams within hospitals) |
| IAM-09 | Hospital user management | FTS §3.4, DRD §5 | memberships | HP | MVP | DONE (API: add, change roles, suspend/revoke with reason) |
| IAM-10 | Fleet owner user management | FTS §3.3 | memberships | FP | MVP | DONE (API: same as IAM-09 for fleet partners) |
| IAM-11 | Role- and purpose-based access; periodic access review | FTS §14, DRD §10 | access-control | AF | MVP | PARTIAL (RBAC + audited platform override; periodic access review planned) |
| IAM-12 | Profiles: self, family/dependants, attendants; emergency contacts | FTS §3.1, DRD §3.1 | patients | PA | MVP | PLANNED |
| IAM-13 | Guest emergency-request flow | DRD §3.1 | auth, bookings | PA | ? | BLOCKED (OQ-013) |
| AUD-01 | Log every sensitive action: actor, timestamp, record ID, reason | DRD §2 | audit | ALL | MVP | DONE (Milestone 1 actions) |
| AUD-02 | Tamper-evident / immutable audit records | FTS §11, DRD §6.1 | audit | AF | MVP | DONE (append-only triggers + hash chain + integrity endpoint) |
| AUD-03 | Audit review by supervisors / super admin | DRD §2 | audit | CC, AF | MVP | PARTIAL (audit read API; UI later) |
| AUD-04 | Audit retention | — | audit | AF | MVP | BLOCKED (OQ-006) |

## Patient booking, tracking, post-trip

| ID | Requirement | Source | Module | Surface | Phase | Status |
|---|---|---|---|---|---|---|
| BKG-01 | Booking state machine | FTS §4, DRD §6.3 | bookings | ALL | MVP | DONE (FTS 12 states + DRD labels, M3-D1; immutable history) |
| BKG-02 | Pickup by current location, pin, search, manual text, landmark | FTS §3.1, DRD §3.1–3.2 | bookings, maps | PA, HP | MVP | PARTIAL (map pin / manual address + landmark; search depends on maps provider) |
| BKG-03 | Service category: Patient Transport / BLS / ALS | DRD §1.2, §3.2 | catalogue | ALL | MVP | DONE |
| BKG-04 | Mobility needs, oxygen/equipment requests, notes | DRD §3.2 | bookings | PA, HP | MVP | DONE (mobility needs, notes; stored separately from booking data) |
| BKG-05 | Book Now / Schedule Later / Inter-Hospital Transfer | DRD §3.2, FTS §3.1 | bookings | PA, HP | ? | PARTIAL (Book Now; Schedule Later deferred, M3-D4) |
| BKG-06 | Estimate or "quote required" with terms before confirmation | DRD §3.2, FTS §3.1 | tariffs | PA, HP | MVP | DONE (estimate before booking or "quote required"; M4-D3) |
| BKG-07 | Availability provisional until partner accepts | DRD §3.2 | bookings | PA, HP | MVP | DONE |
| BKG-08 | No unnecessary clinical data; hospital reference number | DRD §3.2 | bookings | PA, HP | MVP | DONE (hospital reference; no clinical fields) |
| BKG-09 | Cancellation with reason code | FTS §3.1, §4 | bookings | PA, HP, CC | MVP | DONE (reason codes as data, OQ-019) |
| BKG-10 | Idempotent booking submission | DRD §9.1 | bookings | PA, HP | MVP | DONE (Idempotency-Key) |
| BKG-11 | Immutable status history | DRD §9.1 | bookings | ALL | MVP | DONE (append-only booking_status_history) |
| TRK-01 | Live map tracking with last-updated time and approximate ETA | DRD §3.3 | locations, realtime | PA, HP, CC | MVP | PARTIAL (live position and last-updated time over WebSocket; ETA needs maps provider) |
| TRK-02 | Vehicle/crew identifiers; change notifications | DRD §3.3 | trips | PA, HP | MVP | DONE (assignment, arrival and cancellation notices + live status) |
| TRK-03 | Share trip link with expiring token, no raw identifiers or exact locations | DRD §3.3, §9.1 | trips | PA | MVP | PLANNED |
| TRK-04 | Masked call/chat | DRD §3.3 | communications | PA, DA | MVP | PLANNED (provider TBD) |
| TRK-05 | Offline and GPS-stale warnings | DRD §3.3, §13 | locations | PA, CC | MVP | DONE (stale flag for requester and command centre) |
| TRK-06 | SOS / support with public emergency numbers | DRD §3.3, §10 | support | PA | MVP | PARTIAL (public emergency numbers; staffed SOS routing OQ-022) |
| TRK-07 | Location sharing stops at the appropriate lifecycle point | DRD §13 | locations | PA | MVP | DONE (sharing stops at completion) |
| PST-01 | Invoice / receipt with itemised adjustments | DRD §3.4, FTS §3.1 | invoices | PA, HP | MVP | DONE (itemised bill, invoice number, adjustments) |
| PST-02 | Trip history, feedback, ratings | FTS §3.1, DRD §3.4 | trips, feedback | PA | MVP | DONE (trip history, rating 1-5 with comment) |
| PST-03 | Complaint tickets; refund status | DRD §3.4, FTS §15 | complaints | PA, HP, AF | MVP | DONE (complaint tickets with lifecycle and resolution note; refunds stay a finance action) |

## Partner onboarding, compliance, driver workflow, fleet

| ID | Requirement | Source | Module | Surface | Phase | Status |
|---|---|---|---|---|---|---|
| CMP-01 | Partner KYC, business and banking info, agreement, city authorisation | DRD §4.1 | partners | FP, AF | MVP | PARTIAL (business profile + KYC/agreement/city documents; bank details deferred M2-D4) |
| CMP-02 | Vehicle documents (RC, permit, fitness, insurance), classification, equipment checklist, photos | DRD §4.1, FTS §3.6 | vehicles, compliance | FP, AF | MVP | DONE (RC, permit, fitness, insurance, photographs; classification; equipment checklist) |
| CMP-03 | Driver licence and crew credentials with validity and review status | DRD §4.1 | crew, compliance | FP, AF | MVP | DONE (driving licence + crew credentials with validity and review status) |
| CMP-04 | Document record fields (type, number, authority, dates, status, verifier, evidence) | FTS §8 | compliance | FP, AF | MVP | DONE (type, number, authority, dates, status, verifier, evidence files) |
| CMP-05 | Compliance states Draft/Pending/Approved/Suspended/Expired; only approved dispatchable | DRD §4.1 | compliance | ALL | MVP | DONE (state machine; only APPROVED + valid documents are dispatch-eligible; rules OQ-018) |
| CMP-06 | Configurable pre-expiry alerts and re-verification reminders | FTS §8, DRD §4.1 | compliance, notifications | DA, FP | MVP | DONE (expiry reminders at configurable lead times; OQ-018) |
| CMP-07 | Automatic blocking on critical expiry | FTS §8, §16, DRD §4.1 | compliance | — | ? | DONE (live eligibility + expiry sweep; confirm phase OQ-011) |
| CMP-08 | Suspension / delisting | FTS §3.6 | compliance | AF | MVP | DONE (suspend/reinstate with reason; audited) |
| DRV-01 | Vehicle selection; online/offline; GPS heartbeat; battery/network indicators | FTS §3.2, DRD §4.2 | locations | DA | MVP | DONE (vehicle selection, online/offline, heartbeat, battery/network) |
| DRV-02 | Job offer; accept/decline within configured timeout | DRD §4.2 | dispatch | DA | MVP | DONE (sequential offers, configurable timeout) |
| DRV-03 | Trip statuses (geofenced or manual) | DRD §4.2 | trips | DA | MVP | DONE (manual one-step transitions) |
| DRV-04 | OTP or equivalent pickup verification | FTS §3.2 | trips | DA, PA | MVP | PLANNED (pickup OTP, OQ-019 #6) |
| DRV-05 | Additional-charge authorisation; trip proof; cancellation reasons | FTS §3.2, DRD §4.2 | trips, tariffs | DA | MVP | DONE (crew tolls/parking/additional charges; cash recording) |
| DRV-06 | Minimum necessary patient information for drivers | DRD §4.2 | trips | DA | MVP | DONE (no patient details before acceptance) |
| DRV-07 | Background location only during authorised trips | DRD §8 | — (mobile) | DA | MVP | PLANNED |
| DRV-08 | Earnings and settlements view | FTS §3.2 | settlements | DA | MVP | PARTIAL (fleet statement API; per-driver earnings later) |
| FLT-01 | Vehicles, drivers/crew, assignment, availability, utilisation, history | FTS §3.3, DRD §4.3 | fleet | FP | ? | PARTIAL (vehicles, crew, live status; assignment/utilisation later) |
| FLT-02 | Expiry dashboard, suspensions, audit findings, training records | DRD §4.3 | compliance | FP | ? | PARTIAL (expiry dashboard, suspensions; training records later) |
| FLT-03 | Ledger, fees, taxes, deductions, payouts, disputes, statements | DRD §4.3 | settlements | FP | ? | PARTIAL (partner ledger, payout batches, statements; disputes and downloads later) |

## Hospital

| ID | Requirement | Source | Module | Surface | Phase | Status |
|---|---|---|---|---|---|---|
| HSP-01 | New / scheduled / discharge / referral / inter-hospital requests | FTS §3.4, §7, DRD §5 | bookings | HP | MVP / ? | PARTIAL (immediate requests with reference; scheduled later) |
| HSP-02 | Clinically selected category; clinician responsible for fitness | DRD §5 | bookings | HP | MVP | PLANNED |
| HSP-03 | Availability / estimated arrival on request; assigned vehicle on acceptance | FTS §7 | dispatch | HP | MVP | PARTIAL (assigned vehicle and status; ETA needs maps provider) |
| HSP-04 | Booking queue, live tracking, escalation, receiving hospital, closure | FTS §3.4, DRD §5 | bookings, trips | HP | MVP | PARTIAL (queue, tracking, closure; receiving-hospital details later) |
| HSP-05 | Discharge planning: future slots and planned-discharge queue | FTS §7 | bookings | HP | ? | BLOCKED (OQ-011) |
| HSP-06 | Recurring transport | FTS §3.4, §16 | bookings | HP | P2 | PLANNED |
| HSP-07 | Enterprise accounts: cost centre, department, payer type, billing refs | FTS §7, DRD §5 | hospitals, invoices | HP | P2 | PLANNED |
| HSP-08 | Account tariffs, credit limits, credit account, invoices | FTS §3.4, DRD §5 | contracts, invoices | HP, AF | MVP / P2 | PARTIAL (contract tariffs, credit status, invoices; credit limits later) |
| HSP-09 | MIS, SLA dashboard, monthly service-level reports | FTS §3.4, DRD §5 | reports | HP | MVP (essential) / P2 (advanced) | PLANNED |
| HSP-10 | Consent/privacy notices; audit and export controls | DRD §5 | privacy, audit | HP | MVP | PLANNED |

## Command centre and dispatch

| ID | Requirement | Source | Module | Surface | Phase | Status |
|---|---|---|---|---|---|---|
| DSP-01 | Eligibility filters before ranking (offline, suspended, non-compliant, zone, category, capability) | FTS §5, DRD §6.2 | dispatch | CC | MVP | DONE |
| DSP-02 | Never dispatch incompatible vehicle because it is nearest | DRD §6.2 | dispatch | CC | MVP | DONE (tested: closer non-compliant / wrong-category / stale vehicles excluded) |
| DSP-03 | Ranking by configurable factors | FTS §5, DRD §6.2 | dispatch | CC | MVP / P2 | PARTIAL (distance ranking; other factors Phase 2) |
| DSP-04 | Sequential or batch offers | DRD §6.3 | dispatch | CC, DA | MVP | DONE (sequential, M3-D3) |
| DSP-05 | Override with mandatory reason and immutable audit trail | FTS §5, DRD §6.1 | dispatch, audit | CC | MVP | DONE (supervisors only, M3-D2) |
| DSP-06 | Live city map; vehicle states; stale-GPS indicators | FTS §3.5, DRD §6.1 | locations, realtime | CC | MVP | DONE (live positions over WebSocket) |
| DSP-07 | Segmented demand queue | DRD §6.1 | bookings | CC | MVP | DONE (queue + escalation board with priorities) |
| DSP-08 | Booking timeline, call notes, contact history, customer communication | FTS §3.5, DRD §6.1 | bookings, communications | CC | MVP | PLANNED |
| DSP-09 | Escalation board; reassignment; incident flag; supervisor controls | FTS §3.5, DRD §6.1 | dispatch, incidents | CC | MVP | DONE (reassign, fail, cancel, escalation board) |
| DSP-10 | Service zones / city boundaries | FTS §3.6, §16, DRD §2 | admin-config | AF | ? | BLOCKED (OQ-011) |

## Pricing, payments, billing, settlement

| ID | Requirement | Source | Module | Surface | Phase | Status |
|---|---|---|---|---|---|---|
| FIN-01 | Configurable tariff components | FTS §6, DRD §7 | tariffs | AF | MVP (basic) | DONE (configurable tariff plans, versioned; no values seeded; OQ-020) |
| FIN-02 | No hard-coded commission, fees, settlement frequency, refund rules, contract rates | DRD §7, §15 | tariffs, settlements | — | MVP | DONE (all fees, rates and cycles are data; tests use illustrative values) |
| FIN-03 | Price changes attributable to rule or authorised adjustment; estimate vs final bill | FTS §6, DRD §3.4 | tariffs | PA, HP | MVP | DONE (versioned quotes; every change from a rule or authorised adjustment) |
| FIN-04 | Quote versioning; customer approval of material changes | DRD §7, §3.4 | tariffs | PA, HP | MVP | DONE (quote versions; requester approval of additional charges) |
| FIN-05 | Coupons / authorised concessions | FTS §3.7 | tariffs | AF | MVP | PARTIAL (authorised discounts; coupons later) |
| FIN-06 | Gateway, UPI, cash, credit; no card storage | FTS §3.7, DRD §3.4 | payments | PA, HP | MVP | PARTIAL (cash, bank transfer, gateway interface + test provider; real gateway pending OQ-015) |
| FIN-07 | Webhook verification; idempotent posting; partial/refunded/failed | DRD §7 | payments | — | MVP | DONE (HMAC verification, idempotent per event and payment reference) |
| FIN-08 | Trip ledger; partner ledger (GBV, fee, taxes, adjustments, net) | FTS §3.7, DRD §7 | settlements | FP, AF | MVP | DONE (append-only ledger; partner payable with platform fee and pass-through) |
| FIN-09 | Configurable settlement batches; reconciliation; exception queue | DRD §7 | settlements | AF | MVP | DONE (settlement batches per agreement cycle; reconciliation exceptions) |
| FIN-10 | Refunds; adjustments | FTS §3.7 | payments | AF | MVP | PARTIAL (manual authorised refunds; policy and credit notes OQ-020) |
| FIN-11 | Hospital/corporate credit billing, ageing, collections, tax documents, export | FTS §3.7, DRD §7 | invoices | HP, AF | P2 | PARTIAL (hospital credit status + contract tariffs; ageing and collections later) |
| FIN-12 | Tax fields | FTS §3.7 | invoices | AF | MVP | PARTIAL (tax line per plan; GST specifics OQ-020) |

## Notifications, incidents, analytics, administration

| ID | Requirement | Source | Module | Surface | Phase | Status |
|---|---|---|---|---|---|---|
| NOT-01 | Push/SMS for lifecycle events, offers, payments, expiry, escalation | FTS §9 | notifications | ALL | MVP | PARTIAL (11 events; SMS/push behind provider interfaces with dev adapters; real providers OQ-004) |
| NOT-02 | Central, versioned, multilingual templates; communication logs | FTS §9, §3.6 | notifications | AF | MVP | PARTIAL (central, versioned, per-language templates with English fallback; Telugu/Hindi texts OQ-021) |
| INC-01 | One-tap incident reporting with severity, category and attachments | FTS §10 | incidents | DA, CC | MVP | DONE (one-step report by crew and command; severity, category, booking, vehicle, notes, attachments; categories and severities OQ-022) |
| INC-02 | Immediate supervisor alerts for critical events | FTS §10 | incidents | CC | MVP | DONE (HIGH/CRITICAL alert all supervisors by in-app, SMS and live; automatic escalation) |
| INC-03 | Preserve trip timeline, GPS events, communications for investigation | FTS §10 | incidents, locations | CC, AF | MVP | DONE (append-only incident timeline + linked trip timeline and GPS count; nothing deleted; retention OQ-006) |
| ANL-01 | Analytics set (FTS §3.8) | FTS §3.8 | reports | AF, HP | MVP (essential MIS) / P2 | PLANNED |
| ANL-02 | Minimum management KPIs | FTS §18 | reports | AF | MVP | PARTIAL (completed trips, assignment time data, ratings and incidents recorded; KPI reporting endpoints later) |
| ADM-01 | Tariff configuration, vehicle classification, equipment checklist | FTS §3.6 | admin-config | AF | MVP | PARTIAL (vehicle classification + equipment checklist; tariffs later) |
| ADM-02 | Content / notification templates | FTS §3.6 | notifications | AF | MVP | PLANNED |
| PRV-01 | Separate sensitive patient notes from booking metadata | FTS §14, DRD §10 | patients | — | MVP | PLANNED |
| PRV-02 | Consent/notice, retention/deletion, data-subject requests, breach response | FTS §14, DRD §10 | privacy | ALL | MVP | PLANNED (legal review) |
| SAF-01 | No diagnosis; no guaranteed response times; public emergency fallback | FTS §1, DRD §10 | — (all) | ALL | MVP | PLANNED (design rule) |
