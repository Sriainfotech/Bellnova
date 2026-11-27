# Security Architecture

> **Status:** sections 1–2 are **implemented**. Sections 3–6 are the **approved design
> principles** from the master instructions, confirmed by FTS §11, §14 and DRD §2, §9.1, §10.
> Concrete roles, privileged-access rules and retention wait on
> [OQ-003, OQ-006, OQ-007, OQ-016](../requirements/OPEN_QUESTIONS.md).
> Nothing in sections 3–6 is implemented yet.

## 1. Implemented controls

| Control | Where |
|---|---|
| Security headers (CSP, HSTS, nosniff, frame protection; `X-Powered-By` removed) | `helmet` in `configure-app.ts` |
| CORS limited to an explicit allow-list | `CORS_ORIGINS` |
| Input validation: unknown properties rejected, never silently accepted | Global `ValidationPipe` |
| No internal details in error responses (500s masked, stack traces only in server logs) | `AllExceptionsFilter` |
| Query strings never logged or echoed (may contain OTPs or tokens) | Request logging middleware, exception filter |
| Correlation IDs sanitised (prevents log injection) | `CorrelationIdMiddleware` |
| Fail-fast configuration; unsafe production config refused | `env.validation.ts` |
| No secrets in Git (`.env` ignored, only examples committed) | `.gitignore` |
| Database TLS with certificate verification in staging/production | `typeorm-options.ts` + config validation |
| Swagger disabled by default outside development/test | `config.helpers.ts` |
| Local services bound to `127.0.0.1` only; Redis requires a password | `docker-compose.yml` |
| Dependency audit in CI (`npm audit --omit=dev --audit-level=high`) | `backend-ci.yml` |

## 2. Secrets handling

- Real secrets are provided as environment variables by the deployment platform's secret
  manager, never in files committed to Git.
- Example files contain only obvious development placeholders (`..._change_me`). Startup
  validation rejects these in staging and production.
- Logs and errors name configuration variables but never print their values.

## 3. Authentication (design)

- **OTP login** through an `OtpProvider` interface, so the SMS provider can be swapped
  ([OQ-004](../requirements/OPEN_QUESTIONS.md)).
- A **development-only OTP adapter** may return a fixed code locally. It must not be
  registered unless `NODE_ENV` is `development` or `test`, and a startup check must refuse
  to boot if it is enabled anywhere else.
- OTPs are stored hashed, expire quickly, have attempt limits (counters in Redis, outcome
  recorded in PostgreSQL) and are never logged.
- Short-lived access tokens plus rotating refresh tokens. Refresh tokens are stored hashed
  server-side so they can be revoked. Token secrets come from the secret manager.

## 4. Organisation isolation and RBAC (design)

- Every organisation-scoped request resolves an **organisation context on the server**:
  the requested organisation ID is accepted only if the authenticated user has an **active
  membership** in it. A client-supplied organisation ID is never trusted on its own.
- Permissions are checked against the roles held **in that organisation**. Guards deny by
  default: an endpoint without an explicit permission declaration is rejected.
- Every repository query for organisation-owned data is filtered by the resolved
  organisation ID. This is enforced in a shared base query layer, and e2e tests check that
  Organisation A cannot read or change Organisation B's data. PostgreSQL row-level security
  will be evaluated as an extra layer of defence.
- **Super administrators** have explicitly granted, audited elevated access. Elevated actions
  should require a recorded reason (policy to be confirmed: [OQ-007](../requirements/OPEN_QUESTIONS.md)).

## 5. Audit (design)

- Sensitive actions produce an audit record with: actor, action, entity type, entity ID,
  organisation context, timestamp, reason (where applicable) and correlation ID.
- Audit records **never** contain passwords, OTPs, tokens or unnecessary patient data.
- Tamper resistance: the application's database role may only `INSERT` and `SELECT` on the
  audit table (no `UPDATE`/`DELETE`), a trigger blocks changes, and records may be
  hash-chained so gaps or edits can be detected.
- Retention and who may read audit logs: [OQ-006](../requirements/OPEN_QUESTIONS.md).

## 6. Privacy

- Privacy by design: collect the minimum patient data, restrict clinical and personal fields
  to roles that need them, and keep them out of logs.
- Designed with Indian data-protection law (the Digital Personal Data Protection Act, 2023)
  in mind. **Compliance claims require legal review**; this document is not legal advice.
- Data residency depends on the hosting decision ([OQ-005](../requirements/OPEN_QUESTIONS.md)).
