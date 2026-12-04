# Phase 1 plan: Foundations, auth & access

Branch `phase-1-foundations` (from `main`). Decisions: D-01, D-02, D-04, D-05, D-06, D-07, D-27 (accepted, see
`docs/decisions-log.md`) and P1-D1 … P1-D8.

## Order of work

1. **Backend: data.** Migration `1796300000000-CreateMfaAndAccessRequests`: `user_mfa`, `mfa_backup_codes`,
   `mfa_challenges`, `access_requests`; permission `platform.roles.manage` (SUPER_ADMIN); notification event
   `STAFF_INVITED` (SMS + in-app templates). Registered in `src/database/migrations/index.ts`.
2. **Backend: config.** `env.validation.ts`: `MFA_ENFORCED`, `MFA_ENCRYPTION_KEY`, `MAKER_CHECKER_ENABLED`,
   `ADMIN_IDLE_TIMEOUT_MINUTES`; staging/production safeguards; `.env.example`; e2e env key.
3. **Backend: auth/mfa.** `totp.ts` (RFC 6238), `backup-codes.ts`, `mfa-crypto.ts`, `mfa.entities.ts`,
   `mfa.service.ts`, `mfa.controller.ts`; `auth.service.ts` returns a challenge for privileged users when
   enforced; `/users/me` gains `mfa`.
4. **Backend: iam.** `iam.module.ts`, `iam.controller.ts` (staff list, roles matrix, access and recovery requests,
   two-step reset), `staff.service.ts`, `access-requests.service.ts`, `roles.service.ts` additions;
   `memberships.service.ts`: reason for role changes, last-Super-Admin guard.
5. **Backend: meta.** `platform-meta/` → `GET /api/v1/meta/environment`.
6. **Backend: notifications.** `STAFF_INVITED` in `templates.ts` + event processor case for `membership.created`.
7. **Backend: seed.** `src/cli/seed-admin-demo.ts` + `npm run seed:admin-demo`.
8. **Backend tests.** `auth/mfa/totp.spec.ts`, `backup-codes.spec.ts`, `test/mfa.e2e-spec.ts`,
   `test/iam.e2e-spec.ts` (incl. authz 401/403 block); identity e2e adjusted for the reason rule.
9. **Contract.** Export OpenAPI, regenerate web types.
10. **Web: shared.** `packages/web-session` (moved from the Command Centre, behaviour unchanged, then `step`
    forwarding); `packages/ui/src/styles/admin-theme.css`.
11. **Web: Command Centre.** Switch to `@bellnova/web-session`; AU-02 step in its login form.
12. **Web: admin-finance.** New Next.js app (port 3003): `(auth)` screens AU-01…AU-12, `(console)` shell, A-08,
    S-01, S-03, screen registry with every catalogue ID, placeholders for later phases, idle timeout.
13. **Web tests.** Vitest (registry, shell, permissions, login flow), Playwright (auth, access, account, session,
    golden path GP-1, axe light/dark).
14. **Docs and CI.** `CLAUDE.md`, ADR-003 … ADR-016 in `TECHNOLOGY_DECISIONS.md`, API paging convention,
    `.github/workflows/web-admin-finance-ci.yml`, roadmap statuses, phase report, PR.

## Risks

- The MFA step changes the sign-in response: kept additive and off by default (`MFA_ENFORCED=false`).
- Moving the session code could break the Command Centre: moved first without changes, its suites run before
  and after.
- Long Playwright suites on Windows: each spec resets the OTP counters (existing test-support script).
