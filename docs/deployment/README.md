# Deployment

> **Status: NOT STARTED.** No deployment pipeline exists yet. Hosting provider, region and
> data residency are open ([OQ-005](../requirements/OPEN_QUESTIONS.md)). Production
> credentials aren't available and must never be added to this repository.

## Environments (planned)

| Environment | Purpose | `NODE_ENV` |
|---|---|---|
| Local | Developer machines (Docker Compose) | `development` |
| CI | GitHub Actions, ephemeral containers | `test` |
| Staging | Pre-production validation with non-real data | `staging` |
| Production | Live service | `production` |

## Backend release requirements

The backend enforces these at startup in `staging` and `production`:

- `DATABASE_SSL=true` (certificate verified), `LOG_FORMAT=json`
- real secrets for `DATABASE_PASSWORD` (16+ characters) and `REDIS_PASSWORD`
- Swagger disabled unless `SWAGGER_ENABLED=true` is set explicitly

Release steps (to be automated once hosting is decided):

1. `npm ci && npm run build`
2. `npm run migration:run:dist` against the target database (a separate step, before
   traffic shifts), then `node dist/database/check-migrations.js` as a gate
3. Start `node dist/main.js`. Route traffic only after `/api/health/ready` returns 200.
   Restart the instance if `/api/health/live` fails.

Secrets come from the platform's secret manager as environment variables.
