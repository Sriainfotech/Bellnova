# Bellnova Command Centre (web)

Next.js 16 / React 19 / TypeScript console for dispatchers and supervisors. **It contains no business
logic:** eligibility, ranking, permissions, fares and state transitions all come from the backend API
(ADR-001). Plan and status: [docs/milestones/MILESTONE_7_PLAN.md](../../docs/milestones/MILESTONE_7_PLAN.md).

## Run it locally (Windows / PowerShell)

```powershell
# 1. Backend, database, and demo staff (from the repository root)
.\infrastructure\scripts\dev-up.ps1
cd bellnova-backend
npm run migration:run
npm run seed:demo-staff        # creates demo dispatcher / supervisor / quality staff
npm run start:dev              # http://localhost:3000

# 2. This app (new terminal)
cd bellnova-web\command-centre
copy .env.example .env.local   # first time only
npm install
npm run dev                    # http://localhost:3002
```

Demo sign-in: use a seeded number below. The development sign-in code is `DEV_OTP_CODE` from the backend
`.env` (`246810` in `.env.example`). This is a **development stand-in** and is labelled on screen.

| Role                                               | Number (fictional)             |
| -------------------------------------------------- | ------------------------------ |
| Dispatcher                                         | +919999900001                  |
| Shift Supervisor                                   | +919999900002                  |
| Compliance / Quality                               | +919999900003                  |
| Hospital desk agent (creates test bookings)        | +919999900004                  |
| Fleet owner of the Demo Fleet (lists its vehicles) | +919999900015                  |
| Demo Fleet drivers (DEMO0001 to DEMO0004)          | +919999900011 to +919999900014 |

## Scripts

| Command                                     | What it does                                                  |
| ------------------------------------------- | ------------------------------------------------------------- |
| `npm run dev` / `build` / `start`           | Develop, build, serve on port 3002                            |
| `npm run lint`, `typecheck`, `format:check` | Static checks                                                 |
| `npm test`                                  | Component and unit tests (Vitest, Testing Library)            |
| `npm run test:e2e`                          | Browser tests (Playwright) against a **real** seeded backend  |
| `npm run api:generate`                      | Regenerate `src/api/schema.d.ts` from `docs/api/openapi.json` |
| `npm run api:check`                         | Fail if the generated types are out of date                   |
| `npm run api:coverage`                      | Fail if the app calls an endpoint that has no response schema |

Everything CI runs, in one command: `.\infrastructure\scripts\web-verify.ps1 -E2E`. With `-E2E` it also starts
the backend **with its real sign-in limits**; the browser tests clear the local per-number sign-in counters
before every test (`npm run test-support:reset-otp` in the backend, which refuses to run outside
development/test).

## Rules for contributors

- **Never hand-write API request or response types.** Update the backend, export the contract with
  `.\infrastructure\scripts\export-openapi.ps1`, and use the generated types.
- **Never decide a business rule in the browser.** Hiding a button is a convenience; the backend answers
  403 and the screen must show it (`ApiErrorPanel`).
- **Tokens:** the access token lives in memory only; the refresh token only in the HTTP-only cookie.
  Never use `localStorage` or `sessionStorage` for credentials.
- **Stand-ins** (sign-in codes, map, error reporting) must be labelled on screen (`StandInBadge`).
- **Shared UI:** tokens and components live in `../packages/ui` (`@bellnova/ui`), never in this app. Its
  Storybook: `cd ..\packages\ui; npm run storybook`.
- **Accessibility:** every new screen gets a Playwright test that calls `expectNoA11yViolations`
  (`e2e/a11y.ts`). Zero violations is required.
- **Live data:** screens read through `useLiveData` (`src/live`): events refresh it, polling takes over when the live
  connection drops, and stale data is labelled **out of date**, never shown as current.
- **Errors:** report through `captureException` (`src/observability`), never `console.error` with user data.
- A rule that is not in the requirements goes into `docs/requirements/OPEN_QUESTIONS.md`.

## Layout

| Path                 | Purpose                                                                          |
| -------------------- | -------------------------------------------------------------------------------- |
| `src/api/`           | Generated schema, typed client, error type                                       |
| `src/auth/`          | Sign-in flow, token store, session provider, guards, permissions                 |
| `src/server/`        | Server-only helpers for the `/session/*` routes                                  |
| `src/app/`           | Next.js routes: `/login`, console screens, `/session/*`                          |
| `src/ui/`            | Shell wiring, error panel, stand-in banner (generic parts are in `@bellnova/ui`) |
| `src/live/`          | Real-time connection, freshness rules, `useLiveData`                             |
| `src/ops/`           | Live operations and booking detail screens                                       |
| `src/observability/` | Error-tracking adapter and its development stand-in                              |
| `e2e/`               | Playwright tests                                                                 |
