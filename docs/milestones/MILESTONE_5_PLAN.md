# Milestone 5 — Notifications and Real-time Updates

| Item | Value |
|---|---|
| Branch | `feature/backend-m5-notifications-realtime` (stacked on Milestone 4) |
| Started | 2026-11-30 |
| Goal | Tell the right people about booking, trip, money and compliance events (FTS §9), and push live trip status, offers and positions to the apps and the command centre (FTS §12, DRD §8) |
| Out of scope | Real SMS/push providers (OQ-004), email, masked calling/chat, escalation board, Telugu/Hindi texts (added as data when approved) |

## 1. Decisions (project lead, 2026-11-30)

| ID | Decision |
|---|---|
| M5-D1 | Milestone 5 = **notifications + real-time**. |
| M5-D2 | SMS and push **behind provider interfaces with development adapters**. In development, messages are recorded in the notification outbox and not sent. Staging/production refuse the development adapters. |
| M5-D3 | **English now, Telugu/Hindi-ready.** Templates are per language with English fallback. English wording is drafted for client review (OQ-021). |
| M5-D4 | **Socket.IO** for real-time, with the Redis adapter for multiple servers, and REST polling as fallback. |

## 2. Notifications

**Durable event sources (no event can be lost).** A processor reads new rows from two
append-only tables, each with a stored cursor:
- `booking_status_history` drives booking, offer, assignment, arrival, trip, cancellation and
  failure messages;
- `audit_logs` drives invoice-issued and payment-received messages.

Notification rows are created **in the same transaction that advances the cursor**, and each
has a unique **dedupe key**, so every event produces its messages exactly once. Separately, a
document-expiry scan notifies fleet owners before documents lapse. Lead times are configurable
(`NOTIFICATIONS_EXPIRY_REMINDER_DAYS`, default 30,7,1 — OQ-018).

| Event | Recipients | Default channels (by seeded templates) |
|---|---|---|
| `BOOKING_CONFIRMED` | Requester | SMS, in-app |
| `OFFER_RECEIVED` | Offered driver | Push, in-app |
| `AMBULANCE_ASSIGNED` | Requester | SMS, push, in-app |
| `AMBULANCE_ARRIVED` | Requester | SMS, push, in-app |
| `TRIP_STARTED` | Requester | In-app |
| `TRIP_COMPLETED` | Requester | In-app |
| `BOOKING_CANCELLED` | Requester; assigned driver, if any | SMS (requester), in-app |
| `BOOKING_NOT_FULFILLED` | Requester | SMS, in-app (with public emergency numbers) |
| `INVOICE_ISSUED` | Requester | In-app |
| `PAYMENT_RECEIVED` | Requester | In-app |
| `DOCUMENT_EXPIRING` | Fleet owners of the partner | SMS, in-app |

- **Channels are data:** an event is sent on every channel that has an `ACTIVE` template, so
  admins can add or retire channels without code changes.
- **Templates:**
  - centrally managed and **versioned**; one `ACTIVE` version per event, channel and language;
  - `{{placeholders}}` are checked against the event's allowed variables;
  - the recipient's preferred language is used, with English as fallback.
- **Privacy:** messages contain **no patient names, phone numbers, addresses or clinical
  details**. They carry only the booking reference, vehicle registration, amounts and
  instructions. Offer pushes say "open the app" rather than showing the pickup address on a
  lock screen.
- **Delivery:**
  - In-app messages are stored as an inbox and pushed live.
  - SMS goes to the user's mobile number through `SmsProvider`; push goes to registered devices
    through `PushProvider`. With no device registered, push is skipped.
  - Failures are retried up to `NOTIFICATIONS_MAX_ATTEMPTS` times.
  - Every message is kept as a **communication log** (FTS §9); retention follows OQ-006.

## 3. Real-time (Socket.IO)

**Connection:** namespace `/realtime`. The access token is sent in the handshake and checked
exactly as for REST: valid token, active session, active user. Sessions are re-checked every
minute, and revoked ones are disconnected.

**Subscriptions** are authorised on the server:

| Subscription | Who may join | Events |
|---|---|---|
| automatic `user:{id}` | the user | `notification` |
| `booking` {bookingId} | requester (patient), hospital members with `bookings.read`, the assigned driver, dispatchers | `booking.status`; `vehicle.location` only while tracking is active (`ACCEPTED`…`AT_DESTINATION`) |
| `driver` {organizationId} | an active Driver/EMT of that partner | `offer.new`, `offer.closed` |
| `dispatch` | `platform.dispatch.read` | `booking.status` (all), `vehicle.position` (live map) |

Positions are emitted the moment a heartbeat is stored. Status events follow the notification
processor, normally within about a second.

## 4. API

| Area | Endpoints |
|---|---|
| Inbox | `GET /notifications`; `POST /notifications/{id}/read`; `POST /notifications/read-all` |
| Preferences | `PUT /users/me/language` |
| Devices | `POST /devices`; `DELETE /devices` |
| Admin (`platform.notifications.manage`: Super Admin) | `GET`/`POST /admin/notification-templates`; `POST .../{id}/activate`; `GET /admin/notifications` (communication log); `POST /admin/notifications/process` |

## 5. Acceptance tests

- Booking, offer, assignment, arrival, completion, cancellation, failure, invoice and payment
  each create the expected messages exactly once, even when processing is repeated.
- Messages never contain the patient's name or phone number.
- The language falls back to English.
- Templates are versioned and placeholders validated.
- Development adapters are refused in production.
- A socket without a valid token is disconnected.
- Subscriptions to other people's bookings are refused.
- Location events stop at completion.
- The dispatch room gets live positions.
- A driver gets `offer.new`.

## 6. Status and verification (2026-11-30)

**Status: COMPLETED (backend).** Wording, languages and provider choices await the client (OQ-021, OQ-004).

| Check (`infrastructure\scripts\backend-verify.ps1 -E2E`) | Result |
|---|---|
| Format, lint, type check, build | Passed |
| Unit tests | **196 passed** (16 suites), including template validation (no personal-data variables) and configuration safeguards for the new settings |
| End-to-end tests | **154 passed** (7 suites); the new real-time suite has **16 tests** (real Socket.IO clients) covering every acceptance test in §5, and passes on repeated runs |
| Production start-up | Refuses the development OTP, SMS, push and payment adapters, listing each (checked on the compiled build) |
| Compiled build | Serves `/realtime`; a socket with a bad token is told "Authentication required" and disconnected |
| Migration | `CreateNotifications` runs, reverts and re-runs |

**Corrected during implementation:**
- A regular expression for the reminder lead times lost its backslashes when written, so it rejected
  its own default value (`30,7,1`). Six configuration tests caught it immediately.
- Three test-hygiene fixes, none a product bug:
  - setup ran before the test admin existed;
  - open offers from earlier tests held the single test ambulance;
  - a version assertion assumed a fresh template table.

**Carried forward:**
- real SMS (DLT) and push adapters;
- e-mail;
- masked calling and chat;
- escalation board and critical-incident alerts;
- Telugu and Hindi texts;
- communication-log retention (OQ-006);
- a notification-preferences screen (opt-outs for non-critical messages);
- a durable job queue to replace in-process timers.
