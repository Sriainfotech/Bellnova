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
| M7b   | Live operations: KPIs, queue, booking detail and timeline, live updates with polling fallback                 | **Done**: see §7 |
| M7c   | Dispatch console: backend candidates and exclusion reasons, offer, reassign, supervisor override with reason  | **Done**: see §9 |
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
- Refresh tokens are **single-use** (API conventions), so renewals are coordinated across tabs with Web
  Locks, a BroadcastChannel and a single-flight session route (§6, ADR-002). After a reload the access
  token is recovered from the cookie. The permissions are re-read after every renewal.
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

CSS variables for colour, spacing and type (light and dark, AA-contrast pairs), skip link, landmarks,
visible focus, and a wider layout from 1800 px for control-room screens. These now live in the shared
package `bellnova-web/packages/ui` (§6), not in the app.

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

**Slice M7a: complete (2026-12-01).** Checks run with `infrastructure\scripts\web-verify.ps1 -E2E` and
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
  sign-ins. In M7a the browser tests ran the backend with relaxed limits. **Replaced in the M7a fixes
  (§6):** the backend keeps its real limits and the tests clear the local counters instead.

**Not verified yet:** the new GitHub Actions workflow (`web-command-centre-ci.yml`) has not run, because
nothing is pushed. It is written to the same pattern as the backend workflow.

**Limits of M7a:** the console screens (live operations, dispatch, escalations, audit) are placeholders
for the later slices. A repeated test run signs the dispatcher in about 7 times, so the hourly request limit
of 50 allows roughly 7 full runs per hour on one local database; CI starts clean.

**New open question:** OQ-023 (console access, session lifetime, shared workstations, concurrent sessions,
map provider).

## 6. M7a review fixes (2026-12-01)

The project lead approved M7a with four fixes and some extras. All are done in one commit.

| #   | Fix                             | What was done                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Renewal across tabs             | Web Locks plus a BroadcastChannel in `token-store.ts`, and a single-flight on the refresh route. A backend grace window was **rejected** (it weakens reuse detection for every client); reasons in [ADR-002](../architecture/TECHNOLOGY_DECISIONS.md#adr-002-how-the-web-apps-hold-the-session-in-production-accepted-interim). Sign-out or a rejected renewal in one tab now ends the session in every tab. |
| 2   | Accessibility                   | axe (WCAG 2.2 A/AA and best-practice) runs in Playwright through `e2e/a11y.ts` (`expectNoA11yViolations`) on sign-in (4 states), "No access", "Not permitted" and the shell with its three placeholder screens, in light and dark themes, plus a keyboard-only test. **Later slices must call it for every new screen.**                                                                                     |
| 3   | Shared design system            | Tokens and components moved to `bellnova-web/packages/ui` (`@bellnova/ui`): Button, TextField, Notice, Card, StandInBadge and Banner, AuthPage/AuthCard, AppShell. Storybook 10 with the axe addon (a violation fails a story) and 5 component tests. The app consumes it as `file:../packages/ui`.                                                                                                          |
| 4   | `/users/me` after every renewal | The session provider re-reads the profile after every renewal in this or another tab, so a changed role shows up during the session.                                                                                                                                                                                                                                                                         |

Extras:

- **Sign-in limits.** The backend no longer needs relaxed limits for tests. `npm run test-support:reset-otp`
  (backend) clears the per-number counters in the local Redis; the Playwright fixture runs it before
  **every** test. It refuses to run outside development/test or against a non-local Redis. In
  staging/production the backend now **refuses to start** with a resend cooldown under 30 s, more than 10
  requests per hour, or more than 5 verify attempts per code (8 new unit tests).
- **ADR-002** (accepted as an interim design for development and staging; a temporary exception to ADR-001 point 4, removed under option A once the domain and hosting are confirmed).
- **Error-tracking adapter** (`src/observability`): interface plus a labelled development stand-in
  (console and in-memory). Reports use an **allowlist** (error type, route name, request id, status code and
  stack frames; never messages, query strings, page state or free text). Uncaught errors, error boundaries
  and backend 5xx answers are reported. No provider is chosen.
- **Cookie hardening:** `__Secure-` name prefix in production.
- **OQ-023** extended: wall-display session, error-tracking provider, ADR-002 approval.
- A refused screen now keeps its `<h1>` (axe found that "Not permitted" had none: a real accessibility bug).

### Verification (M7a fixes)

Run with `infrastructure\scripts\web-verify.ps1 -E2E` (real backend limits, no relaxed settings):

| Check                                                       | Result                                                                                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Shared UI: format, lint, types, tests, Storybook build      | Passed; **5 tests**                                                                                                           |
| Web: format, lint, types, API drift check, production build | Passed                                                                                                                        |
| Web component and unit tests (Vitest)                       | **51 passed** (12 files), including two simulated tabs against a backend that enforces single-use tokens                      |
| Playwright (Chromium, real backend)                         | **23 passed**: sign-in and session tests, axe and keyboard tests (light and dark), three two-tab tests, the error-report test |
| Backend unit tests                                          | **228 passed** (was 220; +8 for the production sign-in limits)                                                                |
| Backend end-to-end tests                                    | **178 passed**                                                                                                                |

**Honest limits:** the two-tab browser tests pass, but browser timing is not a deterministic proof; the
deterministic proof is the unit test with two simulated tabs. Storybook's dev tooling has two moderate
advisories in transitive packages (not shipped; `npm audit --omit=dev` is clean). The CI workflow still
has not run (nothing is pushed). Keyboard testing covers the shell and sign-in; new screens add their own.

## 7. M7b: Live operations (2026-12-01)

**Status: complete.** Dashboard KPIs, a segmented booking queue, booking detail with timeline, and live
updates over the M5 real-time channel with a polling fallback.

### 7.1 Backend first (response schemas and contract checks)

| Change                                                                                                                                            | Why                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Response schemas for `GET /dispatch/queue`, `/dispatch/overview`, `/dispatch/bookings/{id}`, `/dispatch/bookings/{id}/timeline` (and `/users/me`) | The web client is generated from the contract; these were untyped                                                                                                                                       |
| Real-time event payloads (`BookingStatusEvent`, `VehiclePositionEvent`, `IncidentAlertEvent`) documented as schemas                               | The web app generates its event types too, never hand-writes them                                                                                                                                       |
| `GET /dispatch/overview` (new)                                                                                                                    | KPIs, segment counts and vehicle counts, decided by the backend                                                                                                                                         |
| `segments` added to each queue item (additive)                                                                                                    | The backend decides which segment a booking is in (`queue-segments.ts`); see OQ-024                                                                                                                     |
| `GET /dispatch/bookings/{id}/timeline` (new)                                                                                                      | Timeline, offers and assignment **without patient contact data and not audited**, safe to refresh live. The existing detail endpoint audits every call, so refreshing it live would flood the audit log |
| Queue age and lateness use the database clock                                                                                                     | Same rule as the escalation board; app and database clocks can differ slightly                                                                                                                          |
| `test/openapi-contract.e2e-spec.ts` (17 tests)                                                                                                    | Validates **real** responses against the OpenAPI schemas (Ajv), checks segments and KPIs, proves the timeline is never audited and the full detail is audited once per call                             |
| `npm run seed:demo-staff` also creates a demo hospital and desk agent                                                                             | So browser tests can create hospital bookings                                                                                                                                                           |

**Contract check in the web app:** `npm run api:coverage` fails if any endpoint the web app calls has no
documented 2xx response schema (or is missing from the contract). It runs in `web-verify.ps1` and CI.

### 7.2 What was built

- **Live operations** (`/`): 12 key numbers, filter chips (All, Emergency, Scheduled, Hospital, Unfulfilled,
  Delayed) with counts from the backend, and the queue (reference, status, segments, service, pickup,
  waiting time). **Scheduled** shows "not available in this release" because the backend has none.
- **Booking detail** (`/bookings/{id}`): trip, assignment, timeline, offers (rank, distance, outcome,
  supervisor override). **Patient contact is hidden** until "Show patient contact" is pressed (one audit
  entry per press).
- **Live updates:** one Socket.IO connection for the console (WebSocket only). A booking change re-reads the
  data (debounced). The client subscribes only after the backend's `ready` signal.
- **Connection loss:** a warning ("Live connection lost") and polling every 5 s. If polling also fails for
  three intervals, an **alert** says the data is out of date, the table and numbers get a dashed red outline
  and grayscale, and the timestamp reads "Last updated ...", **never** "Updated just now". Failed reads never
  overwrite good data or refresh the timestamp. On reconnect the screen re-reads at once.
- **Shared UI** (`@bellnova/ui`, each with a Storybook story and tests): StatGrid/StatTile, FilterChips,
  StatusBadge, DataTable, LiveStatusBar, Timeline, DescriptionList.
- No business logic in the web app: segments, KPIs and statuses all come from the backend. Colour choices
  (`statusTone`) are presentation only.

### 7.3 Verification

| Check                                                                               | Result                                                                                                                                                   |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend unit tests                                                                  | **234 passed** (19 suites; was 228)                                                                                                                      |
| Backend end-to-end tests                                                            | **195 passed** (9 suites; was 178), including 17 contract tests                                                                                          |
| Shared UI: lint, types, Storybook build                                             | Passed; **11 tests**                                                                                                                                     |
| Web: format, lint, types, API drift, **response-schema coverage**, production build | Passed                                                                                                                                                   |
| Web component and unit tests (Vitest)                                               | **93 passed** (18 files)                                                                                                                                 |
| Playwright (Chromium, real backend, real sign-in limits)                            | **37 passed** (14 are new for M7b)                                                                                                                       |
| axe, 0 violations                                                                   | Live operations, booking detail (before and after showing patient contact), "Not permitted", the polling state and the out-of-date state, light and dark |

**Measured on this machine** (production build, local backend): live operations **usable in 251 ms** (page
load to queue and numbers on screen), booking detail **232 ms**, a new booking on screen **1,055 ms** after
it is created. Targets: under 1,500 ms and under 2,000 ms. The live update time is dominated by the backend's
1-second event processing interval.

### 7.4 Problems found and fixed

- **A real backend/client race (found by the browser test).** The browser subscribed the instant the socket
  connected, but the backend finishes authenticating a moment later and drops an early subscription, so a
  direct browser connection never went live. Tests that route the socket through a proxy hid it. The client
  now waits for the backend's `ready` event (unit test added).
- **axe: out-of-date styling failed contrast.** Dimming with opacity lowered text contrast below WCAG; stale
  data is now marked with a dashed outline and grayscale instead.
- **Audit flooding avoided by design:** the existing detail endpoint writes an audit entry on every call; live
  refreshes use the new non-audited timeline endpoint.
- **A test mock made a screen re-read in a loop.** A screen re-reads when its loader changes; the real session
  keeps one stable API object, and the test mock now does too.

### 7.5 Not in this slice

Map (the dispatch map and its stand-in adapter come with the dispatch console, M7c), vehicle positions on a
map, incident alerts on this screen (M7d), and the dispatch actions (M7c).

**New open question:** OQ-024.

## 8. M7b follow-ups (2026-12-01)

Approved with five follow-ups, done as their own commit before M7c.

| #   | Follow-up                         | What was done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Live connection and token renewal | The socket asks for a **freshly renewed** token on every connection attempt (unit test). Found and fixed a gap: when the **server** ends a connection (for example it refused a token) Socket.IO does **not** reconnect on its own, so the screen would have polled forever and never gone live again. It now reconnects with exponential backoff and jitter. New browser test `session-lifetime.spec.ts` runs past one access-token lifetime (backend started with `AUTH_ACCESS_TOKEN_TTL_SECONDS=60`, the minimum; `web-verify.ps1` and CI do this): the connection stays live, the token is renewed in the background, and a drop and reconnect after expiry succeeds with the renewed token. |
| 2   | Reconnect stampede                | After a reconnect the catch-up read waits a random 0 to 2 s. While polling because the connection is down, reads that succeed use the normal interval spread by +/-20%; reads that fail back off exponentially (x2 each time) with "equal jitter", capped at 30 s (`src/live/backoff.ts`, unit tests).                                                                                                                                                                                                                                                                                                                                                                                           |
| 3   | Free text in the timeline         | **Confirmed: it did.** The timeline carried status reasons, history reasons and metadata, offer override and decline reasons, the hospital reference and the landmark, and the **queue** carried the hospital reference, status reason and landmark. All are removed from both unaudited views (`safeSummary`, safe timeline and offer schemas); they remain in the audited detail endpoint, and the screen shows them only after "Show patient contact and notes". Tests: the documented response schemas of the queue and timeline contain no free-text property, and sentinel strings stored on a booking never appear in either view but do appear in the audited detail.                    |
| 4   | Volume                            | `npm run seed:volume` (development/test only; `-- --remove` cancels it) creates about 500 active bookings and 100 vehicles on shift. **It exposed a hidden cap:** the queue silently stopped at 500 bookings. The queue now has server-side paging (`limit` 1 to 500, `offset`) and a server-side `segment` filter, and the dashboard counts cover every active booking. The screen shows "Showing N of M" and "Show N more". See the measurements below.                                                                                                                                                                                                                                        |
| 5   | Server timestamps                 | Freshness is judged with a **monotonic** clock (time since the screen received the data), never the browser's date. The server's time (`generatedAt`, from the database clock) is what is shown as "server time". A test jumps the browser clock forward 3 hours and back 6 hours: the state and age do not change.                                                                                                                                                                                                                                                                                                                                                                              |

**Measured with 500 active bookings and 100 vehicles** (production build, local backend, this machine):

| Measure                               | Result                                                                                                                                      | Target         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| API: queue page / overview / vehicles | 30 to 60 ms / 33 to 69 ms / about 10 ms (full 500-row queue was 296 KB)                                                                     |                |
| Live operations usable                | 364 ms                                                                                                                                      | under 1,500 ms |
| Booking detail usable                 | 290 ms                                                                                                                                      | under 1,500 ms |
| New booking reflected on screen       | 214 ms (the earlier run without volume measured 1,055 ms; the 1-second event processing tick makes this vary between about 0.2 s and 1.3 s) | under 2,000 ms |

No virtualization was needed: paging 100 rows at a time keeps the page light. Loading a full 500-row page
was not measured as a separate case.

**Tests added:** backend e2e +6 (now 201), web unit +11 (now 110), Playwright +5 (volume 4, token lifetime 1).

## 9. M7c: Dispatch console (2026-12-01)

**Status: complete** (awaiting review). Candidates, ranking and exclusion reasons all come from the backend.
Offer, reassign and supervisor override, with idempotent actions, conflict handling, a labelled stand-in map
and GPS freshness.

### 9.1 Backend first

| Change                                                                           | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /dispatch/bookings/{id}/candidate-report` (new)                             | Every ambulance on shift, **ranked or excluded**, with rank, ranking breakdown (distance, eligible ahead, metres behind the best), GPS age and stale flag, and **every exclusion reason**: busy, wrong category, no or old location, outside the radius, open offer, already declined or withdrawn, and the compliance check's own reasons. It also returns the ranking rule in words and `availableActions` (what the booking's current state allows). The ranking itself is the same code that dispatches automatically (`rankCandidates`); the new service only explains the ambulances it left out |
| Idempotency for offer (`retry-search`), `override`, `reassign`, `cancel`, `fail` | `Idempotency-Key` header, scoped to the person: a repeat returns the first result (`Idempotent-Replay: true`) and acts once; the same key with a different request is a 409; a failed action releases its key. New table `idempotent_actions`. Optional on the API (older clients keep working); the console always sends one                                                                                                                                                                                                                                                                          |
| Response schemas                                                                 | Candidate report, offer, override, reassign, cancel, fail and the live vehicle list, plus a documented 409 (`ErrorResponse`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Nullable values are flat                                                         | OpenAPI 3.0 cannot say "object or null" so validators disagree; the contract test caught it. Locations are `latitude`/`longitude`, and the ranking breakdown is flat fields                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Index migration for the dashboard                                                | The "median time to assign" query read every booking ever made; with a few thousand bookings `/dispatch/overview` took about 500 ms. It now touches only the last 24 hours (two narrow indexes)                                                                                                                                                                                                                                                                                                                                                                                                        |
| Demo fleet in `seed:demo-staff`                                                  | Demo Fleet with DEMO0001 to DEMO0004 (documented, approved), their drivers and a fleet owner, for browser tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### 9.2 What was built

- **Dispatch list** (`/dispatch`): active bookings, oldest first, each with "Open console".
- **Dispatch console** (`/dispatch/{id}`): the actions, the ranking rule, a **map** and the **candidate table**.
  Each row shows rank, ambulance and partner, distance, ranking breakdown, GPS age (with an "Out of date" badge)
  and the result (Eligible, or Excluded with every reason as its own list item). The order and every value are
  the backend's; the web app has no eligibility or ranking logic. Ambulance positions move live
  (`vehicle.position`) without re-ranking; the GPS age is computed from server timestamps.
- **Actions:** _Offer to the best available ambulance_, _Reassign…_ (reason required) and, for supervisors,
  _Override…_ on each eligible ambulance (reason required). A dispatcher sees **no** override control. Controls
  also follow the booking's state (`availableActions`). The server still enforces everything, and a 403 is shown as
  "Not permitted".
- **Safe retries:** every action has its own Idempotency-Key. If the answer is lost the action is **not**
  repeated by itself; "Try again" repeats the **same request with the same key**, and the reason field is locked
  meanwhile. The API client also never repeats a state change that has no key after renewing a session.
- **Two dispatchers:** the second gets a 409; the screen says "Another dispatcher changed this booking first",
  shows the backend's explanation, refreshes the view, and applies nothing. A conflict does not use up the key.
- **Map:** behind `MapAdapter` (`src/map`) with a development stand-in: a schematic drawing to scale on a plain
  grid, labelled "Simulated map" with its limits; shapes as well as colours tell the kinds apart; a table carries
  the same information. No provider is chosen.
- **Shared UI** (`@bellnova/ui`, each with stories and tests): Dialog (native `<dialog>`), TextArea,
  SchematicMap, Notice `success`.

### 9.3 Verification

| Check                                                                                             | Result                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend unit tests                                                                                | **234 passed** (19 suites)                                                                                                                                                                                                                                                                                                                                                                                                                |
| Backend end-to-end tests                                                                          | **214 passed** (10 suites): +13 console tests (ranking, every exclusion reason, idempotency, supervisor-only override with an audited reason, two-dispatcher conflicts, reassign) and +23 in total since M7b                                                                                                                                                                                                                              |
| Shared UI: format, lint, types, Storybook build                                                   | Passed; **17 tests**                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Web: format, lint, types, API drift, **response-schema coverage (9 endpoints)**, production build | Passed                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Web component and unit tests (Vitest)                                                             | **132 passed** (20 files), including **20 for the console**                                                                                                                                                                                                                                                                                                                                                                               |
| Playwright (Chromium, real backend, real limits)                                                  | **54 tests, all passing** (see the note on one run below); **12 new**: ranking and reasons, dispatcher sees no override, offer, lost answer then retry with the same key (applied once), two-dispatcher conflict, dispatcher refused 403 (API and screen), supervisor override with reason and audit entry, list, not found, keyboard (focus, Escape returns focus), axe light and dark on list, console and dialog, axe after a conflict |

**Honest note on the verification run:** during the full run another project's dev server (Aira HRMS, not
Bellnova) started on port 3000 over IPv6 and answered instead of the Bellnova backend, so 8 later tests failed
for that reason. Nothing was stopped. The same 8 tests were rerun against `127.0.0.1` and **passed** (the token
lifetime test, the 3 multi-tab tests and the 4 volume tests).

### 9.4 Measured timings (production build, local backend, 500 active bookings and 100 vehicles)

| Measure                         | Result                                                                                                                                                                                               | Target         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| Live operations usable          | 685 to 820 ms (3 runs)                                                                                                                                                                               | under 1,500 ms |
| Booking detail usable           | 270 to 350 ms                                                                                                                                                                                        | under 1,500 ms |
| New booking reflected on screen | 464 to 692 ms                                                                                                                                                                                        | under 2,000 ms |
| `/dispatch/overview`            | about 50 ms on a small database; 200 to 400 ms on this development database after the index fix (8,600 bookings, 580,000 status changes from repeated load tests); before the index fix about 500 ms |                |

The earlier figure of 364 ms for live operations was taken on a smaller database; the database now holds many
thousands of test bookings. One run before the index fix exceeded 1.5 s (1.09 to 1.19 s in the others) because
of this slowdown: that is the regression the index migration fixes.

### 9.5 Problems found and fixed

- **Dashboard slowdown** (above): found by re-measuring, fixed with a rewritten query and indexes.
- **The OpenAPI contract was ambiguous** for nullable objects (found by the contract validator): flattened.
- **Accessibility (axe):** a link's accessible name did not contain its visible text ("Open dispatch console
  for ..." versus "Open console"): fixed.
- **Test isolation:** repeated sign-in of the same person hits the real one-time-code cooldown; tests clear the
  local counters before signing the same person in twice.
- **The demo fleet's expired-insurance ambulance could not go on shift** (the backend correctly refuses), so the
  browser tests use a far-away ambulance for "outside the radius"; the compliance case is covered by the backend
  tests.

### 9.6 Not in this slice

Cancel and "mark failed" in the console (the backend supports them), a real map and road distances (OQ-015),
presence or soft locks between dispatchers, and the escalation board (M7d).

**New open question:** OQ-025.
