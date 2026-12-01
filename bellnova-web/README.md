# bellnova-web

Four React / Next.js (TypeScript) web applications. **In progress**: the Command Centre
(Milestone 7) is being built in slices (M7a skeleton done, see
[docs/milestones/MILESTONE_7_PLAN.md](../docs/milestones/MILESTONE_7_PLAN.md)). The other three portals have not
started.

| App                | Folder                               | Primary users (to be confirmed from FTS/DRD)              |
| ------------------ | ------------------------------------ | --------------------------------------------------------- |
| Hospital Portal    | [hospital-portal/](hospital-portal/) | Hospital staff                                            |
| Command Centre     | [command-centre/](command-centre/)   | Bellnova operations and dispatchers (**M7, in progress**) |
| Fleet Owner Portal | [fleet-portal/](fleet-portal/)       | Ambulance fleet owners / partners                         |
| Admin & Finance    | [admin-finance/](admin-finance/)     | Administrators and finance team                           |

## Shared package

[packages/ui](packages/ui/) is the shared design system (`@bellnova/ui`): tokens, accessible components and
Storybook. Owner: the web team. Consumers: all four portals.

## Planned approach

- Each portal is an independent Next.js app with its own `package.json`, built and deployed
  separately.
- Shared UI components and the API client go into one shared package under `bellnova-web/`,
  created when the first portal starts. The API client is **generated** from the backend
  OpenAPI document.
- Responsive layouts and a shared design system across all four portals.
- **No business logic in the browser.** Permissions, eligibility, pricing and state
  transitions are decided by the backend; the UI only reflects them. Hiding a button is never
  a security control.
- Authentication tokens are held in secure, HTTP-only cookies or memory, never in
  `localStorage`.
