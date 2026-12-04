# Phase 2 report: Partner onboarding & compliance core

Branch `phase-2-partner-onboarding`, stacked on `phase-1-foundations`. Plan: `docs/phases/phase-2-plan.md`.
Decisions: `docs/decisions-log.md` (P2-D1 … P2-D15). Contract: `docs/api/COMPLIANCE_ELIGIBILITY_CONTRACT.md`.

## What was built

A Compliance & Quality officer can now take a partner from "submitted" to "approved", and see why a vehicle is or is
not allowed to be offered bookings.

| Area | Delivered |
| --- | --- |
| Screens | A-01 dashboard, A-02 partner list, A-02.2 partner detail and decision, A-04 vehicle list, A-04.2 vehicle detail, A-05 crew list, A-05.2 crew detail (masked credentials), A-07 policy (versioned). All eight are `built: true` in the registry. |
| Endpoints | E2.01 to E2.24 (all Built in the roadmap). New: summary, partner/vehicle/crew lists and details, review start, eligibility (E2.13, E2.14), reveal (E2.10), policy versions (E2.22, E2.23), event `vehicle.eligibility_changed` (E2.24). |
| Schema | Migration `1796400000000-ExtendComplianceForConsole`: review marker and source on partner profiles, the REJECTED status, sensitive flag on document types, seven new document types, `compliance_policy_versions`, `document_reveals`, permission `platform.documents.reveal`. Reversible with data present. |
| Rules | One rule set (`compliance-rules.ts`) produces the dispatch sentences and the console reason codes. REJECT is terminal; RETURN goes to corrections; REINSTATE returns to pending. |
| Privacy | Sensitive numbers are masked for everyone; an audited, time-limited reveal unmasks them; their files answer 423 without one; a reviewer who belongs to the organisation gets 403. |
| Demo data | `npm run seed:admin-demo` also seeds five fictional partners (ABC Ambulance Services is the golden-path subject), their vehicles, crew, evidence files, scripted history and policy version 1. Re-runnable. |

## Acceptance criteria

| ID | Result | Evidence |
| --- | --- | --- |
| P2-01 | Met | `compliance-console.e2e-spec.ts` (list, filter, paging, wildcard search, detail with history); `e2e/compliance.spec.ts` GP-2. |
| P2-02 | Met | `compliance-rules.spec.ts` (34 tests); `compliance-console.e2e-spec.ts` (start review, corrections, terminal reject, approval refused until documents are verified); GP-2 in the browser. |
| P2-03 | Met | `fleet.e2e-spec.ts` and `compliance-console.e2e-spec.ts` (verify and reject with reason on vehicles and crew; a verified document is final). |
| P2-04 | Met | `compliance-console.e2e-spec.ts` GP-3: E2.13 and E2.14 return the same body; a partner sees only its own vehicle; no availability wording. |
| P2-05 | Met | `compliance-console.e2e-spec.ts`: one event and one `compliance.eligibility_changed` audit row per change. |
| P2-06 | Met | `compliance-console.e2e-spec.ts` GP-4: masked for reviewer and partner alike, reason and permission required, audited, expires, 423 until revealed. Browser: GP-4. |
| P2-07 | Met | `compliance-console.e2e-spec.ts`: 403 at every entry point for a reviewer who is a member. |
| P2-08 | Met | `compliance-console.e2e-spec.ts` policy block (reason required, 409 when nothing changed, `dirty` flag, version N+1 audited); browser: A-07. |
| P2-09 | Met | `compliance-console.e2e-spec.ts` summary tests: each count equals the total of the list it links to, and a count is absent (not zero) without its permission. Browser: A-01 renders in the golden path and passes axe. |
| P2-10 | Met | New "authorization matrix" block in `compliance-console.e2e-spec.ts`: every console read and write against reviewer, Super Admin, finance, fleet owner, another tenant's owner and anonymous. |
| P2-11 | Met | GP-2, GP-3, GP-4 in `e2e/compliance.spec.ts`; axe clean in light and dark in `e2e/a11y.spec.ts` for A-01, A-02, A-02.2, A-04, A-04.2, A-05, A-05.2, A-07 and the reveal dialog. |
| P2-12 | Met | C-1 in `docs/api/COMPLIANCE_ELIGIBILITY_CONTRACT.md`; OpenAPI regenerated; `npm run api:check` passes in both web apps. |

## Verification (real output, this machine, 2026-12-04)

```
bellnova-backend
  npm run lint                 eslint "{src,test}/**/*.ts" --max-warnings=0    (no findings)
  npm run typecheck            tsc -p tsconfig.json --noEmit                   (no findings)
  npm test                     Test Suites: 21 passed, 21 total
                               Tests:       263 passed, 263 total
  npm run test:e2e             Test Suites: 13 passed, 13 total
   (E2E_DATABASE_NAME=         Tests:       293 passed, 293 total
    bellnova_p2_test)
  npm run build                tsc -p tsconfig.build.json                      (no findings)

bellnova-web/admin-finance
  npm run format:check         All matched files use Prettier code style!
  npm run lint                 eslint . --max-warnings=0                       (no findings)
  npm run typecheck            tsc --noEmit                                    (no findings)
  npm run api:check            API types match docs/api/openapi.json
  npm test                     Test Files  5 passed (5)   Tests  42 passed (42)
  npm run build                next build: all routes built, including the eight Phase 2 screens
  npm run test:e2e             30 passed (4.1m)   (real backend, MFA enforced; axe included)

bellnova-web/command-centre
  npm run api:check            API types match docs/api/openapi.json
  npm run format:check / lint / typecheck    clean
  npm test                     Test Files  20 passed (20)   Tests  133 passed (133)
```

Not run: `npm run build` in `command-centre`. Its only change is the regenerated API types (checked by `api:check`,
`typecheck` and the tests), and building would overwrite the `.next` folder of a dev server that may be running.

## Earlier-phase problems found and fixed

1. **Audit hash chain could break on a one-field catalogue change.** `PATCH /compliance/document-types/:code` with a single
   field copied the other (undefined) fields onto the entity, so the audit metadata held `undefined`, which was hashed as
   null but stored as absent. Fixed at both ends (P2-D14): catalogue updates apply only the fields sent, and audit metadata
   is normalised before hashing. Regression tests: `audit-hash.spec.ts` and the console e2e. The fleet e2e that checks the
   chain caught it.
2. **OpenAPI lacked the `organizationId` path parameter on the fleet document routes**, so generated web clients could not
   call them. Declared once on the controller; types regenerated in both web apps.
3. **Review queue and catalogue responses were untyped** in OpenAPI. Now typed (`ReviewQueueResponse`, `CatalogueResponse`).
4. **Infrastructure e2e "revert every migration" would have failed with Phase 2 data.** `down()` now converts REJECTED
   partners to DRAFT and removes the new documents and files first (P2-D13).
5. **E2E setup left a session open for every demo person on every run**, which eventually crowded the sessions table that
   Phase 1 tests count and made two Phase 1 browser tests fail. The global setup now ends the sessions it creates (and
   earlier ones for the same demo people). Two header selectors for "Sign out" are scoped to the page header, because the
   same button also appears in the sessions panel.
6. `docs/development/SETUP.md` had a garbled `cd` line; fixed.
7. **GitHub CI was red on Phase 1 and Phase 2** (found after the first push; fixed on `phase-1-foundations` and merged here, P1-D13 to P1-D16):
   - Backend e2e: CI copies `.env.example`, where `MFA_ENCRYPTION_KEY` is empty, and the test setup used `??=`, so the two-step suite
     got no key. Now `||=`.
   - Both web apps: `api:check` built `admin-finance//../../docs/...` (a doubled slash), which resolves on Windows but not on Linux.
     Fixed, and the generator's error is no longer hidden.
   - Command Centre: `npm audit` found a high advisory in `ws` (through `socket.io-client`). Pinned with an npm `overrides` entry; no
     new dependency.
   - Command Centre browser tests need `NEXT_PUBLIC_DEV_STANDINS=true` (as in `.env.example`); the workflow now sets it.
   - Admin sessions test counted rows before they loaded; it now waits.
   Result: Backend CI, Admin Finance CI and Command Centre CI are green on both branches.

## Things you need to know

- **`bellnova_test` is poisoned.** During this phase the audit-chain bug above wrote a row into `bellnova_test` that was
  hashed one way and stored another. The chain check will keep failing there, even with the fix. Run the backend e2e against
  a fresh database whose name ends in `_test`, for example `E2E_DATABASE_NAME=bellnova_p2_test`, or drop and recreate
  `bellnova_test`. Nothing in the real development database was affected.
- Placeholders still open (rule 3): `DOCUMENT_REVEAL_MINUTES` = 10 (P2-D2). Which partner and crew documents are mandatory
  is not signed off, so the seven new types are optional (P2-D1); the policy screen switches any of them to required.
- The `vehicle.eligibility_changed` event for a document that simply passes its expiry date is published when the expiry
  sweep runs. That sweep is Phase 3 (A-06). The eligibility read is always correct (P2-D5).
- The Docker engine had to be started by hand during this work (it had stopped); the local services were then healthy.
- The golden-path tests are in `e2e/compliance.spec.ts` rather than `golden-path.spec.ts`, so the Phase 1 file stays as it
  was. The roadmap evidence text for P2-11 names the right files.
- `bellnova-web/admin-finance/AGENTS.md` and the prototype `belnova-admin-console (1).html` are untracked and are not part
  of this change (P1-D12).

## How to run it

1. Start Docker Desktop, then the local services (`docs/development/SETUP.md`).
2. Backend with `MFA_ENFORCED=true`: `npm run migration:run`, `npm run seed:admin-demo`, `npm run start:dev`.
3. Web: `npm run dev` in `bellnova-web/admin-finance`. Sign in as the Compliance demo person
   (+919999910003) with the development one-time code, then the authenticator code.
4. Open Partner organisations, choose ABC Ambulance Services, start the review, verify the documents and approve; then the
   vehicle; then a crew member's government ID, which stays hidden until you reveal it with a reason.
