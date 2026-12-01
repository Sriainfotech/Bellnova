# Milestone 7 — Command Centre web app (Next.js)

| Item    | Value                                                                                       |
| ------- | ------------------------------------------------------------------------------------------- |
| Branch  | `feature/web-m7-command-centre` (stacked on Milestone 6)                                    |
| Started | 2026-12-01                                                                                  |
| App     | `bellnova-web/command-centre/` (Next.js 16, React 19, TypeScript, port 3002)                |
| Goal    | The dispatch and operations console for dispatchers and supervisors (DRD §6, FTS §3.8, §10) |
| Users   | Dispatcher, Shift Supervisor, Compliance / Quality (read-only incidents), Super Admin       |

## 1. Rules (ADR-001, from the project lead)

- **No business logic in the web app.** Eligibility, ranking, permissions, fares and state transitions
  come only from the backend API. The UI may hide actions a role cannot perform, but it must still
  handle the backend's 403 answers.
- **Typed API client generated from the backend OpenAPI contract** (`docs/api/openapi.json` →
  `src/api/schema.d.ts`). No hand-written request or response types. `npm run api:check` fails if the
  generated file is out of date, and CI runs it.
- **No SMS, map or payment provider is chosen.** The map goes behind an adapter with a development
  stand-in, and every stand-in is labelled on screen.
- **Login must allow a second factor later (OQ-007).**
- **Any rule not in the requirements goes into `OPEN_QUESTIONS.md`.**

## 2. Slices

Each slice is one commit and stops for review.

| Slice | Scope                                                                                                         | Status           |
| ----- | ------------------------------------------------------------------------------------------------------------- | ---------------- |
| M7a   | Skeleton: sign-in, route and role guard, shell, design tokens, typed API client, CI                           | **Done**: see §5 |
| M7b   | Live operations: KPIs, queue, booking detail and timeline, live updates with polling fallback                 | Not started      |
| M7c   | Dispatch console: backend candidates and exclusion reasons, offer, reassign, supervisor override with reason  | Not started      |
| M7d   | Escalation board and incident workflow: acknowledge, investigate, resolve, supervisor-only close, live alerts | Not started      |
| M7e   | Supervisor audit view, accessibility (axe: 0 violations), large-screen layout                                 | Not started      |

## 3. M7a design

### 3.1 Sign-in and session

- Mobile-number OTP, as for every user (DRD §2). The browser never talks to the OTP endpoints itself:
  Next.js **session routes** (`/session/otp-request`, `/session/verify`, `/session/refresh`,
  `/session/logout`) forward to the backend.
- **Refresh token:** stored only in an **HTTP-only, SameSite=Strict cookie** (`bn_rt`, path
  `/session`), so page scripts can never read it. **Access token:** kept in browser memory only (never
  `localStorage`) and renewed shortly before it expires.
- Refresh tokens are **single-use** (API conventions), so renewals are serialised: one renewal at a time
  per tab, and `navigator.locks` across tabs. After a reload the access token is recovered from the
  cookie.
- On a 401 the client renews once and retries the request; if renewal fails the user is returned to the
  sign-in page with "Your session ended". A **403 is never retried**: it is shown as "Not permitted".
- Session routes accept only JSON and a same-host `Origin`, on top of SameSite=Strict.

### 3.2 Second factor (OQ-007)

The sign-in is a small state machine (`src/auth/login-flow.ts`) with a `second_factor` step that is
shown when the backend answers `second_factor_required`. The backend has no such answer yet, so
the step is only reachable in tests. Choosing the method (TOTP, WebAuthn, SMS) is OQ-007.

### 3.3 Who sees what

`GET /api/v1/users/me` now also returns `platformPermissions` (new in this milestone, backend change
`account.controller.ts`). The console shows a screen only when the backend says the person holds its
permission, so no role names or permission rules are copied into the web app.

| Screen                    | Shown with                |
| ------------------------- | ------------------------- |
| Live operations, Dispatch | `platform.dispatch.read`  |
| Escalations               | `platform.incidents.read` |
| Audit                     | `platform.audit.read`     |

A person with none of these sees "No access to the Command Centre". This is a display choice only; the
backend enforces every call.

### 3.4 Stand-ins

`NEXT_PUBLIC_DEV_STANDINS=true` shows a banner on every screen ("Development stand-in: sign-in codes and
the map do not reach real people or services"). The map adapter is added with the first map screen (M7b/M7c).

### 3.5 Shell and design tokens

CSS variables for colour, spacing and type in `src/app/globals.css` (light and dark, AA-contrast pairs),
skip link, landmarks, visible focus, and a wider layout from 1800 px for control-room screens.

## 4. Backend additions made for this milestone

| Change                                        | Why                                                                                                                                                   |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /users/me` returns `platformPermissions` | So the UI hides screens from backend data, not from copied role names                                                                                 |
| `npm run seed:demo-staff`                     | Creates three clearly fictional demo staff (dispatcher, supervisor, quality) for local use and browser tests; refuses to run outside development/test |
| `docs/api/openapi.json` exported              | The contract the web client is generated from                                                                                                         |

### Known gap in the OpenAPI contract (affects M7b–M7d)

Of 135 operations only 15 declare a **response** schema. Request bodies are typed, but most responses (for
example the dispatch queue, bookings, incidents) come out as untyped in the generated client. The fix
belongs in the backend: add response DTOs and `@ApiOkResponse({ type })` to the endpoints each slice needs,
re-export the spec and regenerate. This is done **at the start of each slice, for the endpoints that slice
uses**, so the web app never hand-writes response types.

## 5. Status and verification (M7a)

**Slice M7a: complete (2026-12-01).** Checks run with `infrastructurescriptsweb-verify.ps1 -E2E` and
`backend-verify.ps1 -E2E`:

| Check                                                                 | Result                                                                              |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Format, lint, type check, production build (web)                      | Passed                                                                              |
| API types match `docs/api/openapi.json` (`api:check`)                 | Passed                                                                              |
| Web component and unit tests (Vitest)                                 | **38 passed** (8 files)                                                             |
| Browser tests (Playwright, Chromium, real backend, seeded demo staff) | **10 passed**                                                                       |
| Backend unit tests                                                    | **220 passed** (unchanged)                                                          |
| Backend end-to-end tests                                              | **178 passed** (`platformPermissions` assertion added to the existing profile test) |

What the browser tests prove against the real backend: a dispatcher and a supervisor sign in and see
different navigation; opening the audit screen by URL without the permission shows "Not permitted"; a
person with no console role sees "No access"; a wrong code is refused with the backend's message; a
signed-out visit goes to sign-in; the session survives a reload while the refresh cookie is HTTP-only
and SameSite=Strict and no token appears in script-readable storage; sign-out ends the session; stand-ins
are labelled; the session routes reject non-JSON and foreign-origin requests.

**Found and fixed while testing:**

- The backend answers an OTP request with **202**, which the first version of the form treated as an error.
  The component tests had assumed 200, so they now use the real 202.
- A wrong sign-in code was reported as "Signed out, your session has ended". On the sign-in form a 401 now
  shows the backend's own message ("Could not sign in").
- The backend's per-number one-time-code limits (60 s cooldown, 5 requests per hour) block repeated test
  sign-ins. The browser tests run the backend with relaxed limits, within the backend's allowed range
  (cooldown 0, 50 per hour, 10 attempts); the real limits are untouched.

**Not verified yet:** the new GitHub Actions workflow (`web-command-centre-ci.yml`) has not run, because
nothing is pushed. It is written to the same pattern as the backend workflow.

**Limits of M7a:** the console screens (live operations, dispatch, escalations, audit) are placeholders
for the later slices. A repeated test run signs the dispatcher in about 7 times, so the hourly request limit
of 50 allows roughly 7 full runs per hour on one local database; CI starts clean.

**New open question:** OQ-023 (console access, session lifetime, shared workstations, concurrent sessions,
map provider).
