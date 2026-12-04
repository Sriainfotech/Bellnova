# Phase 1 report: Foundations, auth & access

Branch `phase-1-foundations` (from `main`). All 14 acceptance criteria (P1-01 to P1-14) have evidence below.
Decisions are in `docs/decisions-log.md` (D-01 to D-27, P1-D1 to P1-D12); ADR-003 to ADR-016 are recorded in
`docs/architecture/TECHNOLOGY_DECISIONS.md`.

## Scope delivered

**Backend** (`bellnova-backend`)

- Two-step verification for privileged roles: TOTP (RFC 6238, `node:crypto`), AES-256-GCM encrypted secrets, 8 hashed
  single-use backup codes, replay refusal, 5-attempt lock. Gated by `MFA_ENFORCED` (false locally; staging and
  production must set it true).
- `POST /auth/otp/verify` returns tokens or an MFA challenge; new `POST /auth/mfa/{verify,enrol,confirm,backup-codes}`,
  `POST /auth/recovery-requests`.
- IAM: `GET /iam/staff`, `POST /iam/staff/:userId/mfa-reset`, `GET /iam/roles`, `PUT /iam/roles/:roleCode/permissions`,
  `POST/GET /iam/access-requests`, `POST /iam/access-requests/:id/decision`; `GET /meta/environment`.
- Role changes need a reason; the last Super Admin cannot be removed; staff invite notification (STAFF_INVITED).
- Migration `1796300000000-CreateMfaAndAccessRequests` (registered). Demo seed `npm run seed:admin-demo`.
- Test-support script `scripts/rewind-mfa-steps.mjs` (local development/test database only).

**Web**

- `packages/web-session`: shared session routes, token store, login state machine (used by both apps).
- `packages/ui`: admin theme (`[data-theme='admin']`, light and dark).
- `admin-finance` (new, port 3003): AU-01 to AU-12, A-08 Users & access, S-01 Profile & security (with active
  sessions), S-03 Screen map, shell (app switcher, rail with locks, environment badge, idle sign-out). All other
  screens exist in the registry with fixed IDs and show "Coming in Phase N". `qrcode` added (ADR-016).
- Command Centre now uses `web-session` and has the two-step step.

**Earlier-phase problems found and fixed (recorded as P1-D9, P1-D10)**

- OpenAPI lacked the `organizationId` path parameter on four organisation routes and typed
  `UpdateProfileDto.displayName` wrongly; fixed in the backend decorators, spec re-exported, both clients regenerated.
- Console session expiry went to the bare sign-in screen instead of AU-11; fixed in `ConsoleGuard`.

## Acceptance evidence

| Id | Evidence |
| --- | --- |
| P1-01 | `npm run build`, `typecheck`, `lint`, `format:check`, `api:check` pass in `admin-finance`; app serves on 3003 for the browser tests |
| P1-02 | `test/mfa.e2e-spec.ts`; `e2e/auth.spec.ts` (first-time enrolment, sign-in with a backup code) |
| P1-03 | `mfa.e2e-spec.ts` (secret stored as `v1.` ciphertext, backup codes hashed, 8 codes once); `e2e/auth.spec.ts` AU-08 |
| P1-04 | `totp.spec.ts`, `backup-codes.spec.ts`, `mfa.e2e-spec.ts` (replay, used backup code, lock after 5); `e2e/auth.spec.ts` wrong code |
| P1-05 | `iam.e2e-spec.ts`; `e2e/golden-path.spec.ts` (AU-03 → AU-04 → approve on A-08 → AU-05 → AU-06) |
| P1-06 | `e2e/session.spec.ts` (page clock moved 45 min: AU-11, then sign-in returns to `/admin/access`) |
| P1-07 | `iam.e2e-spec.ts`; `e2e/access.spec.ts` (role change, matrix with reason); `golden-path.spec.ts` (add person, revoke) |
| P1-08 | `iam.e2e-spec.ts` generated authorization block (401 without token, 403 without permission) |
| P1-09 | Audit rows with reasons exist for `membership.updated` (9), `role.permissions_replaced` (10), `access_request.approved/rejected` (6), `auth.mfa.reset` (3); `GET /audit-logs/integrity` returned `{"valid":true,"checked":895}` |
| P1-10 | `src/screens/registry.test.ts` (every roadmap screen ID exactly once); `e2e/access.spec.ts` (Screen map, environment badge shows mock adapters) |
| P1-11 | `e2e/auth.spec.ts` and `golden-path.spec.ts` (Access denied → Request access → appears on A-08 → decided with reason) |
| P1-12 | Command Centre: 133 vitest tests (132 before, one OQ-007 placeholder test replaced by two real two-step tests) and 54 Playwright tests pass with the shared package |
| P1-13 | `e2e/golden-path.spec.ts` GP-1; `e2e/a11y.spec.ts`: 0 axe violations, light and dark, on every Phase 1 screen |
| P1-14 | `CLAUDE.md`; `.github/workflows/web-admin-finance-ci.yml` (and the Command Centre workflow now builds `web-session`) |

## Test results (final run)

| Suite | Result |
| --- | --- |
| Backend unit (`npm test`) | 252 passed |
| Backend e2e (`npm run test:e2e`, includes OpenAPI contract) | 249 passed, 12 suites |
| Backend lint / prettier / typecheck / build | clean |
| `packages/web-session` | 28 passed, lint and typecheck clean |
| `packages/ui` | 17 passed, lint clean |
| `command-centre` | typecheck, lint, format, `api:check`, 133 vitest passed; Playwright 54 passed |
| `admin-finance` | typecheck, lint, format, `api:check`, build, 21 vitest passed; Playwright 23 passed (real backend, `MFA_ENFORCED=true`) |

## Placeholders (flagged, need a business answer)

- `ADMIN_IDLE_TIMEOUT_MINUTES=30` (`PLACEHOLDER`, OQ-023 #2).
- No fare, tax, commission, fee or payout value was created in this phase.

## Open items and notes

- `MFA_ENFORCED` must be `true` (with a real `MFA_ENCRYPTION_KEY` from a secret store) before staging or production; the
  backend refuses to start in those tiers otherwise. Nothing was deployed.
- A recovery approval is a human check: the screen tells the approver to confirm identity first (for example by a call).
- `infrastructure/scripts/web-verify.ps1` still runs only the Command Centre; `export-openapi.ps1` now also regenerates
  the admin-finance types.
- The prototype file `belnova-admin-console (1).html` in `bellnova-web/admin-finance/` is an attachment and was not
  committed (P1-D12).
- Browser tests clear the local sign-in limits and rewind the TOTP step through scripts that refuse non-local setups;
  the real rules stay on in the backend.
