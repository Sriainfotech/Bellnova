# Phase 2 plan: Partner onboarding & compliance core

Branch `phase-2-partner-onboarding` (stacked on `phase-1-foundations`, which is verified: report + 252 backend unit
tests re-run). Decisions relied on: D-08, D-09, D-10, D-11 (all Accepted, `docs/decisions-log.md`), D-02 (roles), D-27 (seed).
Status: **plan only, no code written yet.** Items marked **ASK** need an answer before the build step they affect.

## 1. What exists today (read from the code)

| Area | Today | Phase 2 consequence |
| --- | --- | --- |
| `compliance-rules.ts` | `nextStatus` table: SUBMIT, APPROVE, RETURN, SUSPEND, REINSTATE, EXPIRE; statuses DRAFT/PENDING/APPROVED/SUSPENDED/EXPIRED | add `REJECT` (PENDING → REJECTED, reason required, terminal) and status `REJECTED` |
| `compliance.service.ts` | `review()` (reason, conflict-of-interest 403, approval blockers, audit with `previousStatus/status`); `vehicleEligibility()` returns `{eligible, blockingReasons: string[]}` used by dispatch | keep that shape (dispatch reads it); add a **machine-readable** layer on top for E2.13/14 |
| `documents.service.ts` | `decide()` VERIFY/REJECT, `openFile()` audited, no masking | masking, reveal, 423 gate, eligibility recompute after a decision |
| `fleet.mappers.ts` | `documentView` returns raw `documentNumber` | mask sensitive types in every response |
| `domain-events.ts` | no eligibility event | add `vehicle.eligibility_changed` |
| `compliance-admin.controller.ts` | review-queue, catalogue (`@Authenticated`), catalogue edits, expiring, expiry-sweep | catalogue GET stays `@Authenticated` (see D1 below) |
| `fleet.entities.ts` | `ComplianceStatus` has no REJECTED; `PartnerProfile` has no review marker | extend entities |
| Seeded document types | PARTNER: PARTNER_KYC, OWNER_AGREEMENT, CITY_AUTHORIZATION, **none required**; CREW: DRIVING_LICENCE (required), CREW_CREDENTIAL | prototype's "4 organisation documents" and crew credentials need new types (**ASK 1**) |
| Admin web | only Phase 1 screens; A-01…A-07 are "Coming in Phase 2" placeholders via the registry | build 8 screens, set `built: true` |

## 2. Questions that need your answer (these touch business rules, so I will not decide them)

1. **Which partner and crew documents are required?** The prototype shows 4 organisation documents (certificate of
   incorporation, GST registration, bank proof, owner ID) and crew credentials (driving licence, government ID, police
   verification, life-support training). The repo has none of the partner ones and only the licence for crew.
   *Recommendation:* add these as new `document_types` rows in the migration (codes `PARTNER_INCORPORATION`,
   `PARTNER_GST`, `PARTNER_BANK_PROOF`, `PARTNER_OWNER_ID`, `GOVERNMENT_ID`, `POLICE_VERIFICATION`, `BASIC_LIFE_SUPPORT`),
   with `is_required` = true for the four partner ones and licence/government ID/police verification for crew, logged in
   `docs/decisions-log.md` as an **engineering default pending M2-D1/OQ-018**. They are catalogue entries, not money, but
   they decide who can be approved, so I want your OK.
2. **How long does a reveal last?** "Short window" is a business value. *Recommendation:* env `DOCUMENT_REVEAL_MINUTES`,
   default 10, flagged `PLACEHOLDER` in config and in the decisions log (rule 3).
3. **Masking scope.** Rule: sensitive numbers are masked in *every* response. That also masks them for the Fleet Owner's
   own listing (a Fleet Portal contract change, additive: the value becomes `••••1234`). Fleet Portal is not built yet.
   *Recommendation:* mask for everyone; only a valid reveal (platform reviewers) unmasks.
4. **Catalogue permission.** The roadmap lists E2.17 as `platform.compliance.configure`, the code is `@Authenticated`
   (Fleet Portal needs to read it). *Recommendation:* keep `@Authenticated` for GET (backward compatible); writes stay
   `configure`. A-07 is still gated by the screen permission. I will note the deviation in the report.

## 3. Ordered steps

### Step 1: Backend rules and migration
- `fleet.entities.ts`: `REJECTED` in `COMPLIANCE_STATUSES`; `PartnerProfile` + `reviewStartedAt`, `reviewStartedByUserId`,
  `onboardingSource`; `DocumentType` + `isSensitive`; new entities `CompliancePolicyVersion`, `DocumentReveal`.
- `compliance-rules.ts`: `REJECT` in `ReviewDecision`/`TRANSITIONS`/`REASON_REQUIRED`; export `eligibilityStatus()` (pure
  function: ELIGIBLE / PENDING_REVIEW / INELIGIBLE / BLOCKED from facts) and reason codes (see Step 2).
- `compliance-rules.spec.ts`: REJECT (allowed only from PENDING, terminal, reason required), RETURN, SUSPEND/REINSTATE,
  eligibility reasons table.
- Migration `1796400000000-ExtendComplianceForConsole.ts` (registered in `migrations/index.ts`), with `down()`:
  - `partner_profiles` + `review_started_at`, `review_started_by_user_id`, `onboarding_source` (`FLEET_PORTAL|ADMIN`, default `FLEET_PORTAL`)
  - the `compliance_status` CHECK on partner/vehicle/crew adds `REJECTED` (`down()` refuses while REJECTED rows exist)
  - `document_types.is_sensitive`; mark `GOVERNMENT_ID`, `POLICE_VERIFICATION` sensitive (D-10), plus the new types of ASK 1
  - `compliance_policy_versions (version PK, snapshot jsonb, reason, published_by_user_id, published_at)`
  - `document_reveals (id, document_id, user_id, reason, expires_at, created_at)` with index on `(document_id, user_id, expires_at)`
  - permission `platform.documents.reveal` granted to SUPER_ADMIN and COMPLIANCE_QUALITY
  - **No fare/tax/fee/time value in the migration.**
- `env.validation.ts`: `DOCUMENT_REVEAL_MINUTES` (placeholder, ASK 2).

### Step 2: Eligibility (single source of truth)
- `ComplianceService.vehicleEligibilityDetail(vehicleId)` returns `{vehicleId, status, reasons:[{code, documentTypeCode?}], computedAt}`.
  Reason codes: `PARTNER_NOT_APPROVED`, `PARTNER_SUSPENDED`, `PARTNER_DOCUMENT_MISSING`, `VEHICLE_NOT_APPROVED`,
  `VEHICLE_BLOCKED`, `DOCUMENT_MISSING_OR_INVALID`, `EQUIPMENT_MISSING`. Statuses: BLOCKED (vehicle SUSPENDED) >
  INELIGIBLE (rejected/expired document or partner not approved) > PENDING_REVIEW > ELIGIBLE.
- The existing `vehicleEligibility()` (dispatch) is rebuilt on the same function so there is one rule set; its public shape
  `{eligible, blockingReasons}` is unchanged. A unit test asserts dispatch and the API agree.
- **No field in either response says "available" or "online"** (rule 2); test greps the response.
- `vehicle.eligibility_changed` added to `DomainEvent`: `{vehicleId, organizationId, from, to, reasons[], at}`.
- Change detection without a new column: compute eligibility *before* and *after* inside the decision transaction
  (document decision, vehicle/crew/partner review, equipment change by a reviewer). A partner decision recomputes all of
  its vehicles. If `from !== to`: write audit `compliance.eligibility_changed` **inside** the transaction (durable source),
  collect the event, **publish after commit** (once). Expiry-sweep path stays Phase 3 (out of scope per the prompt); I will
  note in the report that expiry by time passing publishes only when the sweep runs.

### Step 3: Console read API (`fleet/compliance-console.controller.ts` + `compliance-console.service.ts`, new)
All lists return `{items, page, pageSize, total}` (`page` 1-based, `pageSize` default 25, max 100; unknown query params 400).
| Endpoint | Notes |
| --- | --- |
| E2.01 `GET /admin/summary` | each count is present only if the caller holds the permission behind it: `orgsToReview/documentsPending/crewPending` need `platform.compliance.review`; `expiringWithin30`, `ineligibleOrBlocked` need `platform.fleet.read`; `configChangesPending` is Phase 3 and is absent. Route needs `platform.fleet.read` |
| E2.03 `GET /compliance/partners` | filters `status`, `q`, paging; returns status, `underReview` (marker), `onboardingSource`, declared fleet counts (from existing vehicles) |
| E2.04 `GET /compliance/partners/:orgId` | profile, organisation documents (masked), vehicles with eligibility, status history from `audit_logs` (entity PARTNER, same query as E3.17) |
| E2.05 `POST …/review-start` | marker only; 403 if reviewer is a member of the org; 409 unless PENDING; audit `compliance.review_started` |
| E2.11 / E2.12 vehicles | list with eligibility + document progress; detail with documents, equipment, assigned crew (read-only), eligibility reasons |
| E2.13 / E2.14 eligibility | platform scope and Fleet Portal scope (`fleet.read`, organisation from the URL, other org's vehicle → 404/403) |
| E2.15 / E2.16 crew | list + detail; sensitive numbers masked |
| E2.22 / E2.23 policy versions | snapshot = required flags, expiry flags, per-category required equipment (canonical JSON); `dirty` = live snapshot differs from the latest; publish needs reason, 409 if nothing changed; decisions record `policyVersion` in audit metadata (no extra column) |
Endpoints marked Built (E2.02, E2.07, E2.08, E2.17-E2.21) are reused, not rebuilt. E2.06 gains REJECT; E2.09 gains the reveal gate.

### Step 4: Masking, reveal, file gate
- `fleet.mappers.ts`: `documentView(d, files, {sensitive, revealed})`; sensitive numbers rendered `••••` + last 4, never in
  audit metadata or logs (existing rule).
- E2.10 `POST …/reveal` (`platform.documents.reveal`; reason required → 400; conflict-of-interest → 403; non-sensitive
  document → 409): inserts `document_reveals` with `expires_at = now + DOCUMENT_REVEAL_MINUTES`, audit
  `compliance_document.revealed` with reason, returns `{documentNumber, expiresAt}`.
- E2.09 file stream: sensitive type without a valid reveal for **this user** → **423** (new `LOCKED` mapping in the error
  filter), still audited on success. List/detail responses unmask only for a user with a valid reveal.

### Step 5: Decisions
- E2.06 `ReviewDecisionDto` adds `REJECT`; `review()` clears `review_started_*` on RETURN/REINSTATE/SUBMIT; audit metadata
  gets the role and `policyVersion`; eligibility recompute (Step 2) runs in the same transaction.
- `documents.service.decide()` triggers recompute for vehicle/crew/partner documents; renewals decided the same way (already
  separate rows of the same type).
- Conflict of interest already returns 403 in `review()` and `decide()`; add it to review-start and reveal; tests cover all four.
- Partner approval stays blocked until every **required** PARTNER document is verified (existing `approvalBlockers`), which
  makes the prototype's "4 documents verified" rule real once ASK 1 is answered.

### Step 6: Contract and docs
- Swagger request **and response** DTOs and documented errors for every new route (`dto/compliance-console.dto.ts`); every
  route has an access decorator. `npm run build`, export `docs/api/openapi.json` (`export-openapi.ps1`), `api:generate`.
- Contract **C-1** written into the OpenAPI descriptions, `docs/api/` (new `COMPLIANCE_ELIGIBILITY_CONTRACT.md`) and roadmap
  section 10 (additive: REJECTED status, masked numbers, reason codes, event payload).
- `docs/decisions-log.md`: P2-D1… (ASK 1-4 answers, role/permission choices). `CLAUDE.md`: new commands/gotchas for Phase 3.

### Step 7: Seed (`src/cli/seed-admin-demo.ts`, re-runnable)
Fictitious prototype scenario through the real services (so statuses, audit and eligibility are genuine): 5 partner orgs
(ABC Ambulance Services SUBMITTED, LifeLine APPROVED, Swift Care CORRECTIONS (DRAFT after RETURN), MediRide SUSPENDED, Green
Cross UNDER REVIEW), 6 vehicles (TS 09 AB 1234 pending with 4 documents + equipment, TS 08 EF 2211 with a renewal, …),
crew (Ravi K., Attendant S., Imran P., Suresh B.) as `DRIVER_EMT` memberships, a Fleet Owner per org, tiny generated PDF
evidence files uploaded to local storage. Numbers in +9199999xxxxx; document numbers invented; **no money values**; the seed
refuses staging/production and resets the golden-path subjects (ABC, TS 09 AB 1234, Ravi K.) so the browser test can rerun.
Prototype's real-world hospital brands do not appear in this phase.

### Step 8: Web (`bellnova-web/admin-finance`)
Registry: A-01, A-02, A-02.2, A-04, A-04.2, A-05, A-05.2, A-07 → `built: true`; add real pages (a dedicated route replaces
the placeholder catch-all for these) with `data-screen-id`, `use-resource`, `ReasonDialog` (every reason-bearing action),
small components, plain language, status badges, empty/loading/error states, paging and search through the API only (no
business logic in the browser: buttons shown from `allowedActions` returned by the API, backend still enforces).
To avoid logic in the UI, the detail endpoints return `allowedActions` (e.g. `APPROVE` disabled with its blocker list).
- A-01 counts + queues (absent counts not rendered); A-02/A-02.2 (status steps, document checklist, decision dialog);
  A-04/A-04.2 (eligibility card with reason codes in words, per-document decisions, equipment checklist, block/unblock,
  "Approve vehicle" once documents verified, D-09); A-05/A-05.2 (masked credentials, reveal dialog with countdown,
  decisions); A-07 (requirement matrix, equipment lists, "Unpublished changes" flag, publish dialog).
- Next.js: read `node_modules/next/dist/docs/` for the routing APIs before writing pages (per `AGENTS.md`).
- No new dependency (rule 8).

### Step 9: Tests
- Unit: `compliance-rules.spec.ts` (REJECT/RETURN/SUSPEND/REINSTATE, eligibility table), masking helper, policy snapshot.
- Backend e2e `test/compliance-console.e2e-spec.ts`: lists/detail/paging, review-start, reveal audit + 423 + expiry,
  eligibility both scopes (Fleet Owner of another org refused), event published **once after commit** (a rolled-back
  decision publishes nothing), audit row `compliance.eligibility_changed`, conflict of interest 403, policy publish N+1,
  summary counts absent without permission. `fleet.e2e-spec.ts`: REJECT, renewal decisions.
- Authz block: every Phase 2 endpoint × SUPER_ADMIN, COMPLIANCE_QUALITY, FINANCE, FLEET_OWNER, anonymous.
- Playwright `e2e/compliance.spec.ts` (A-01…A-07 states), `golden-path.spec.ts` GP-2/3/4 added after GP-1, `a11y.spec.ts`
  extended: axe light + dark on the 8 screens.

### Step 10: Finish (as in the prompt, with real output)
Backend format/lint/typecheck/unit/e2e/build; web ui + admin-finance format/lint/typecheck/test/build/e2e/api:check;
OpenAPI re-export; roadmap `ENDPOINTS` statuses and paths, `SCREENS` test paths, `ACCEPTANCE_DONE` only with evidence;
`docs/phases/phase-2-report.md`; `CLAUDE.md` update. No commit unless you ask. Phase 3 not started.

## 4. Risks
| Risk | Mitigation |
| --- | --- |
| Dispatch eligibility drifts from the API | one function; dispatch rebuilt on it; agreement test |
| Event published for a rolled-back change | collect inside the transaction, publish after commit; test for rollback |
| Masking leaks through a missed mapper | one `documentView` path; test greps every response and log for the seeded raw numbers |
| REJECTED surprises the Fleet Portal | additive enum value documented in C-1 (Fleet Portal not built) |
| Seed uses real storage | local SeaweedFS only; refuses outside development/test |
| Expiry by time does not publish the event until the sweep | documented; Phase 3 owns the sweep |

## 5. Rollback
Revert the branch. Migration `down()` removes the new columns/tables/permission and the REJECTED value (refuses while
REJECTED rows exist: return them to DRAFT first). Screens are additive; the catch-all placeholder returns if `built` is false.
