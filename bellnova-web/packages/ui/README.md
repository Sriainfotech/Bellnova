# @bellnova/ui

The shared design system for every Bellnova web app (Command Centre now; Hospital, Fleet Owner and
Admin & Finance portals later). **Presentation only: no business logic, no API calls.**

- **Tokens and styles:** `src/styles/bellnova.css` (colour, spacing, type; light and dark; AA contrast).
  Import it once per app: `import '@bellnova/ui/styles.css'`.
- **Components:** Button, TextField, Notice, Card, StandInBadge/StandInBanner, AuthPage/AuthCard, AppShell
  (`src/components/`). Each is keyboard- and screen-reader friendly.
- **Used as a path dependency:** `"@bellnova/ui": "file:../packages/ui"`. It ships TypeScript source; the app
  lists it in `transpilePackages`.

```powershell
cd bellnova-web\packages\ui
npm install
npm run storybook          # http://localhost:6006, every story is checked with axe
npm test                   # component tests
npm run build-storybook    # static build, also run by CI
```

**Rules:** a new component needs a story and a test; a story with an accessibility violation fails; do not
import anything from an app or call the backend from here. Stand-ins use `StandInBadge`/`StandInBanner` so
they are always labelled.
