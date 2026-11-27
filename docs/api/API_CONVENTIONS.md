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
  written by hand.
- Every endpoint documents its request DTO, response type, error responses and required
  permission.

## Resources

- Plural, kebab-case nouns: `/api/v1/organizations/{organizationId}/vehicles`.
- Organisation-scoped resources include the organisation in the path. The server always
  checks the caller's membership and permission for that organisation.
- IDs are UUIDs.
- JSON field names use `camelCase`. Timestamps are ISO-8601 in UTC (`2026-11-27T10:15:30.000Z`).
- Lists are paginated (convention to be fixed with the first list endpoint: `page`/`pageSize`
  or cursor-based).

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

| Field | Meaning |
|---|---|
| `error` | Stable machine-readable code (`BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `TOO_MANY_REQUESTS`, `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR`, ...) |
| `message` | Human-readable summary. For 500 errors it is always generic. |
| `details` | Optional field-level messages |
| `correlationId` | Quote this when reporting a problem; it links to server logs |
| `path` | Request path **without** the query string |

## Health endpoints

| Endpoint | 200 | 503 |
|---|---|---|
| `GET /api/health/live` | Process is running | — |
| `GET /api/health/ready` | PostgreSQL and Redis reachable | `details` lists failed components, e.g. `["redis: down"]` |
