# Contributing to Bellnova

Bellnova is a real client project that handles medical transport and personal data.
Correctness, security and traceability to the client's requirements matter more than speed.

## Ground rules

1. **Requirements first.** Every business rule must trace to the client FTS/DRD or to an
   approved decision in [docs/requirements/OPEN_QUESTIONS.md](docs/requirements/OPEN_QUESTIONS.md).
   If a requirement is unclear, add an open question; do not invent the rule.
2. **No secrets in Git.** Only `*.env.example` files are committed. Never paste real
   credentials, OTPs, tokens or patient data into code, tests, logs, issues or PRs.
3. **Server-side authorisation.** Never trust an organisation ID, role or user ID sent by a
   client without verifying it on the server.
4. **Migrations only.** Database schema changes are made with TypeORM migrations.
   `synchronize` is never enabled.
5. **No placeholder features.** Do not present stubs or mocks as finished functionality.
   Mark incomplete work clearly.
6. **Tests with every change.** New behaviour needs tests. Never report a test as passing
   unless it was run.

## Workflow summary

Full details: [docs/development/GIT_WORKFLOW.md](docs/development/GIT_WORKFLOW.md).

1. Create a branch from `main`: `feature/<area>-<short-description>` (see naming rules).
2. Commit using [Conventional Commits](https://www.conventionalcommits.org/):
   `feat(backend): add organisation membership guard`.
3. Run the local checks before pushing:

   ```powershell
   .\infrastructure\scripts\backend-verify.ps1        # format, lint, typecheck, unit tests, build
   .\infrastructure\scripts\backend-verify.ps1 -E2E   # ...plus e2e tests against Docker
   ```

4. Open a pull request using the template. At least one approving review and green CI are
   required before merging. Squash-merge into `main`.

## Code standards (backend)

- TypeScript `strict` mode; no `any`; no `console.*` (use the Nest `Logger`).
- Validate every request body, query and parameter with `class-validator` DTOs.
- Throw Nest `HttpException`s for expected errors; the global filter produces the standard
  error response. Never return stack traces or driver errors to clients.
- Keep domain logic inside its module under `src/modules/<module>/`; other modules use its
  exported service, never its repositories directly.
- Log identifiers (IDs, correlation IDs), never personal or clinical data.

Formatting and linting are enforced in CI (`npm run format:check`, `npm run lint`).
