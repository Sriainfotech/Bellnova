# BELNOVA Admin / Finance Console: frontend audit (UI/UX redesign, Phase 0)

For the engineers and designers who will carry out the redesign. Date: 2026-12-07. Branch: `phase-6-analytics-release`.
Scope: `bellnova-web/admin-finance` and the shared `bellnova-web/packages/ui`. The Command Centre also uses
`packages/ui`; it is out of scope and must look the same afterwards.

## 1. Current architecture

| Area | What exists |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19, TypeScript 5.9. Every console page is a client component (`'use client'`). |
| Routing | `src/app/(auth)/*` (sign-in, recovery, locked, session expired, welcome) and `src/app/(console)/*` (one route per screen ID). `src/screens/registry.ts` is the list of record: ID, title, area, route, permissions. |
| Data | `openapi-fetch` client generated from `docs/api/openapi.json`; `useResource` hook; `useSession` for the session and permission checks. No business logic in the web app (ADR-001). |
| Shared UI | `packages/ui`: `Button`, `TextField`, `TextArea`, `Notice`, `Dialog` (native `<dialog>`), `Card`, `AuthPage`/`AuthCard`, `AppShell`, and the operations set `StatGrid`, `StatTile`, `StatusBadge`, `FilterChips`, `DataTable`, `DescriptionList`, `Timeline`, `LiveStatusBar`, `SchematicMap`. Storybook with the a11y addon. |
| Console-only UI | `src/ui`: `Shell` (header, app switcher, module rail), `ScreenHeader`, `ScreenGate`, `AccessDenied`, `ScreenGuide`, `EmptyRow`, `FormDialog`, `ReasonDialog`, `Tabs`, `ErrorNotice`. |
| Styling | Plain CSS with custom properties. `packages/ui/src/styles/bellnova.css` holds the base tokens (`--bn-*`) and every component class; `admin-theme.css` re-skins them under `:root[data-theme='admin']` (blue and sand, light and dark by `prefers-color-scheme`); `analytics/analytics.css` styles the charts. Font: Plus Jakarta Sans, self-hosted at build time by `next/font`. |
| Charts | Inline SVG written in `src/analytics/charts.tsx` (line/column chart with a table view, horizontal bars). No chart library (Phase 6 decision: no new dependency). |
| Tests | Vitest + Testing Library (131 console tests, 17 UI tests); Playwright (81 browser tests against the real backend) with axe in light and dark on every screen of the registry; `guides.test.ts` requires help text for every screen. |

## 2. Current design problems

1. **The colour palette is not the approved one.** The console uses "euphoria blue" `#2f4cf5` on warm sand
   `#f3eada`, with a dark navy dark mode. The approved BELNOVA palette (steel blue, alabaster, terracotta, warm
   off-white, soft grey) is not used anywhere.
2. **Tokens are flat, not semantic.** There are about 20 `--bn-*` variables (`--bn-bg`, `--bn-primary`,
   `--bn-border` ...). One `--bn-border` serves card edges, table lines and form-control edges, so it cannot be
   both subtle (cards) and 3:1 against the background (inputs, WCAG 1.4.11). There is no typography, elevation,
   motion or z-index scale.
3. **Visual hierarchy is weak.** Page titles, section headings and body text are close in size; cards have no
   elevation; tables have heavy header fills and tight cells; KPI tiles are plain boxes with a thick left border.
4. **The shell looks like a set of pages, not a workspace.** The header is a single wrapping row (brand, app
   switcher, a long environment badge, links, sign-out). The rail has no icons and no grouping; locked modules
   show an unexplained emoji padlock. Below 900 px the rail turns into a horizontal scroller.
5. **Sign-in is a bare centred card** that does not carry the brand.
6. **Buttons:** only primary, secondary (outline), danger and small; no ghost or icon button; no press feedback.
7. **Native selects, checkboxes and file inputs are unstyled** and differ by browser.
8. **Loading is text only** ("Loading…"), with no visual indicator.

## 3. Component inconsistencies

- Search boxes with a button beside them used different alignment until the `toolbar-row` fix; some screens still
  place filters in `actions-row`.
- Money cells are left aligned and use proportional digits in most tables, so amounts do not line up.
- `StatTile` supports only `warning` and `danger` tones; good news and information look the same as neutral.
- Section spacing depends on per-screen markup; spacing rules were patched in `admin-theme.css`.
- Seven inline styles (`style={{...}}`) and one hardcoded colour (`#ccc` in the invoice preview iframe border).

## 4. Colour-system problems

Contrast of the approved colours, measured (WCAG 2.2 AA needs 4.5:1 for body text, 3:1 for large text and control
edges):

| Pair | Ratio | Consequence |
| --- | --- | --- |
| Steel blue `#647D91` on off-white `#F8F6F1` | 3.98 | Not enough for text or links. Allowed for large text, icons and borders. |
| White on steel blue `#647D91` | 4.30 | Not enough for button labels. |
| Terracotta `#C66B50` on off-white | 3.46 | Not enough for text. Allowed for decoration and focus rings. |
| Soft grey `#92979A` on white | 2.95 | Not enough even for a form-control edge. Decorative only. |

So the brand colours must be used as **brand tokens** and **derived shades** must carry text and actions:
steel 600 `#4F687B` (5.40 on off-white, 5.84 under white text), terracotta 700 `#A3543C` (5.00), grey 600
`#7A8085` for control edges (4.00 on white). Status colours stay green, amber, red and blue-grey, distinct from
terracotta.

## 5. Layout and navigation problems

- No breadcrumbs; the area is shown only by the app switcher.
- No grouping inside the 11-item Admin rail (organisations, compliance, platform settings are mixed).
- No way to collapse the rail; no mobile drawer.
- The environment badge lists every mock adapter in the header and competes with navigation.
- Long pages stack tables with no visual sectioning.

## 6. Accessibility

Good foundations to keep: skip link, landmarks, `DataTable` as a named region, colour plus text in badges, axe in
light and dark in CI, keyboard-reachable dialogs (native `<dialog>`), visible focus. Gaps: no reduced-motion rule
(there is little motion today, the redesign adds some), control edges below 3:1 in the current theme, the padlock
emoji has `aria-label="locked"` but the reason is only in a `title` attribute.

## 7. Responsive problems

The rail becomes a horizontal strip under 900 px; the header wraps onto several lines; wide tables scroll inside
their region (correct) but toolbars wrap unevenly; the sign-in card is fine.

## 8. Recommended component architecture

Keep the existing architecture (it is already centralised: one token file, shared components, almost no inline
styling) and rebuild its layers:

```
packages/ui/src/styles/
  bellnova.css            base tokens + components (shared with the Command Centre, unchanged in look)
  admin-theme.css         entry for the console: imports the files below
  admin/tokens.css        primitives (brand ramps) -> semantic tokens (light, dark) -> legacy --bn-* aliases
  admin/base.css          typography scale, elements, forms, focus, reduced motion
  admin/components.css    buttons, badges, notices, tables, KPI cards, tabs, chips, dialogs, details, loading
  admin/shell.css         header, sidebar (groups, icons, collapse, mobile drawer), page header, breadcrumbs, auth
packages/ui/src/tokens.ts token names for TypeScript (no values: CSS stays the single source of truth)
packages/ui/src/components/Icon.tsx   one small in-house icon set (inline SVG, currentColor)
```

New or changed components: `Button` (primary, secondary, ghost, danger, icon), `Icon`, `StatTile` (tones
`info`/`success`, optional icon), `LoadingState`, `Breadcrumbs` (console), `Shell` (grouped, collapsible sidebar,
mobile drawer, user menu), `AuthPage` (optional brand panel), console `AuthFrame`.

## 9. Dependency decision

The directive suggests Tailwind, shadcn/ui, Radix, Lucide, Motion, React Hook Form, Zod, TanStack Table,
Storybook, Tremor, ECharts and Nivo. **None is added in this redesign.** Reasons:

- Project rule 8: no new dependency without an ADR. Each needs an owner decision, licence and supply-chain review.
- The styling is already centralised in CSS custom properties. A utility-class framework would compete with it.
  Moving to it means rewriting the markup of about 45 screens, which would put the 81 browser tests and axe checks
  at risk with no functional gain.
- Native `<dialog>`, `<details>`, CSS transitions and `prefers-reduced-motion` cover the dialogs, disclosure and
  motion needed. Forms are small and validated by the API, which is the authority (ADR-001).
- Storybook already exists in `packages/ui`.
- Charts: Phase 6 chose inline SVG on purpose (bundle size, no dependency, accessible table view). ECharts is
  about 300 KB gzipped. The redesign restyles the existing charts with tokens instead.
- Icons: a small in-house set of about 25 stroke icons instead of Lucide.

If the owner wants one of these libraries later, write the ADR first. The token layer is built so that a library
can read the same CSS variables.

## 10. Implementation dependencies and regression risks

| Risk | Mitigation |
| --- | --- |
| Browser tests find elements by role and name ("Sign out" inside the banner, "Analytics screens" navigation, H1 text `A-01Dashboard`, `environment-badge` test id). | Keep every role, accessible name, heading text and test id. Change classes and wrappers only. |
| axe colour-contrast in light **and** dark on every screen. | Contrast of every token pair was measured before use (section 4); run the axe suite on a fresh database at the end. |
| `packages/ui` is shared with the Command Centre. | All new styling lives in the admin entry (`admin-theme.css` and `admin/*`), which only the console imports. Shared component markup changes are additive (optional props). |
| Text that tests wait on ("Loading…", "Checking…") must stay. | `LoadingState` keeps the same text and role and adds an indicator. |
| CSS `@import` in a Next.js global stylesheet. | Verified by `next build`. |
| Nothing may change in behaviour, permissions or API calls. | No change to `src/api`, `src/auth/permissions.ts`, hooks or request code; review the diff for that. |
