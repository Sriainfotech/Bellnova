# Data Flow

> **Status: DRAFT.** Covers the request pipeline that is implemented now. Business data flows
> (booking → dispatch → trip → billing → settlement, hospital workflows, partner onboarding)
> will be documented as each domain is designed; the booking flow depends on [OQ-002](../requirements/OPEN_QUESTIONS.md).

## 1. HTTP request pipeline (implemented)

```text
Client
  │  HTTPS  (x-correlation-id optional)
  ▼
helmet (security headers) → CORS allow-list
  ▼
CorrelationIdMiddleware
  - accepts a safe incoming ID (8–128 chars of [A-Za-z0-9._-]) or generates a UUID
  - stores it in AsyncLocalStorage and sets the response header
  ▼
RequestLoggingMiddleware (on finish: method, path without query, status, duration, correlation ID)
  ▼
Router: /api/v1/...  (health: /api/health/..., version-neutral)
  ▼
[Planned] Authentication guard → organisation-context resolution → permission guard
  ▼
ValidationPipe (whitelist, reject unknown properties, transform)
  ▼
Controller → module service → TypeORM (PostgreSQL) / Redis
  ▼
Response, or on error: AllExceptionsFilter → standard ErrorResponse with correlation ID
```

## 1a. Notifications and real-time (Milestone 5)

```text
booking_status_history ─┐                     ┌─▶ notifications (outbox) ─▶ SMS / push / in-app
audit_logs (money) ─────┼─▶ EventProcessor ───┤
compliance documents ───┘   (cursor + dedupe)  └─▶ Socket.IO rooms: user, booking, driver, dispatch

driver heartbeat ─▶ vehicle.location event ─▶ rooms: dispatch (map), booking (requester, while tracking)
```

Sources are durable, append-only tables read with stored cursors; messages are created in the same
transaction that advances the cursor and have unique dedupe keys, so each event is handled exactly once.
Real-time is best effort; clients recover through the REST APIs.

## 2. Data stores

| Data | Store | Notes |
|---|---|---|
| All business records (future) | PostgreSQL | System of record; changed only through migrations-managed schema |
| Geospatial data (future) | PostgreSQL + PostGIS | `geography` types for distance and zones |
| Audit records (future) | PostgreSQL | Append-only, see [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md) |
| Cache, rate limits, OTP counters, live GPS (future) | Redis | Expiring keys; can always be rebuilt or safely lost |

## 3. Planned real-time flow (outline)

GPS heartbeats from the Partner App will update the latest position in Redis (fast reads for
dispatch and live tracking). Positions are persisted to PostgreSQL at a configurable interval
and on trip events. A position older than a configurable threshold is marked **stale**, and
stale vehicles are excluded from automated dispatch. Clients reconnect and resynchronise trip
status from the server, which is always authoritative. Thresholds and intervals are to be
confirmed from the FTS/DRD.
