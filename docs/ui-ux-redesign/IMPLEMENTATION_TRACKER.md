# BELNOVA Admin / Finance Console: UI/UX redesign tracker

Scope: frontend only. No backend, API contract, authentication, permission, route or business-logic change.
Companion: [FRONTEND_AUDIT.md](./FRONTEND_AUDIT.md) (what was found and why).

Status key: **Done** = built and checked as noted. **Partial** = some of it built. **Not started**. **Deferred** = a
decision is needed, or it needs a backend change (listed under "Needs backend / product decision").

## Stages

| # | Stage | Status | Notes |
|---|---|---|---|
| 0 | Audit | Done | `FRONTEND_AUDIT.md`: architecture, problems, contrast measurements, dependency decision. |
| 1 | Design tokens | Done | `packages/ui/src/styles/admin/tokens.css`: primitive ramps, semantic colour, type, space, radius, shadow, layout, z-index, motion, chart tokens. Legacy `--bn-*` names kept as aliases so nothing breaks. Dark mode picks its own steps. |
| 2 | Base and components CSS | Done | `base.css` (type scale, focus ring, form controls, reduced motion) and `components.css` (buttons, notices, badges, cards, stat tiles, chips, tables, tabs, dialog, loading, pager). |
| 3 | Shared components | Done | New `Icon` (inline SVG set, no icon library). `Button` gained variants, `sm`, icon-only. `StatTile` gained `tone` and `icon`. New `LoadingState`. `AuthPage` accepts a brand panel. |
| 4 | App shell | Done | `ui/shell.tsx`, `ui/nav.ts`, `shell.css`: sticky header, app switcher, user pill, environment badge, grouped sidebar with icons, collapsible rail (remembered in `localStorage`), mobile drawer with scrim and Escape. Locked screens stay visible, marked, and explained. |
| 5 | Page layout | Done | `ScreenHeader`: breadcrumbs, screen-ID chip, title, plain-language guide. Pager component shared. Stand-in banner spacing. Field max widths. |
| 6 | Sign-in, code, recovery, session screens | Done | `auth/auth-frame.tsx` (`ConsoleAuthPage`): brand panel beside the form, same fields, labels and flow. |
| 7 | Analytics visualisation | Done | See "Analytics visualisation" below: KPI cards with sparklines (real daily series only), two-series charts with legend and hover tooltip, rings for shares, a split bar for vehicle states, inline meters in tables, a validated colour set. Pill sub-navigation. No calculation moved into the UI. |
| 7b | Light / Dark / System theme | Done | A person-chosen theme in every web app (admin console and command centre), remembered, applied before first paint. See "Theme system" below. |
| 6b | Sign-in second pass | Done | Layered brand panel with a route illustration, step indicator, roomy fields, OTP-style code field, theme switch on the page. Labels, buttons and flow unchanged. |
| 8 | Module-by-module polish | Partial | Every screen inherits the new tables, forms, badges, tabs and dialogs through the shared CSS. Per-screen layout changes (dashboard quick actions, status-first expiry view, tone and icon on individual stat tiles) are not done. See "Remaining". |
| 9 | Micro-interactions | Done | Hover and focus transitions, dialog and card entrance (movement only, never opacity, so contrast checks stay stable), drawer slide, route line drawing on sign-in. All of it stops under `prefers-reduced-motion`. |
| 10 | Storybook stories for new components | Not started | `Icon`, `Button` variants, `LoadingState`, `AuthPage` with panel. |
| 11 | Verification | See "Verification log" | |

## What changed, by file area

- `bellnova-web/packages/ui/src/styles/admin/` (new): `tokens.css`, `base.css`, `components.css`, `shell.css`.
  `admin-theme.css` now only imports them.
- `bellnova-web/packages/ui/src/components/`: `Icon.tsx` (new), `Button.tsx`, `operations.tsx`, `AuthLayout.tsx`,
  exports in `index.ts`.
- `bellnova-web/admin-finance/src/ui/`: `shell.tsx`, `nav.ts` (new), `screen-frame.tsx`.
- `bellnova-web/admin-finance/src/auth/`: `auth-frame.tsx` (new) and the auth pages that use it.
- `bellnova-web/admin-finance/src/compliance/parts.tsx` and `access/access-screen.tsx`: shared pager.
- `bellnova-web/admin-finance/src/analytics/analytics.css`.

Nothing under `bellnova-backend/src`, `src/api`, `src/auth/session*`, `src/screens/registry.ts` or the `/session/*` routes
was touched for the redesign.

## Theme system (Light / Dark / System)

- `packages/ui/src/theme.ts` (no React): storage key `bn.theme`, `themeInitScript`, `applyTheme`, `readThemeChoice`.
  Exposed without the component barrel as `@bellnova/ui/theme`, so a server layout can import it.
- `ThemeToggle` (three buttons, `aria-pressed`, each named) sits in the console header, in the Command Centre
  header and on every sign-in page.
- Both layouts put the small start-up script in `<head>`: it reads the saved choice (or the device setting for
  System) and sets `data-color-scheme="light|dark"` on `<html>` before the first paint, so there is no flash.
  `<html>` carries `suppressHydrationWarning` for that reason.
- CSS: dark values are keyed to `[data-color-scheme='dark']` (admin tokens and the shared legacy stylesheet), no
  longer to the device setting alone. System follows the device live (it listens for changes).
- If storage is blocked the script and the toggle fall back to the device setting and never throw (tested).
- Not covered: the Flutter mobile app (not started), and pages that do not load either layout.

## Analytics visualisation

Colours: one categorical set validated with the charting guidance's palette script (lightness band, chroma floor,
colour-blind separation, 3:1 against the surface), light `#386FAA #C85F3E #7A5BA6 #2B8A6A`, dark
`#5E9AD6 #E27A58 #A58AD3 #44AD86`, always used in that order. They are `--bn-viz-1..4` in `tokens.css`.

| Screen | What was added | Data it draws |
|---|---|---|
| All | KPI cards with an icon; pill sub-navigation; filter bar as a card | as before |
| N-01 Overview | Bookings sparkline on the Bookings card; one two-series chart (bookings, completed trips); rings for category and channel | `series.bookings/completed`, `byCategory`, `byChannel` |
| N-02 Operations | Sparkline for median time to accept; ring for offers by outcome (cancellations stay as ranked bars) | `series.medianSecondsToAccept`, `offers` |
| N-03 Supply | Split bar for vehicles by eligibility, with labels and counts | `eligibility` |
| N-04 Partners | Inline meters for acceptance and rating | `acceptancePercent`, `averageRating` |
| N-05 Channels | One grouped chart for patient vs hospital bookings; meter for on-time when measured | `series.patient/hospital`, `onTimePercent` |
| N-06 Finance | Sparklines on collections and platform fee; ring for method share (API supplies the percentages); meters for failure rate | `series.*Paise`, `methods`, `failures` |
| N-07 Quality | KPI cards (no daily series exists, so no sparkline) | `kpis` |

Rules kept: no number is calculated in the UI (a chart only turns given values into positions; a percentage is
written only when the API sent it); every chart keeps its text summary and "show as a table" view; colour is never
the only cue (legends and labelled values); money charts stay on their own axis (collected and revenue are not
mixed); the tooltip is for mouse and touch, and the table covers keyboard and screen-reader use.

Not built, on purpose: heatmaps (no hour-by-day data from the API), bullet charts (no signed-off targets exist,
OQ-020), delta-versus-previous-period badges (the API gives no previous-period figure), forecasts. Each would need
an API addition, which is a backend decision.

Honest limit of the demo data: the local database has only today's trips, so most trend charts show a single bar
or a short line. The charts are built for 7 to 90 days; with `seed:admin-demo` (35 days of history) they fill.

## Decisions

- **No new dependency.** Tailwind, shadcn/Radix, Lucide, Motion, React Hook Form, Zod, TanStack Table and chart
  libraries were all considered and none added: CLAUDE.md rule 8 asks for an ADR first, and plain CSS custom
  properties plus inline SVG cover what the console needs. Revisit only with an ADR.
- **Palette.** Steel blue `#647D91`, alabaster `#F2EFE6`, terracotta `#C66B50`, off-white `#F8F6F1`, grey `#92979A` are
  kept as brand colours. Measured contrast showed several fail WCAG AA as text or control edges (steel on off-white
  3.98, terracotta on off-white 3.46, grey on white 2.95), so text and action fills use darker steps from the same
  ramps (`steel-600 #4F687B`, `terracotta-700 #A3543C`, `grey-600 #7A8085`). The table is in the audit.
- **Charts.** Only the existing line, bar and breakdown charts, restyled. Sparklines, heatmaps and bullet charts were
  not added: with a handful of real days of data they would show noise, and the directive forbids fabricated data.
- **Icons** are an inline SVG set in `packages/ui`, decorative (`aria-hidden`) unless given a label.

## Needs backend / product decision (documented, not done)

- **G-20** (already in `docs/KNOWN_UNRESOLVED_GAPS.md`): the environment badge never reports the mock bank payout,
  because the backend hard-codes `bankPayouts: 'not_configured'`. The UI cannot show what the API does not say.
- **Trend and sparkline data on the dashboards** (A-01, F-01): a sparkline needs a real daily series. The analytics
  module (N-01) provides one; whether the A-01 and F-01 endpoints do was not checked in this pass, and nothing is
  invented in the UI. If they do not, a series would need an API addition (a backend decision).
- **Real SMS code delivery and the authenticator method** (OQ-004, OQ-007) are open: the sign-in screens keep the
  development-code flow and say so.
- **Zone filter** on analytics is accepted and not applied (G-12): the UI says so and does not pretend otherwise.

## Remaining

1. Per-screen composition on the dashboards (A-01, F-01): quick actions and attention list from data the API already returns.
2. Expiry (A-06) and compliance lists: status-first presentation (colour plus icon plus text) using the new badge tones.
3. Apply `StatTile` `tone` and `icon` on screens where a figure means "needs attention".
4. Replace remaining plain "Loading…" paragraphs with `LoadingState` (skeleton) where the layout is stable.
5. Storybook stories for the new components.
6. Manual screen-reader pass and a pass at 200% zoom / 320 px on every screen (the automated sweep covers axe only).

## Verification log

Only what was actually run is listed. Each line gives the command and the result.

| Check | Result |
|---|---|
| `admin-finance`: `npm run typecheck` | Passed (no errors) |
| `admin-finance`: `npm run lint` | Passed (0 warnings) |
| `admin-finance`: `npm run format:check` | Passed after `prettier --write` on the files I changed |
| `admin-finance`: `npm test` | 14 files, 131 tests passed |
| `packages/ui`: `npm test`, `typecheck`, `lint` | 3 files, 17 tests passed; typecheck and lint clean |
| Screenshots (light, dark, 390 px) of login, dashboard, payments, analytics | Reviewed by eye; no horizontal overflow at 390 px on the pages shot; one 401 console message before sign-in is the expected session probe |
| `next build` and full Playwright (incl. axe light/dark) on a fresh `*_test` database | See the result recorded below |

### Playwright result

_Recorded when the run finished; see the section below._
