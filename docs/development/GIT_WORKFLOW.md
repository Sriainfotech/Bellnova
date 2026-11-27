# Git and Pull Request Workflow

## Branches

`main` is always releasable and protected. All work happens on short-lived branches cut
from `main`.

| Prefix | Use | Example |
|---|---|---|
| `feature/` | New functionality | `feature/backend-organisation-membership` |
| `fix/` | Bug fixes | `fix/backend-readiness-timeout` |
| `docs/` | Documentation only | `docs/requirements-analysis` |
| `chore/` | Tooling, dependencies, CI | `chore/ci-node-22` |
| `refactor/` | Behaviour-preserving restructuring | `refactor/backend-error-filter` |
| `hotfix/` | Urgent production fixes | `hotfix/backend-otp-rate-limit` |

Format: `<prefix>/<area>-<short-kebab-description>`, where area is `backend`, `web-hospital`,
`web-command`, `web-fleet`, `web-admin`, `mobile-patient`, `mobile-partner`, `infra` or `docs`.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <summary in imperative mood>

<optional body: what and why>
```

Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`, `perf`, `build`.
Scopes: `backend`, `web`, `mobile`, `infra`, `ci`, `docs`, `repo`.

Examples:

```text
feat(backend): add organisation membership guard
fix(infra): bind PostgreSQL to localhost only
docs(requirements): record booking lifecycle open question
```

Keep commits small and focused. Never commit `.env` files, credentials or client documents.

## Pull requests

1. Push your branch and open a PR into `main` using the PR template.
2. Fill in requirement traceability, the security checklist and the commands you actually ran.
3. CI must be green. At least **one approving review** is required; changes to security,
   authentication, authorisation, audit, payments or migrations need a second reviewer.
4. Resolve all review conversations, then **squash-merge** and delete the branch.

## Recommended `main` branch protection (GitHub → Settings → Branches)

- Require a pull request before merging, with 1 approval (2 for sensitive areas, using
  CODEOWNERS once the team is set).
- Dismiss stale approvals when new commits are pushed.
- Require status checks to pass: `Backend CI / Install, format, lint, typecheck, unit tests, build`
  and `Backend CI / Migrations and end-to-end tests (PostgreSQL/PostGIS + Redis)`.
- Require branches to be up to date before merging.
- Require conversation resolution.
- Require linear history (squash merges).
- Block force pushes and deletions.
- Apply the rules to administrators too.

Also enable **secret scanning**, **push protection** and **Dependabot alerts** in the
repository's security settings.
