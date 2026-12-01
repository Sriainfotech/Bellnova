# Database

## Engine

PostgreSQL 17 with the PostGIS 3.5 extension. Local development and CI use the Docker image
`postgis/postgis:17-3.5` ([infrastructure/docker/docker-compose.yml](../../infrastructure/docker/docker-compose.yml)).

| Database | Purpose |
|---|---|
| `bellnova` | Local development |
| `bellnova_test` | End-to-end tests. The test suite refuses to run against any database whose name doesn't end in `_test`. |

Both are created on the container's first start by
`infrastructure/docker/postgres/init/10-create-databases.sh`, from `template1` and without
extensions, so the migrations own extension setup just as they will on a managed database.
Data persists in the Docker volume `bellnova-postgres-data`.

## Rules

1. **Migrations only.** `synchronize` is hard-coded to `false` and cannot be enabled by
   configuration. Every schema change is a reviewed migration.
2. **Every migration is reversible.** Implement and test `down`. Before opening a PR, run
   `migration:run`, `migration:revert`, `migration:run` locally. CI repeats this.
3. **Register every migration** in `bellnova-backend/src/database/migrations/index.ts`.
   A unit test fails if a file is not registered.
4. **Never edit a migration once it has been merged to `main`.** Write a new one instead.
5. **No real credentials in Git.** Local credentials live in git-ignored `.env` files created
   from the committed examples.
6. Do not run migrations automatically on application start (`DATABASE_MIGRATIONS_RUN=false`).
   Deployments run them as an explicit step before the new version receives traffic.

## Commands (run in `bellnova-backend`)

```powershell
npm run migration:show                                   # list applied [X] and pending [ ] migrations
npm run migration:check                                  # exit 1 if any migration is pending
npm run migration:run                                    # apply pending migrations
npm run migration:revert                                 # roll back the most recent migration
npm run migration:create -- src/database/migrations/AddOrganisations      # empty migration
npm run migration:generate -- src/database/migrations/AddOrganisations    # from entity changes
npm run migration:run:dist                               # deployments: run from compiled dist/
```

The TypeORM CLI reads connection settings from the environment, falling back to
`bellnova-backend/.env` (`src/database/data-source.ts`).

## Current schema

| Migration | Effect |
|---|---|
| `1795737600000-EnableDatabaseExtensions` | Enables `postgis`, `pgcrypto` (for `gen_random_uuid()`) and `citext` |
| `1796169600000-CreateIncidentsComplaints` | `incident_categories` (8 seeded), `incidents`, `incident_events` (append-only timeline), `incident_attachments`, `complaints`, `trip_feedback` (rating 1-5); incident and complaint permissions; 6 alert templates |
| `1796126400000-CreateNotifications` | `notification_templates` (versioned, per language; 20 English drafts seeded), `notifications` (outbox + communication log; unique dedupe key), `device_tokens`, `event_cursors`, `users.preferred_language`; `platform.notifications.manage` |
| `1796083200000-CreateBillingLedger` | `tariff_plans` (versioned; one ACTIVE per scope), `partner_agreements`, `booking_financials`, `fare_quotes` / `invoices` / `ledger_entries` (append-only), `fare_adjustments`, `invoice_sequences` (per financial year), `payments` (unique provider reference), `refunds`, `payment_webhook_events` (unique per provider event), `settlement_batches` + `settlement_items`; finance permissions. **No monetary values seeded.** |
| `1796040000000-CreateBookingDispatch` | `bookings`, `booking_patient_details` (sensitive, kept separate), `booking_status_history` (append-only), `cancellation_reasons` (seeded), `vehicle_availability`, `dispatch_offers` (one open offer per booking and per vehicle), `trip_locations` (only during trips); booking, driver and dispatch permissions |
| `1795996800000-CreateFleetCompliance` | `service_categories` (PT/BLS/ALS seeded), `document_types` (DRD list; required: RC, permit, fitness, insurance, driving licence), `equipment_items` + `service_category_equipment` (empty), `partner_profiles`, `vehicles`, `vehicle_equipment`, `crew_compliance`, `compliance_documents`, `compliance_document_files`; fleet/compliance permissions |
| `1795766400000-CreateIdentityAccessAndAudit` | `users`, `organizations` (one `PLATFORM` row seeded), `roles` (10 DRD roles seeded), `permissions` + `role_permissions` (Milestone 1 set seeded), `organization_memberships`, `membership_roles`, `otp_challenges`, `auth_sessions`, `audit_logs` (append-only triggers) |

Identity tables at a glance:

```text
users ─┬─< organization_memberships >── organizations (PLATFORM | HOSPITAL | FLEET_PARTNER)
       │          │
       │          └─< membership_roles >── roles ─< role_permissions >── permissions
       ├─< auth_sessions      (refresh-token hashes, rotation, revocation)
otp_challenges                (HMAC of code, expiry, attempts; keyed by phone)
audit_logs                    (no FKs; append-only; SHA-256 hash chain)
```

Note: `audit_logs` rejects `UPDATE`/`DELETE`/`TRUNCATE`. `migration:revert` of the identity
migration still works because it drops the table.

Migration history is stored in the `schema_migrations` table.

## Conventions for upcoming tables

- Primary keys: `uuid` with default `gen_random_uuid()`.
- Timestamps: `timestamptz`, columns `created_at` and `updated_at`; store UTC.
- Table and column names: `snake_case`; table names plural.
- Organisation-owned tables have a non-null `organization_id` foreign key and an index that
  starts with it.
- Money: `numeric(12,2)` plus an explicit currency column. Never floating point.
- Geospatial: PostGIS `geography(Point, 4326)` for positions, with GiST indexes.
- Personal and clinical data columns are documented in the migration and kept to a minimum.

## Managed databases (staging/production)

The managed service must support the `postgis`, `pgcrypto` and `citext` extensions, and the
migration role must be allowed to create them. Connections use TLS with certificate
verification (`DATABASE_SSL=true`, enforced by startup validation).
