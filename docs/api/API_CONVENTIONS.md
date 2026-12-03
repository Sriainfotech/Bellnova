# API Conventions

## Base URL and versioning

- All endpoints live under `/api`.
- Business endpoints are versioned in the URI: `/api/v1/<resource>`. A breaking change gets
  a new version (`/api/v2/...`); the old version stays available for a documented
  deprecation period, which matters because installed mobile apps update slowly.
- Operational endpoints are version-neutral: `/api/health/live`, `/api/health/ready`.

## Contract

- The OpenAPI document is generated from the code and served (in development/test) at
  `/api/docs/openapi.json`, with Swagger UI at `/api/docs`.
- Web and mobile API clients and types should be **generated** from this document, not
  written by hand. The committed copy is `docs/api/openapi.json`; refresh it from a running backend
  with `infrastructurescriptsexport-openapi.ps1`. The Command Centre generates its types from it
  (`npm run api:generate`, checked in CI by `npm run api:check`).
- Only some operations declare a response schema so far; response DTOs are added to each endpoint
  group as the first client that needs it is built (see MILESTONE_7_PLAN.md §4).
- Every endpoint documents its request DTO, response type, error responses and required
  permission.

## Authentication and authorisation

- Every user (patients, crews, hospital, fleet, command centre, admins) signs in with a
  **mobile-number OTP**: `POST /api/v1/auth/otp/request`, then `POST /api/v1/auth/otp/verify`.
- Send the access token as `Authorization: Bearer <token>`. Access tokens are short-lived;
  renew them with `POST /api/v1/auth/refresh`. **Refresh tokens are single-use**: always store
  the new one, because replaying an old one ends the session.
- `401` means not signed in, or the session has ended (sign in again). `403` means signed in
  but not allowed. For organisation routes, a `403` is also returned when the organisation
  doesn't exist, so clients must not rely on 404 to detect that.
- Organisation-scoped resources take the organisation from the **URL**
  (`/organizations/{organizationId}/...`). Never send organisation IDs in bodies; they are
  rejected.
- `GET /api/v1/users/me` returns the caller's memberships and roles and, since Milestone 7,
  `platformPermissions` (permission codes held through ACTIVE platform memberships). Web and mobile
  apps use it to decide which screens to show, but **the server enforces every permission anyway**.

Implemented endpoints and the full security model:
[SECURITY_ARCHITECTURE.md](../architecture/SECURITY_ARCHITECTURE.md).

## Resources

- Plural, kebab-case nouns: `/api/v1/organizations/{organizationId}/vehicles`.
- Organisation-scoped resources include the organisation in the path. The server always
  checks the caller's membership and permission for that organisation.
- IDs are UUIDs.
- JSON field names use `camelCase`. Timestamps are ISO-8601 in UTC (`2026-11-27T10:15:30.000Z`).
- Lists are paginated with `page` (from 1) and `pageSize` (default 25, at most 100) and return
  `{ items, page, pageSize, total }`. Fixed in Admin Console Phase 1 (`GET /iam/staff`,
  `GET /iam/access-requests`); later list endpoints follow it. Cursor paging is used only for the
  append-only audit and ledger reads, where totals are expensive and rows never move.
- Privileged actions take a `reason` in the body (3 to 500 characters); the API refuses the call without
  one and stores it in the audit log. Money endpoints take an `Idempotency-Key` header (ADR-010).

## Requests

- Bodies are validated against DTOs. **Unknown properties are rejected** with 400, not
  silently dropped.
- Never put secrets (OTPs, tokens) in query strings; use headers or the request body.
- Clients may send `x-correlation-id` (8–128 characters of `A–Z a–z 0–9 . _ -`). Otherwise
  the server generates one. It is always returned in the response header.

## Error response

Every error uses the same shape:

```json
{
  "statusCode": 400,
  "error": "BAD_REQUEST",
  "message": "Request validation failed",
  "details": ["count must not be greater than 10"],
  "correlationId": "3f2b8a3e-7c1d-4a8e-9f55-0f6c9f8d2b11",
  "timestamp": "2026-11-27T10:15:30.000Z",
  "path": "/api/v1/example"
}
```

| Field           | Meaning                                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `error`         | Stable machine-readable code (`BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `TOO_MANY_REQUESTS`, `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR`, ...) |
| `message`       | Human-readable summary. For 500 errors it is always generic.                                                                                                          |
| `details`       | Optional field-level messages                                                                                                                                         |
| `correlationId` | Quote this when reporting a problem; it links to server logs                                                                                                          |
| `path`          | Request path **without** the query string                                                                                                                             |

## Health endpoints

| Endpoint                | 200                            | 503                                                       |
| ----------------------- | ------------------------------ | --------------------------------------------------------- |
| `GET /api/health/live`  | Process is running             | —                                                         |
| `GET /api/health/ready` | PostgreSQL and Redis reachable | `details` lists failed components, e.g. `["redis: down"]` |

## Idempotency keys for dispatch actions

The dispatch actions that change a booking (`retry-search` (offer), `override`, `reassign`, `cancel`, `fail` under
`/api/v1/dispatch/bookings/{bookingId}/...`) accept an `Idempotency-Key` header (8 to 128 characters: letters, digits,
dot, underscore, dash), scoped to the signed-in person. Send one key per intention and **reuse it when you retry after a
lost answer**: a repeat with the same key and the same request returns the first result (header `Idempotent-Replay: true`)
and acts only once. The same key with a different request is a `409`. A request still being processed is a `409`. A failed
action releases its key. Clients that may retry (the Command Centre always does) must send a key; it is optional so older
clients keep working.

## Conflicts

When two people act on the same booking, the second gets `409 CONFLICT` with the booking's current state in the message
(for example "Search can only be retried while SEARCHING (current: OFFERED)"). Clients refresh the booking and show what
changed; they must not retry a state change without its Idempotency-Key.
