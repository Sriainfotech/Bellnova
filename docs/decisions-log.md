# Decisions log: BELNOVA Admin / Finance Console

Every decision taken while building the console (roadmap: `docs/roadmap/belnova-admin-console-roadmap.html`).
The project lead delegated all decisions on 2026-12-03 ("Autonomy rules"): the safest option that fits the
existing architecture, the ADRs, the prototype and the workflow guide is chosen, logged here and in the phase
report, and work continues. Business values that are not signed off are placeholders flagged `PLACEHOLDER`.

Format: **phase · id · decision** — options considered — why.

## Roadmap decisions D-01 … D-27 (accepted 2026-12-03, Phase 1)

All 27 roadmap decisions were accepted with their recommended defaults (roadmap section 15). Summary:

| ID | Decision taken | Options considered | Why |
|---|---|---|---|
| D-01 | Mobile OTP stays the first factor; TOTP is the second factor. AU-03…AU-06 and AU-09 keep their IDs as account-recovery and re-enrolment screens. | Email + password (prototype); OTP + TOTP | OQ-016 is CLOSED (mobile OTP for everyone). Passwords would add a second credential store, reset tokens and an email dependency. |
| D-02 | Business Admin duties → SUPER_ADMIN; Compliance Officer and Quality/Audit Officer → COMPLIANCE_QUALITY. | Add new roles; map to approved roles | OQ-003 is CLOSED (DRD §2 roles). Roles are data: a new role later is a migration. |
| D-03 | No Analytics Viewer role; `platform.analytics.read` for SUPER_ADMIN, COMPLIANCE_QUALITY, FINANCE. | New role; existing roles | Same as D-02. |
| D-04 | TOTP (RFC 6238, node:crypto) + 8 single-use backup codes for privileged roles; `MFA_ENFORCED` flag, required true in staging/production. | SMS second factor; WebAuthn; TOTP | OQ-007 engineering proposal; no provider needed; works offline. |
| D-05 | One Next.js app `bellnova-web/admin-finance` (port 3003) with /admin, /finance, /analytics. | Three apps; one app | ADR-001 lists one Admin & Finance Portal; one sign-in and one shell. |
| D-06 | Admin theme layer `[data-theme="admin"]` in `@bellnova/ui`. | Change shared tokens; separate CSS; theme layer | Command Centre look must not change. |
| D-07 | Session routes extracted to `bellnova-web/packages/web-session`; still exactly four routes; `/session/verify` forwards a `step`. | Copy routes; shared package | ADR-002 rule 3 requires the shared package when the second portal is built. |
| D-08 | Partner lifecycle: add REJECTED (terminal) and a review-started marker; Reactivate returns to PENDING (repo rule). | Prototype states; repo states + additions | Keeps OQ-018 engineering defaults; additive for the Fleet Portal. |
| D-09 | Vehicle needs an explicit APPROVE after documents are verified. | Auto-eligible; explicit approve | OQ-018 #1 (equipment check). |
| D-10 | Government ID and police verification are sensitive (`document_types.is_sensitive`). | All docs masked; none; identity docs | DPDP minimisation. |
| D-11 | Both onboarding sources supported; source shown on A-02. | One source | Not this console's decision; supporting both is safe. |
| D-12 | Hospital organisations live in this console; `hospital_departments` table. | Hospital Portal self-service; console | The prototype puts A-03 here; Hospital Portal is not built. |
| D-13 | Service zones are names only, no dispatch effect until OQ-011. | Geometry now; names | No signed-off zone rules. |
| D-14 | Maker-checker on tariff publish, configuration approval, payout approval, ledger adjustments; behind `MAKER_CHECKER_ENABLED`. | Always on; flag | OQ-020 #8 unanswered; flag keeps local work simple. |
| D-15 | EmailProvider port with a development adapter. | Real provider; none | No provider account allowed. |
| D-16 | Tariff states PENDING_SIGNOFF, APPROVED, version_label, signoff_reference, effective_from. | Separate versions table | Additive to existing tariff_plans. |
| D-17 | Tax per tariff plan and fee per partner agreement (repo model). | Global GST/fee | Existing model and fare calculator. |
| D-18 | Gateway webhooks stay the source of truth; staff capture only AUTHORISED payments, through the mock gateway. | Staff capture all | Merchant of record undecided (OQ-015). |
| D-19 | Invoice numbering BN/<FY>/<n>; printable HTML, no PDF library. | Prototype numbering; PDF lib | Existing numbering; no new dependency. |
| D-20 | One credit note per refund; hospital invoice per period from ON_CREDIT bookings. | — | OQ-020 #6 default. |
| D-21 | settlement_cycles group per-partner batches; mock bank payout adapter. | Replace batches | Reuses existing settlements. |
| D-22 | Generic CSV gateway file with a documented mock format. | Provider format | No gateway chosen. |
| D-23 | KPIs in IST; 7/30/90-day ranges; medians for durations. | Calendar periods | OQ-024 defaults. |
| D-24 | Hosting undecided; only local and CI tiers are run. | — | OQ-005 open; hard limit: no deploys. |
| D-25 | No separate EMT login. | — | OQ-003. |
| D-26 | In-process interval jobs guarded by Postgres advisory locks. | Job queue | No new infrastructure. |
| D-27 | Demo seed uses fictitious names and numbers; real hospital brands replaced; money flagged PLACEHOLDER. | — | OQ-017 #2, #6. |

## Phase 1 implementation decisions

| Id | Decision | Options considered | Why |
|---|---|---|---|
| P1-D1 | `POST /auth/otp/verify` returns tokens as before, or `{mfaRequired, mfaChallengeId, enrolmentRequired, enrolmentReason}` without tokens. Token fields become optional in the response schema. | Separate endpoint for staff; status 202 | One sign-in endpoint for every app; existing clients see the same body when no second factor is needed. |
| P1-D2 | "Privileged" = holding a role with `roles.is_privileged = true` through an ACTIVE membership of an ACTIVE organisation (SUPER_ADMIN, COMPLIANCE_QUALITY, FINANCE, SHIFT_SUPERVISOR, HOSPITAL_ADMIN). | Platform roles only | Matches the existing `is_privileged` flag (OQ-007 proposal). |
| P1-D3 | TOTP secrets encrypted with AES-256-GCM under `MFA_ENCRYPTION_KEY`; if the key is missing, MFA endpoints answer 503 and `MFA_ENFORCED=true` refuses to start. | Plain secrets; KMS | No external service; key stays out of the repo. |
| P1-D4 | An admin two-step reset or an approved recovery deletes the secret and backup codes, marks `reset_required` with a reason (ADMIN_RESET / RECOVERY) and revokes the person's sessions. | Keep sessions | A reset usually means a lost or compromised phone. |
| P1-D5 | Role changes on a membership now need a reason (the prototype asks for one); the last active Super Admin cannot be suspended, revoked or lose the role. | Reason only for suspend/revoke | Ground rule 6; prevents lock-out. |
| P1-D6 | Staff invite = membership created by phone + STAFF_INVITED notification (SMS + in-app) generated by the event processor from the `membership.created` audit row. | Direct send in the service | Uses the existing durable, audit-driven notification path. |
| P1-D7 | Recovery requests are public, always answer 202, and are capped at 3 pending requests per number. | Captcha | No external service; enumeration-safe. |
| P1-D8 | Idle timeout is enforced in the browser from `ADMIN_IDLE_TIMEOUT_MINUTES` (served by `/meta/environment`), default 30 (`PLACEHOLDER`, OQ-023 #2). | Server-side idle tracking | Token lifetimes already bound the session server-side. |
| P1-D9 | The OpenAPI document now declares the `organizationId` path parameter on the four organisation routes and types `UpdateProfileDto.displayName` as a string. Command Centre types were regenerated and two of its test fixtures gained the new `mfa` field. | Cast in the client | The generated client must match the contract; this was an earlier-phase gap found while building A-08. |
| P1-D10 | Session expiry in the console (idle or a refused refresh) shows AU-11 and remembers the page; only an explicit sign-out goes to the plain sign-in screen. | Separate screens for idle and expired | One clear message; returning to the same page is the useful part. |
| P1-D11 | Browser tests reuse authenticator codes through `npm run test-support:rewind-mfa` (local database only) instead of waiting 30 seconds per sign-in or weakening replay protection. | Wait; disable replay check | Keeps the real rule on while keeping the suite fast. The script refuses non-local databases and non-development/test environments. |
| P1-D12 | The prototype file `belnova-admin-console (1).html` that sat inside `bellnova-web/admin-finance` is not committed (it is an attachment, not source). | Commit it | Keeps the repository to our own code; the roadmap records what was taken from it. |
| P1-D13 | The e2e setup replaces an **empty** `MFA_ENCRYPTION_KEY` with the fixed test-only key (`||=`). | Keep `??=` and set the key in the workflow | CI copies `.env.example`, where the key is present but empty, so `??=` kept the empty value and the two-step suite failed. The fix lives where the rule is, not in the workflow. |
| P1-D14 | `api:check` builds paths without a trailing slash and shows the generator's error. | Only fix the path | A doubled slash (`admin-finance//../../docs`) resolves on Windows but not on Linux, and the hidden error made the CI failure unreadable. Both web apps changed. |
| P1-D15 | Command Centre pins the transitive `ws` to `^8.23.1` with an npm `overrides` entry. | `npm audit fix --force` (downgrades `socket.io-client` to 4.2.0); allow-list the advisory | `engine.io-client` pins `ws` to a version with a high-severity advisory (GHSA-37g9-w4hg-h9qr). The override raises one transitive version and adds no new dependency; remove it when `engine.io-client` ships a fixed `ws`. |
| P1-D16 | CI builds Command Centre for the browser tests with `NEXT_PUBLIC_DEV_STANDINS=true`; the sessions test waits for its rows before counting. | Skip the two stand-in tests in CI | The tests check that development stand-ins are labelled, which only exists with the flag (as in `.env.example`). The session count raced the table's first render, which showed only after stale demo sessions were cleaned up. |
