# Phase 3 report: Compliance operations & configuration

Branch `phase-3-compliance-operations`, stacked on `phase-2-partner-onboarding`. Prompt: `docs/prompts/phase-3.md`.
Decisions: `docs/decisions-log.md` (P3-D1 … P3-D21). No pull request has been opened (the owner wants work kept on the
phase branches).

## What was built

An admin can now watch documents expire and renewals arrive, set up hospitals, change platform configuration under review,
search the audit log, and edit the messages the platform sends.

| Area | Delivered |
| --- | --- |
| Screens | A-03 hospitals, A-03.2 hospital detail, A-06 expiry and renewals, A-09 master configuration, A-10 quality and audit (audit log, incidents, complaints), A-11 notification templates. All six are `built: true` in the registry. |
| Endpoints | E3.01 to E3.30, all Built in the roadmap, plus two added here: `GET /admin/hospitals/:organizationId` (E3.31) and `GET /compliance/expiry-sweep/runs` (E3.32); see P3-D3 and P3-D10. |
| Schema | Migration `1796500000000-CreatePlatformConfigAndHospitals`: `hospital_departments`, `service_zones`, `platform_settings`, `config_change_requests`, `job_runs`, the EMAIL channel, permissions `platform.config.read/propose/approve`. |
| Jobs | `JobRunner` (`common/jobs`): a session advisory lock so one instance runs, and a `job_runs` row per run. The expiry sweep uses it and publishes `vehicle.eligibility_changed` once per change. |
| Configuration | Zones, categories and settings change only through a change request (reason and sign-off reference). Approval applies it in one transaction. Behind `MAKER_CHECKER_ENABLED` the proposer cannot approve (403). Settings are a fixed list of known keys; a value nobody signed off is stored as no value with `isPlaceholder` and `inEffect: false`. |
| Notifications | EMAIL channel with an `EmailProvider` port (`NOTIFICATIONS_EMAIL_PROVIDER`, default `none`); template editor with versions, preview, and test-send to the caller only, answering `adapterMode` `mock | live | not_configured`. |
| Demo data | `seed:admin-demo` also seeds three fictional hospitals and one pending zone change. Re-runnable. |
| Web | New `FormDialog` and `Tabs`; `ErrorNotice` shows a specific 403 message (the maker-checker refusal). |

## Acceptance criteria

| ID | Result | Evidence |
| --- | --- | --- |
| P3-01 | Met | `e2e/operations.spec.ts` (A-06: groups, run now, run recorded); `expiry-screen.test.tsx` (bucket edges, links, skipped run); `fleet.e2e-spec.ts` (E3.01, E3.02, E3.04). |
| P3-02 | Met | `advisory-lock.spec.ts`; `fleet.e2e-spec.ts` (a second connection holds the lock, the sweep reports `skipped`, `job_runs` rows). |
| P3-03 | Met | `fleet.e2e-spec.ts` with a controlled clock (expired document makes the subject EXPIRED and the vehicle ineligible, one event, no second event on a second sweep); `realtime.e2e-spec.ts` (reminders at the configured lead times). |
| P3-04 | Met | `hospitals.e2e-spec.ts` (create, departments, admin by phone, activation refused without an admin, suspend with reason); `e2e/operations.spec.ts` in the browser. |
| P3-05 | Met | `platform-config.e2e-spec.ts` and `config-rules.spec.ts`; browser: `operations.spec.ts` and GP-5. |
| P3-06 | Met | `identity.e2e-spec.ts` (search filters, paging, literal `%`); `operations.spec.ts` (search, older entries, integrity check); GP-5. |
| P3-07 | Met | `incidents.e2e-spec.ts`; `operations.spec.ts` (no write control on incidents); `audit-complaints.test.tsx` (claim, resolve with note, close; no call to a write endpoint for incidents). See "Things you need to know" for complaints in the browser. |
| P3-08 | Met | `realtime.e2e-spec.ts` (versions, unknown variables refused, preview, test-send, email); `operations.spec.ts` (draft, test, "mock" label, activate, logged as a test). |
| P3-09 | Met | Authorization blocks in `hospitals`, `platform-config`, `incidents`, `realtime`, `identity` and `fleet` e2e specs; Dispatcher, Compliance and anonymous cases in `operations.spec.ts`. |
| P3-10 | Met | The audit query below: every privileged Phase 3 action has a reason. `hospitals.e2e-spec.ts` and `realtime.e2e-spec.ts` check that a missing or blank reason is refused (400) and that the reason reaches the audit row. Closed after a first review found three actions without one (P3-D20, P3-D21). |
| P3-11 | Met | GP-5 (two tests) in `e2e/golden-path.spec.ts`; axe light and dark over the six screens, their tabs, a dialog and the template editor in `e2e/a11y.spec.ts`. |

### P3-10: audit query

Run on the browser-test database after a full Playwright run on a fresh database (`bellnova_p3_final4_test`):

```
 action                          | rows | with_reason | without
 compliance.expired              |    2 |           2 |       0
 config.change_approved          |    1 |           1 |       0
 config.change_proposed          |    4 |           4 |       0
 config.change_rejected          |    1 |           1 |       0
 hospital.department_added       |    6 |           6 |       0
 membership.created (hospital)   |    1 |           1 |       0
 notification_template.activated |    1 |           1 |       0
 notification_template.created   |    1 |           1 |       0
 notification_template.test_sent |    1 |           1 |       0
 organization.created            |   10 |          10 |       0
 organization.status_changed     |    5 |           5 |       0
```

A first review of the same query found three gaps, now closed:

- **Adding a hospital admin** from A-03.2 sent no reason. The API takes an optional `reason` on add-member (the Phase 1
  "Invite user" dialog does not send one), and the A-03.2 form requires one (P3-D20).
- **`organization.created`, `notification_template.created` and `notification_template.activated`** wrote no reason. They now
  require one in the API, and A-03 ("Add a hospital") and A-11 ("Why this version is saved", plus a reason dialog on "Make this
  version active") ask for it (P3-D21). The prototype asks for no reason there, so this is stricter than the prototype on purpose.
  Sixteen e2e call sites and the four CLI seeds were updated.

## Verification (real output, this machine, 2026-12-04)

```
bellnova-backend
  npm run lint                 eslint "{src,test}/**/*.ts" --max-warnings=0    (no findings)
  npm run typecheck            tsc -p tsconfig.json --noEmit                   (no findings)
  prettier --check src test    All matched files use Prettier code style!
  npm test                     Test Suites: 24 passed, 24 total
                               Tests:       297 passed, 297 total
  npm run test:e2e             Test Suites: 15 passed, 15 total
   (E2E_DATABASE_NAME=         Tests:       362 passed, 362 total
    bellnova_p3_e2e3_test, fresh)
  npm run build                tsc -p tsconfig.build.json                      (no findings)

bellnova-web/admin-finance
  npm run format:check         All matched files use Prettier code style!
  npm run lint                 eslint . --max-warnings=0                       (no findings)
  npm run typecheck            tsc --noEmit                                    (no findings)
  npm run api:check            API types match docs/api/openapi.json
  npm test                     Test Files  8 passed (8)   Tests  60 passed (60)
  npm run build                next build: all routes built, including the six Phase 3 screens
  npm run test:e2e             48 passed (3.6m)   (fresh database, real backend, MFA enforced and
                                                   maker-checker on; axe included)

bellnova-web/packages/ui
  format:check / lint / typecheck   clean
  npm test                     Test Files  3 passed (3)   Tests  17 passed (17)

bellnova-web/command-centre
  npm run api:check            API types match docs/api/openapi.json
  format:check / lint / typecheck   clean
  npm test                     Test Files  20 passed (20)   Tests  133 passed (133)
```

Not run: `npm run build` in `command-centre` (its only change is regenerated API types, checked by `api:check`,
`typecheck` and the tests; a build would overwrite the `.next` folder of a dev server that may be running).

## Earlier-phase problems found and fixed

1. **Three console actions and add-member left no reason in the audit log** (P3-D20, P3-D21, above). The API now requires one for
   creating an organisation and for saving or activating a notification template.
2. **`ErrorNotice` hid the reason for a 403.** It always said "Your role does not include this action", which is wrong for the
   maker-checker refusal. It now shows the backend's message when it states a specific rule (P3-D18).
3. **Incident and complaint lists were untyped in OpenAPI**, so the audit screen could not use them. Typed
   (`IncidentListItemResponse`, `ComplaintListItemResponse`); contract-checked in `incidents.e2e-spec.ts`.
4. **The renewals list (E3.04) had no end-to-end test** for a renewal filed while the current document is valid. Added to
   `fleet.e2e-spec.ts`.
5. **Axe findings in Phase 3 screens, found by the new tests and fixed:** a section heading with the same text as its table
   caption (`landmark-unique`), and buttons whose accessible name did not contain their visible text
   (`label-content-name-mismatch`).

## Things you need to know

- **Run the browser suite on a fresh `*_test` database.** A second full run on a used database failed GP-1 and GP-3 here; I did
  not find out why. Fresh databases passed twice (47, then 48). One earlier run on a fresh database took 28 minutes and failed one
  auth test on a 30-second click timeout; the same spec passed on its own in 22 seconds, so I treated it as the machine stalling.
- Playwright also needs the backend started with `MAKER_CHECKER_ENABLED=true` (GP-5). `CLAUDE.md` says so.
- **Email shows "provider not configured" locally.** The backend `.env` has no `NOTIFICATIONS_EMAIL_PROVIDER`; the e2e tests set it.
  SMS test-send is a development mock and the screen labels it as one.
- **Complaints and incidents are not seeded** (they need bookings and dispatch). The complaint actions are covered by the
  incidents e2e and a component test, not by a browser test.
- Test-send shows what the server renders for the caller; there is no separate client-side preview (nothing but the API renders
  templates).
- Placeholders (rule 3): no business value was invented. Every setting without a signed-off value stores no value and is
  flagged `isPlaceholder`; nothing in dispatch reads them yet (P3-D4).
- Phase 1's "Invite user" dialog (A-02) still sends no reason (P3-D20).
- `bellnova-web/admin-finance/AGENTS.md` and the prototype `belnova-admin-console (1).html` are untracked and not part of this
  change.
- PR #1 on GitHub still targets `main`. Nothing was merged or pushed to `main`.

## How to run it

1. Start Docker Desktop, then the local services (`docs/development/SETUP.md`).
2. Backend with `MFA_ENFORCED=true MAKER_CHECKER_ENABLED=true`: `npm run migration:run`, `npm run seed:admin-demo`,
   `npm run start:dev`.
3. Web: `npm run dev` in `bellnova-web/admin-finance`. Sign in as a Super Admin demo person with the development one-time code,
   then the authenticator code.
4. Open Hospital organisations, Expiry and renewals, Master configuration (propose a change, then approve it as a second
   Super Admin), Quality and audit, and Notification templates.
