# Security Architecture

> **Status:** sections 1–5 are **implemented and tested** (Milestone 1). Open items:
> privileged MFA ([OQ-007](../requirements/OPEN_QUESTIONS.md), **go-live blocker**), the
> production SMS provider ([OQ-004](../requirements/OPEN_QUESTIONS.md), go-live blocker),
> and audit retention ([OQ-006](../requirements/OPEN_QUESTIONS.md)). Section 6 is design.

## 1. Platform controls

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

- Real secrets are supplied as environment variables by the deployment platform's secret
  manager, never in files committed to Git.
- Example files contain only obvious development placeholders (`..._change_me`). Startup
  validation rejects these in staging and production for `DATABASE_PASSWORD`,
  `REDIS_PASSWORD`, `AUTH_ACCESS_TOKEN_SECRET` and `OTP_HASH_SECRET`.
- `AUTH_ACCESS_TOKEN_SECRET` and `OTP_HASH_SECRET` must be at least 32 characters and must
  differ from each other.
- Logs and errors name configuration variables but never print their values.

## 3. Authentication: mobile OTP for every user (OQ-016)

```text
POST /api/v1/auth/otp/request {phone}         → 202 (same response for known/unknown numbers)
POST /api/v1/auth/otp/verify  {phone, code}   → 200 {accessToken, refreshToken}
POST /api/v1/auth/refresh     {refreshToken}  → 200 new pair (old refresh token now invalid)
POST /api/v1/auth/logout                      → 204 (session revoked immediately)
GET  /api/v1/auth/sessions, DELETE /api/v1/auth/sessions/{id}   (own devices only)
```

| Aspect | Implementation (`src/modules/auth`) |
|---|---|
| Provider abstraction | `OtpProvider` interface. Only `DevelopmentOtpProvider` exists (fixed `DEV_OTP_CODE`, sends nothing). It is refused by config validation **and** by the module factory outside development/test, so **no deployed environment can start until a real SMS adapter is added** (OQ-004). |
| Code storage | Only `HMAC-SHA256(OTP_HASH_SECRET, challengeId:code)`. Constant-time comparison. |
| Expiry and attempts | `OTP_TTL_SECONDS` (default 300). `OTP_MAX_VERIFY_ATTEMPTS` (default 5) per challenge, then the challenge is locked. A new request invalidates older challenges. A code works once. |
| Rate limits | Per-number resend cooldown (`OTP_RESEND_COOLDOWN_SECONDS`, default 60) and hourly cap (`OTP_MAX_REQUESTS_PER_HOUR`, default 5) in Redis → 429. Redis keys hold an HMAC of the number, not the number. Fails closed if Redis is down. |
| No enumeration | Identical request responses; every verification failure says "Invalid or expired code". |
| Access tokens | JWT HS256, `AUTH_ACCESS_TOKEN_TTL_SECONDS` (default 900), issuer/audience pinned, algorithm pinned. **The session is re-checked on every request**, so logout or revocation takes effect immediately. |
| Refresh tokens | 256-bit random, stored as SHA-256 only, rotated on every use with an atomic compare-and-swap. **Reusing a rotated token revokes the session** (theft detection, audited). Lifetime `AUTH_REFRESH_TOKEN_TTL_DAYS` (default 30). |
| Device/session management | Users list and revoke their own sessions. Another user's session ID returns 404. |
| Registration | A first OTP login creates a user with **no organisation access**. All organisation roles come from memberships granted by an authorised administrator. |
| First Super Admin | `npm run admin:bootstrap -- +91XXXXXXXXXX` (system action, audited). Refuses if an active Super Admin exists. |
| Logging | OTP codes, phone numbers and tokens are never logged (verified in tests). |

**Not yet implemented:** MFA for privileged roles (OQ-007). Roles carry `is_privileged`
(proposed: Super Admin, Shift Supervisor, Compliance/Quality, Finance, Hospital Admin).
General API rate limiting beyond OTP is planned (NFR-14).

## 4. Organisation isolation and RBAC

**Model.** `organizations` (one `PLATFORM` = Bellnova operations; `HOSPITAL`;
`FLEET_PARTNER`) ← `organization_memberships` (user, organisation, status) ↔
`membership_roles` → `roles` (the 10 DRD §2 roles, each with a scope) → `role_permissions`
→ `permissions`. Roles and permissions are **data**, seeded by migration. One person may hold
memberships in several organisations with different roles (OQ-012 default).

**Global guards** (`AppModule`, in order):
1. `AuthenticationGuard`: valid token, active session, active user; otherwise 401.
2. `AuthorizationGuard`: every route must declare exactly one policy:
   - `@Public()`: health, OTP request/verify, refresh;
   - `@Authenticated()`: own data only (`/users/me`, own sessions);
   - `@RequireOrganizationPermission(p, { platformPermission? })`: organisation-scoped;
   - `@RequirePlatformPermission(p)`: platform-wide.

   **A route with no policy gets 403 (deny by default).** This is tested.

**Organisation-scoped decisions:**
- The organisation ID from the URL is accepted only if the caller has an **ACTIVE membership
  in that ACTIVE organisation** whose roles grant the permission.
- Non-members, non-existent organisations and malformed IDs all get the same 403, so
  organisations can't be enumerated.
- Request bodies cannot carry an organisation ID: unknown properties are rejected.
- Nested resources are loaded with **both** their ID and the organisation from the URL, so
  editing another organisation's membership through your own returns 404.
- Granted roles must match the organisation type: hospital roles only in hospitals, fleet
  roles in fleet partners, platform roles only in the platform organisation. `PATIENT`
  (personal scope) is never granted.
- Users cannot change their own membership.
- Suspending or revoking a member requires a reason, and the suspension takes effect on the
  member's next request.

**Platform override (elevated access).** Platform permissions (`platform.*`, held through the
PLATFORM organisation; Super Admin has all of them) can reach any organisation. **Every such
access writes an `access.platform_override` audit record**, including reads. Whether a reason
or time limit should be required is part of OQ-007.

**Seeded permissions (Milestone 1 only)**, mapped from DRD §2:

| Role | Permissions |
|---|---|
| Driver/EMT, Desk Agent, Dispatcher, Finance | `organizations.read` |
| Fleet Owner, Hospital Admin | `organizations.read`, `memberships.read`, `memberships.manage` |
| Shift Supervisor | `organizations.read`, `audit.read`, `platform.audit.read` |
| Compliance/Quality | `organizations.read`, `platform.organizations.read` |
| Super Admin | all 9 Milestone 1 permissions |
| Patient | none (self-service only) |

Later modules (bookings, dispatch, finance, ...) add their own permissions in their own
migrations.

**Planned hardening:** PostgreSQL row-level security as a second layer once domain tables
exist.

## 5. Audit

| Aspect | Implementation (`src/modules/audit`) |
|---|---|
| Fields | sequence, id, timestamp, actor (null = system), action, entity type/ID, organisation, reason, correlation ID, platform-override flag, metadata |
| Atomicity | Written in the **same transaction** as the change it describes |
| Append-only | DB triggers reject `UPDATE`, `DELETE` and `TRUNCATE` (tested) |
| Tamper evidence | Each row stores `SHA-256(previous hash + all fields)`. `GET /api/v1/audit-logs/integrity` recomputes the chain. Tests confirm a modified row is detected. Appends are serialised with an advisory lock. |
| No sensitive data | Metadata keys matching otp/code/token/secret/password/phone/mobile/email are rejected in code. Tests confirm no phone numbers, OTP codes or tokens are stored. |
| No foreign keys | Audit rows outlive the records they describe |
| Access | `audit.read` (own organisation) or `platform.audit.read` (any) |

**Recorded actions (Milestone 1):** `user.registered`, `auth.login`,
`auth.session.revoked`, `auth.session.reuse_detected`, `organization.created`,
`membership.created`, `membership.updated`, `access.platform_override`.

**Production hardening (deployment):** the application database role should be denied
`UPDATE`/`DELETE`/`TRUNCATE` and `ALTER` on `audit_logs`, and must not own the table, so it
cannot disable the triggers. In local development the app role owns the schema. Retention:
OQ-006.

## 5a. Compliance evidence files (Milestone 2)

| Aspect | Implementation |
|---|---|
| Accepted types | PDF, JPEG, PNG detected from **file content** (magic bytes); the declared type and file name are ignored. HTML, SVG, archives and executables are rejected. |
| Size | `STORAGE_MAX_UPLOAD_MB` (default 10) → 413 |
| Storage | Private bucket; keys contain only IDs; SHA-256 recorded and sent as an integrity checksum; server-side encryption required in staging/production |
| Access | Streamed through the API after organisation/permission checks; `Cache-Control: no-store`; forced download; every download audited (platform-override flag for reviewers) |
| Immutability | Evidence can be added only while a document is pending; verified or rejected documents can't change |
| Not yet | Malware scanning of uploads (before go-live) |

## 5b. Bookings, dispatch and location privacy (Milestone 3)

| Aspect | Implementation |
|---|---|
| Patient data separation | Name, contact number, mobility needs and notes live in `booking_patient_details`, separate from operational booking data (FTS §14, DRD §10) |
| Who sees patient data | The requester (own bookings), the requesting hospital (`bookings.read`), the **currently assigned** crew (only after acceptance), and dispatchers (every view audited as `booking.patient_details_viewed`) |
| Offers | Show category, pickup address/landmark, destination address and distance only; no name, phone or notes before acceptance |
| Location | While online, only the latest position is kept (needed for dispatch). Trip history (`trip_locations`) is recorded only while assigned. Requesters see the position only from `ACCEPTED` to `AT_DESTINATION`. |
| Isolation | Patients see only their own patient-channel bookings; hospitals see only their organisation's; drivers act only on their own offers and trips (404 otherwise) |
| Integrity | Single transition function with row locks; append-only status history (DB trigger); at most one open offer per booking and per vehicle (unique indexes); idempotent booking creation |
| Dispatch safety | Live eligibility is checked at search **and again at acceptance**. An ineligible vehicle can't be offered, even by a supervisor override. |

## 5c. Money (Milestone 4)

| Aspect | Implementation |
|---|---|
| Amounts | Integer paise everywhere (no floating point); totals checked by database constraints |
| Immutability | Quotes, invoices and ledger entries are append-only (database triggers); corrections are new quote versions before invoicing |
| Balance | Every invoice posting satisfies receivable = tax + platform revenue + partner payable (checked in code and tests); reconciliation verifies the whole ledger |
| Separation of duties | Only Finance/Super Admin manage tariffs, agreements, invoices, payments, refunds and settlements; crews can only add tolls/parking/additional charges and record cash on their own trips; additional charges need the requester's approval |
| Webhooks | HMAC signature over the raw body, constant-time comparison; one record per provider event; one payment per provider reference; the test provider is refused in staging/production |
| Cards | No card data is ever received or stored; gateways send references and amounts only |
| Audit | Tariff, agreement, adjustment, invoice, payment, refund and settlement actions are audited with amounts (no personal data) |

## 5d. Notifications and real-time (Milestone 5)

| Aspect | Implementation |
|---|---|
| No personal data in messages | Template variables are an allow-list per event (reference, vehicle registration, amounts, dates, emergency numbers). Names, phone numbers, addresses and notes cannot be used; a test checks this on real messages. |
| Socket authentication | Same checks as REST: valid access token, active session, active user. Sessions are re-checked every minute; revoked sessions are disconnected. |
| Room authorisation | Clients never name rooms: `subscribe` is checked on the server. Booking rooms: requester, hospital with `bookings.read`, assigned driver, dispatchers. Driver room: the driver themself. Dispatch room: `platform.dispatch.read`. Everyone else gets "Forbidden". |
| Location sharing | `vehicle.location` reaches the requester only while the trip is being tracked; it stops at completion |
| Provider safety | SMS/push development adapters are refused in staging/production (configuration check and module check) |
| Communication log | Every message is stored (status, provider, attempts) and visible only to Super Admin |

## 5e. Incidents, complaints and feedback (Milestone 6)

| Aspect | Implementation |
|---|---|
| Who can report | Crew (own vehicle and own booking only; another driver's booking returns 404) and command staff |
| Who can see | `platform.incidents.read` staff; the fleet partner for its own vehicles; **never** patients or hospitals. Complaint text only for `platform.complaints.read`, and **every view is audited**. |
| Alerts carry no free text | Supervisor alerts and audit records contain only reference, severity, category, level and booking reference; descriptions, names and phone numbers are never copied (tested) |
| Evidence | Same controls as compliance files: content-based type check, size limit, private storage, audited downloads, `no-store` |
| Integrity | Incident timeline is append-only (database trigger); status changes follow one transition table; close needs a separate supervisor permission |
| Abuse limits | At most 5 complaints per booking (row-locked); one rating per booking; ratings only for completed trips |

## 6. Privacy (design)

- Privacy by design: collect the minimum patient data, restrict clinical and personal fields
  to roles that need them, and keep them out of logs. Member lists show **masked** phone
  numbers.
- Designed with Indian data-protection law (the Digital Personal Data Protection Act, 2023)
  in mind. **Compliance claims require legal review**; this document is not legal advice.
- Data residency depends on the hosting decision ([OQ-005](../requirements/OPEN_QUESTIONS.md)).
- Housekeeping still to do: purge of expired OTP challenges and expired sessions (scheduled
  job, with the job queue).
