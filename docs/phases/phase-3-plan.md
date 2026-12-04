# Phase 3 plan: Compliance operations & configuration

Branch `phase-3-compliance-operations`, stacked on `phase-2-partner-onboarding` (Phase 2 verified: `phase-2-report.md`, CI green).
Decisions relied on, all Accepted in `docs/decisions-log.md`: D-12 (hospitals and departments), D-13 (zones are names only),
D-14 (maker-checker behind `MAKER_CHECKER_ENABLED`), D-15 (email port with a development adapter), D-26 (advisory-locked
in-process jobs). Autonomy rules apply: choices below are logged as P3-D… in the decisions log.

## 1. What exists today

| Area | Today | Phase 3 consequence |
| --- | --- | --- |
| `expiry.service.ts` | sweep with a transaction-scoped advisory lock (silent skip), `expiringDocuments`, `reviewQueue`; timer in `onApplicationBootstrap` | shared `JobRunner` (advisory lock + `job_runs`), sweep result carries `skipped`; renewals query |
| `audit` | org-scoped list, integrity check | platform-wide search `GET /audit-logs` with filters and sequence paging; role of the actor in each row |
| `organizations` | create (ACTIVE), get, memberships | `SETUP_PENDING` status, status endpoint, departments, hospital list |
| `notifications` | SMS, PUSH, IN_APP; list/create/activate templates; outbox; untyped responses | `EMAIL` channel + `EmailProvider`, test-send, typed responses |
| incidents, complaints | platform routes built | web screens only; typed response DTOs where the generated client needs them |
| admin web | A-03, A-06, A-09, A-10, A-11 are "coming in Phase 3" placeholders | six screens |

## 2. Decisions taken for this phase (logged as P3-D…)

1. **Hospital state.** New status `SETUP_PENDING` on `organizations` (check constraint extended). `POST /organizations` gains an
   optional `status` (`ACTIVE` default, so every existing caller is unchanged); the console creates hospitals as `SETUP_PENDING`.
   Members can be added to a `SETUP_PENDING` organisation but cannot sign in until it is `ACTIVE` (access control already requires an
   active organisation). Activation is refused without an ACTIVE `HOSPITAL_ADMIN`.
2. **Hospital admins are added by mobile number** (the repository's sign-in method, OQ-016), not by email as in the prototype.
3. **Settings are a fixed list of known keys** (`OFFER_RESPONSE_TIMEOUT_SECONDS`, `DISPATCH_RANKING_WEIGHTS`), created by the
   migration with a null value and `is_placeholder = true` (no business value ships). They are stored only: nothing in dispatch reads
   them yet and the screen says so (D-13 spirit, rule 3).
4. **Change request targets:** `ZONE`, `CATEGORY`, `SETTING`. `FINANCE_SETTING` waits for Phase 4 because its approving permission
   (`platform.finance.approve`) does not exist yet.
5. **Maker-checker:** with `MAKER_CHECKER_ENABLED` the approver must differ from the proposer (403). When it is off (local),
   a person may approve their own request and the audit row says `selfApproved: true`.
6. **Reminder lead times** stay `NOTIFICATIONS_EXPIRY_REMINDER_DAYS` (an existing environment value). The A-06 buckets are 7, 15, 30.
7. **Job runs:** a `JobRunner` takes a session-level advisory lock, writes a `job_runs` row (outcome `COMPLETED`, `FAILED`, or
   `SKIPPED` when another instance holds the lock) and is reusable by other jobs (ADR-007).
8. **Audit role:** the audit search derives the actor's display name and role at read time (the actor's current roles through
   memberships, or `metadata.actorRoles` when a row carries them). `AuditService.record` and the hashing are untouched, so every
   existing audit row and test stays valid.

## 3. Ordered steps

1. Migration `1796500000000-CreatePlatformConfigAndHospitals` (reversible): `hospital_departments`, `service_zones`,
   `platform_settings` (+ two null-valued keys), `config_change_requests`, `job_runs`; the `notification_templates` channel check adds
   EMAIL (`notifications.channel` has no check); organisation status check adds SETUP_PENDING; permissions `platform.config.read|propose|approve`
   (SUPER_ADMIN; read also COMPLIANCE_QUALITY).
2. Rules, one place each: `organizations/organization-rules.ts` (status transitions), `platform-config/config-rules.ts` (request
   validation per target, maker-checker), `common/jobs/advisory-lock.ts` and `job-runner.ts`.
3. Services and controllers: hospitals and departments (`organizations`), `platform-config` module, `JobRunner` in the expiry
   service plus renewals, audit search, notification EMAIL and test-send, typed response DTOs.
4. Tests: unit (`advisory-lock.spec.ts`, `config-rules.spec.ts`, `organization-rules.spec.ts`), e2e (`hospitals.e2e-spec.ts`,
   `platform-config.e2e-spec.ts`, audit search in `identity.e2e-spec.ts`, test-send in `realtime.e2e-spec.ts`, expiry with a
   controlled clock in `fleet.e2e-spec.ts`, authorization matrix in each new spec).
5. Seed: extend `seed:admin-demo` (fictitious hospitals with departments and one admin, a pending zone change, an expiring and a
   lapsed document already present from Phase 2, complaints and an incident through the existing services where possible).
6. Contract: export OpenAPI, regenerate both web apps' types, `api:check`.
7. Web: six screens and pages, registry flags, unit tests, Playwright `operations.spec.ts`, GP-5 in `golden-path.spec.ts`, axe.
8. Docs: roadmap (ENDPOINTS, SCREENS, ACCEPTANCE_DONE), `CLAUDE.md`, decisions log, `phase-3-report.md`.

## 4. Risks

- A `SETUP_PENDING` status touches the organisation DTO enum that other apps read; it is additive and Command Centre ignores it.
- Audit search over a large table: filters are indexed by `sequence` paging; free-text `q` is limited to action, entity type and reason.
- Browser tests share one dev database: GP-5 needs two Super Admins (the demo seed already has two).
