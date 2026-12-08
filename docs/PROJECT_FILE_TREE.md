# BELNOVA project file hierarchy

Generated 2026-12-08 from git (tracked + untracked files, honouring .gitignore). Not listed on purpose: node_modules, build output (.next, dist), and local .env files (they hold secrets and stay out of git).

```
Bellnova/
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.md
│   │   ├── config.yml
│   │   └── feature_request.md
│   ├── workflows/
│   │   ├── backend-ci.yml
│   │   ├── web-admin-finance-ci.yml
│   │   └── web-command-centre-ci.yml
│   └── PULL_REQUEST_TEMPLATE.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── bellnova-backend/
│   ├── scripts/
│   │   ├── local-world/
│   │   │   ├── .gitignore
│   │   │   ├── 01-world.mjs
│   │   │   ├── 02-fleet.mjs
│   │   │   ├── 03-config-finance.mjs
│   │   │   ├── 04-trips.mjs
│   │   │   ├── 04b-live.mjs
│   │   │   ├── 05-money.mjs
│   │   │   ├── 06-settle-quality.mjs
│   │   │   ├── 07-incidents-misc.mjs
│   │   │   ├── 08-renewal.mjs
│   │   │   ├── lib.mjs
│   │   │   └── README.md
│   │   ├── demo-gateway-file.mjs
│   │   ├── perf-budget.mjs
│   │   ├── perf-history.sql
│   │   ├── reset-otp-counters.mjs
│   │   └── rewind-mfa-steps.mjs
│   ├── src/
│   │   ├── bootstrap/
│   │   │   └── configure-app.ts
│   │   ├── cli/
│   │   │   ├── analytics-backfill.ts
│   │   │   ├── bootstrap-super-admin.ts
│   │   │   ├── seed-admin-demo.ts
│   │   │   ├── seed-analytics-demo.ts
│   │   │   ├── seed-compliance-demo.ts
│   │   │   ├── seed-demo-staff.ts
│   │   │   ├── seed-finance-demo.ts
│   │   │   ├── seed-operations-demo.ts
│   │   │   └── seed-volume.ts
│   │   ├── common/
│   │   │   ├── errors/
│   │   │   │   ├── all-exceptions.filter.spec.ts
│   │   │   │   ├── all-exceptions.filter.ts
│   │   │   │   └── error-response.ts
│   │   │   ├── events/
│   │   │   │   └── domain-events.ts
│   │   │   ├── jobs/
│   │   │   │   ├── advisory-lock.spec.ts
│   │   │   │   ├── advisory-lock.ts
│   │   │   │   ├── job-runner.ts
│   │   │   │   └── jobs.module.ts
│   │   │   ├── logging/
│   │   │   │   └── request-logging.middleware.ts
│   │   │   └── request-context/
│   │   │       ├── correlation-id.middleware.spec.ts
│   │   │       ├── correlation-id.middleware.ts
│   │   │       └── request-context.ts
│   │   ├── config/
│   │   │   ├── config.helpers.spec.ts
│   │   │   ├── config.helpers.ts
│   │   │   ├── env.validation.spec.ts
│   │   │   └── env.validation.ts
│   │   ├── database/
│   │   │   ├── migrations/
│   │   │   │   ├── 1795737600000-EnableDatabaseExtensions.ts
│   │   │   │   ├── 1795766400000-CreateIdentityAccessAndAudit.ts
│   │   │   │   ├── 1795996800000-CreateFleetCompliance.ts
│   │   │   │   ├── 1796040000000-CreateBookingDispatch.ts
│   │   │   │   ├── 1796083200000-CreateBillingLedger.ts
│   │   │   │   ├── 1796126400000-CreateNotifications.ts
│   │   │   │   ├── 1796169600000-CreateIncidentsComplaints.ts
│   │   │   │   ├── 1796212800000-CreateIdempotentActions.ts
│   │   │   │   ├── 1796256000000-IndexDashboardQueries.ts
│   │   │   │   ├── 1796300000000-CreateMfaAndAccessRequests.ts
│   │   │   │   ├── 1796400000000-ExtendComplianceForConsole.ts
│   │   │   │   ├── 1796500000000-CreatePlatformConfigAndHospitals.ts
│   │   │   │   ├── 1796600000000-ExtendFinanceConsole.ts
│   │   │   │   ├── 1796700000000-CreateSettlementCyclesAndReconciliation.ts
│   │   │   │   ├── 1796800000000-CreateAnalytics.ts
│   │   │   │   └── index.ts
│   │   │   ├── check-migrations.ts
│   │   │   ├── data-source.ts
│   │   │   ├── database.module.ts
│   │   │   ├── migrations.registry.spec.ts
│   │   │   ├── typeorm-options.spec.ts
│   │   │   └── typeorm-options.ts
│   │   ├── health/
│   │   │   ├── health.controller.ts
│   │   │   └── health.module.ts
│   │   ├── modules/
│   │   │   ├── access-control/
│   │   │   │   ├── access-control.module.ts
│   │   │   │   ├── access-control.service.ts
│   │   │   │   ├── access.decorators.ts
│   │   │   │   ├── access.types.ts
│   │   │   │   └── authorization.guard.ts
│   │   │   ├── account/
│   │   │   │   ├── account.controller.ts
│   │   │   │   └── account.module.ts
│   │   │   ├── analytics/
│   │   │   │   ├── dto/
│   │   │   │   │   └── analytics.dto.ts
│   │   │   │   ├── analytics-rules.spec.ts
│   │   │   │   ├── analytics-rules.ts
│   │   │   │   ├── analytics.controller.ts
│   │   │   │   ├── analytics.module.ts
│   │   │   │   ├── analytics.service.ts
│   │   │   │   ├── kpi-definitions.ts
│   │   │   │   ├── metric-set.ts
│   │   │   │   ├── metrics.ts
│   │   │   │   ├── rollup.service.ts
│   │   │   │   └── saved-views.service.ts
│   │   │   ├── audit/
│   │   │   │   ├── dto/
│   │   │   │   │   └── audit.dto.ts
│   │   │   │   ├── audit-hash.spec.ts
│   │   │   │   ├── audit-hash.ts
│   │   │   │   ├── audit-log.entity.ts
│   │   │   │   ├── audit.controller.ts
│   │   │   │   ├── audit.module.ts
│   │   │   │   └── audit.service.ts
│   │   │   ├── auth/
│   │   │   │   ├── dto/
│   │   │   │   │   └── auth.dto.ts
│   │   │   │   ├── mfa/
│   │   │   │   │   ├── backup-codes.spec.ts
│   │   │   │   │   ├── backup-codes.ts
│   │   │   │   │   ├── mfa-crypto.ts
│   │   │   │   │   ├── mfa.controller.ts
│   │   │   │   │   ├── mfa.service.ts
│   │   │   │   │   ├── totp.spec.ts
│   │   │   │   │   └── totp.ts
│   │   │   │   ├── otp/
│   │   │   │   │   ├── otp-challenge.entity.ts
│   │   │   │   │   ├── otp-provider.ts
│   │   │   │   │   ├── otp.service.spec.ts
│   │   │   │   │   └── otp.service.ts
│   │   │   │   ├── auth.controller.ts
│   │   │   │   ├── auth.module.ts
│   │   │   │   ├── auth.service.ts
│   │   │   │   ├── authentication.guard.ts
│   │   │   │   ├── session.entity.ts
│   │   │   │   ├── sessions.service.ts
│   │   │   │   └── token.service.ts
│   │   │   ├── billing/
│   │   │   │   ├── adapters/
│   │   │   │   │   ├── bank-payout.adapter.ts
│   │   │   │   │   ├── gateway-settlement-file.adapter.ts
│   │   │   │   │   └── payment-gateway.adapter.ts
│   │   │   │   ├── dto/
│   │   │   │   │   ├── billing.dto.ts
│   │   │   │   │   ├── finance-console.dto.ts
│   │   │   │   │   ├── reconciliation.dto.ts
│   │   │   │   │   ├── reports.dto.ts
│   │   │   │   │   └── settlement.dto.ts
│   │   │   │   ├── billing.controller.ts
│   │   │   │   ├── billing.entities.ts
│   │   │   │   ├── billing.module.ts
│   │   │   │   ├── billing.service.ts
│   │   │   │   ├── csv.spec.ts
│   │   │   │   ├── csv.ts
│   │   │   │   ├── document-numbers.ts
│   │   │   │   ├── fare-calculator.spec.ts
│   │   │   │   ├── fare-calculator.ts
│   │   │   │   ├── finance-console.controller.ts
│   │   │   │   ├── finance-console.service.ts
│   │   │   │   ├── finance-reports.controller.ts
│   │   │   │   ├── finance-reports.service.ts
│   │   │   │   ├── finance-rules.spec.ts
│   │   │   │   ├── finance-rules.ts
│   │   │   │   ├── fiscal-year.spec.ts
│   │   │   │   ├── hospital-invoices.service.ts
│   │   │   │   ├── ledger-rules.spec.ts
│   │   │   │   ├── ledger-rules.ts
│   │   │   │   ├── ledger.service.ts
│   │   │   │   ├── payments.service.ts
│   │   │   │   ├── reconciliation-rules.spec.ts
│   │   │   │   ├── reconciliation-rules.ts
│   │   │   │   ├── reconciliation.controller.ts
│   │   │   │   ├── reconciliation.service.ts
│   │   │   │   ├── settlement-cycles.controller.ts
│   │   │   │   ├── settlement-cycles.service.ts
│   │   │   │   ├── settlement-rules.spec.ts
│   │   │   │   ├── settlement-rules.ts
│   │   │   │   ├── settlements.service.ts
│   │   │   │   ├── tariff-rules.spec.ts
│   │   │   │   ├── tariff-rules.ts
│   │   │   │   └── tariffs.service.ts
│   │   │   ├── dispatch/
│   │   │   │   ├── dto/
│   │   │   │   │   ├── dispatch-responses.dto.ts
│   │   │   │   │   └── dispatch.dto.ts
│   │   │   │   ├── action-idempotency.service.ts
│   │   │   │   ├── booking-rules.spec.ts
│   │   │   │   ├── booking-rules.ts
│   │   │   │   ├── booking-state.service.ts
│   │   │   │   ├── bookings.controller.ts
│   │   │   │   ├── bookings.service.ts
│   │   │   │   ├── candidate-report.service.ts
│   │   │   │   ├── dispatch.controller.ts
│   │   │   │   ├── dispatch.entities.ts
│   │   │   │   ├── dispatch.module.ts
│   │   │   │   ├── dispatch.service.ts
│   │   │   │   ├── driver.controller.ts
│   │   │   │   ├── driver.service.ts
│   │   │   │   ├── queue-segments.spec.ts
│   │   │   │   ├── queue-segments.ts
│   │   │   │   └── queue.service.ts
│   │   │   ├── fleet/
│   │   │   │   ├── dto/
│   │   │   │   │   ├── compliance-console.dto.ts
│   │   │   │   │   ├── expiry.dto.ts
│   │   │   │   │   └── fleet.dto.ts
│   │   │   │   ├── catalogue.service.ts
│   │   │   │   ├── compliance-admin.controller.ts
│   │   │   │   ├── compliance-console.controller.ts
│   │   │   │   ├── compliance-console.service.ts
│   │   │   │   ├── compliance-rules.spec.ts
│   │   │   │   ├── compliance-rules.ts
│   │   │   │   ├── compliance.service.ts
│   │   │   │   ├── documents.service.ts
│   │   │   │   ├── expiry.service.ts
│   │   │   │   ├── fleet.controller.ts
│   │   │   │   ├── fleet.entities.ts
│   │   │   │   ├── fleet.mappers.ts
│   │   │   │   ├── fleet.module.ts
│   │   │   │   └── fleet.service.ts
│   │   │   ├── iam/
│   │   │   │   ├── iam.controller.ts
│   │   │   │   ├── iam.dto.ts
│   │   │   │   ├── iam.module.ts
│   │   │   │   └── iam.service.ts
│   │   │   ├── incidents/
│   │   │   │   ├── dto/
│   │   │   │   │   └── incidents.dto.ts
│   │   │   │   ├── board-order.spec.ts
│   │   │   │   ├── complaints.controller.ts
│   │   │   │   ├── complaints.service.ts
│   │   │   │   ├── incident-rules.spec.ts
│   │   │   │   ├── incident-rules.ts
│   │   │   │   ├── incidents.controller.ts
│   │   │   │   ├── incidents.entities.ts
│   │   │   │   ├── incidents.module.ts
│   │   │   │   └── incidents.service.ts
│   │   │   ├── notifications/
│   │   │   │   ├── event-processor.service.ts
│   │   │   │   ├── notifications.controller.ts
│   │   │   │   ├── notifications.dto.ts
│   │   │   │   ├── notifications.entities.ts
│   │   │   │   ├── notifications.module.ts
│   │   │   │   ├── notifications.service.ts
│   │   │   │   ├── providers.ts
│   │   │   │   ├── templates.spec.ts
│   │   │   │   └── templates.ts
│   │   │   ├── organizations/
│   │   │   │   ├── dto/
│   │   │   │   │   ├── hospitals.dto.ts
│   │   │   │   │   └── organizations.dto.ts
│   │   │   │   ├── hospitals.controller.ts
│   │   │   │   ├── hospitals.service.ts
│   │   │   │   ├── memberships.service.ts
│   │   │   │   ├── organization-rules.spec.ts
│   │   │   │   ├── organization-rules.ts
│   │   │   │   ├── organization.entity.ts
│   │   │   │   ├── organizations.controller.ts
│   │   │   │   ├── organizations.module.ts
│   │   │   │   └── organizations.service.ts
│   │   │   ├── platform-config/
│   │   │   │   ├── dto/
│   │   │   │   │   └── platform-config.dto.ts
│   │   │   │   ├── config-rules.spec.ts
│   │   │   │   ├── config-rules.ts
│   │   │   │   ├── platform-config.controller.ts
│   │   │   │   ├── platform-config.module.ts
│   │   │   │   └── platform-config.service.ts
│   │   │   ├── platform-meta/
│   │   │   │   ├── meta.controller.ts
│   │   │   │   └── meta.module.ts
│   │   │   ├── realtime/
│   │   │   │   ├── realtime.adapter.ts
│   │   │   │   ├── realtime.gateway.ts
│   │   │   │   ├── realtime.module.ts
│   │   │   │   └── realtime.service.ts
│   │   │   ├── roles/
│   │   │   │   ├── role.entity.ts
│   │   │   │   ├── roles.module.ts
│   │   │   │   └── roles.service.ts
│   │   │   ├── users/
│   │   │   │   ├── phone.spec.ts
│   │   │   │   ├── phone.ts
│   │   │   │   ├── user.entity.ts
│   │   │   │   ├── users.module.ts
│   │   │   │   └── users.service.ts
│   │   │   └── README.md
│   │   ├── redis/
│   │   │   ├── redis.constants.ts
│   │   │   ├── redis.health.spec.ts
│   │   │   ├── redis.health.ts
│   │   │   └── redis.module.ts
│   │   ├── storage/
│   │   │   ├── file-type.spec.ts
│   │   │   ├── file-type.ts
│   │   │   ├── storage.health.ts
│   │   │   ├── storage.module.ts
│   │   │   └── storage.service.ts
│   │   ├── app.module.ts
│   │   └── main.ts
│   ├── test/
│   │   ├── support/
│   │   │   └── openapi-contract.ts
│   │   ├── analytics.e2e-spec.ts
│   │   ├── app.e2e-spec.ts
│   │   ├── authz-matrix.e2e-spec.ts
│   │   ├── billing.e2e-spec.ts
│   │   ├── compliance-console.e2e-spec.ts
│   │   ├── create-test-app.ts
│   │   ├── dispatch-console.e2e-spec.ts
│   │   ├── dispatch.e2e-spec.ts
│   │   ├── finance-console.e2e-spec.ts
│   │   ├── finance-reports.e2e-spec.ts
│   │   ├── fleet.e2e-spec.ts
│   │   ├── hospitals.e2e-spec.ts
│   │   ├── iam.e2e-spec.ts
│   │   ├── identity.e2e-spec.ts
│   │   ├── incidents.e2e-spec.ts
│   │   ├── infrastructure.e2e-spec.ts
│   │   ├── jest-e2e.config.js
│   │   ├── mfa.e2e-spec.ts
│   │   ├── openapi-contract.e2e-spec.ts
│   │   ├── platform-config.e2e-spec.ts
│   │   ├── realtime.e2e-spec.ts
│   │   ├── reconciliation.e2e-spec.ts
│   │   ├── settlement-cycles.e2e-spec.ts
│   │   └── setup-e2e-env.ts
│   ├── .env.example
│   ├── .prettierignore
│   ├── .prettierrc
│   ├── eslint.config.mjs
│   ├── jest.config.js
│   ├── package-lock.json
│   ├── package.json
│   ├── README.md
│   ├── tsconfig.build.json
│   └── tsconfig.json
├── bellnova-mobile/
│   ├── partner-app/
│   │   └── README.md
│   ├── patient-app/
│   │   └── README.md
│   └── README.md
├── bellnova-web/
│   ├── admin-finance/
│   │   ├── e2e/
│   │   │   ├── a11y.spec.ts
│   │   │   ├── access.spec.ts
│   │   │   ├── account.spec.ts
│   │   │   ├── analytics.spec.ts
│   │   │   ├── auth.spec.ts
│   │   │   ├── compliance.spec.ts
│   │   │   ├── finance.spec.ts
│   │   │   ├── global-setup.ts
│   │   │   ├── golden-path.spec.ts
│   │   │   ├── operations.spec.ts
│   │   │   ├── session.spec.ts
│   │   │   ├── settlement.spec.ts
│   │   │   └── support.ts
│   │   ├── scripts/
│   │   │   └── check-api-types.mjs
│   │   ├── src/
│   │   │   ├── access/
│   │   │   │   └── access-screen.tsx
│   │   │   ├── analytics/
│   │   │   │   ├── analytics.css
│   │   │   │   ├── analytics.test.tsx
│   │   │   │   ├── charts.tsx
│   │   │   │   ├── frame.tsx
│   │   │   │   ├── labels.ts
│   │   │   │   ├── reports-screen.tsx
│   │   │   │   └── views.tsx
│   │   │   ├── api/
│   │   │   │   ├── client.ts
│   │   │   │   ├── errors.ts
│   │   │   │   └── schema.d.ts
│   │   │   ├── app/
│   │   │   │   ├── (auth)/
│   │   │   │   │   ├── locked/
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── login/
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── recovery/
│   │   │   │   │   │   ├── sent/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── session-expired/
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   └── welcome/
│   │   │   │   │       └── page.tsx
│   │   │   │   ├── (console)/
│   │   │   │   │   ├── [[...screen]]/
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── account/
│   │   │   │   │   │   └── security/
│   │   │   │   │   │       └── page.tsx
│   │   │   │   │   ├── admin/
│   │   │   │   │   │   ├── access/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── audit/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── configuration/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── crew/
│   │   │   │   │   │   │   ├── [membershipId]/
│   │   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── expiry/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── hospitals/
│   │   │   │   │   │   │   ├── [organizationId]/
│   │   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── notifications/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── partners/
│   │   │   │   │   │   │   ├── [organizationId]/
│   │   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── policy/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── vehicles/
│   │   │   │   │   │   │   ├── [vehicleId]/
│   │   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── analytics/
│   │   │   │   │   │   ├── channels/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── finance/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── operations/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── partners/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── quality/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── reports/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── supply/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── finance/
│   │   │   │   │   │   ├── invoices/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── ledger/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── payments/
│   │   │   │   │   │   │   ├── [bookingId]/
│   │   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── reconciliation/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── reports/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── settlements/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── tariffs/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   ├── tax-and-fees/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── forbidden/
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── screen-map/
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   └── layout.tsx
│   │   │   │   ├── session/
│   │   │   │   │   ├── logout/
│   │   │   │   │   │   └── route.ts
│   │   │   │   │   ├── otp-request/
│   │   │   │   │   │   └── route.ts
│   │   │   │   │   ├── refresh/
│   │   │   │   │   │   └── route.ts
│   │   │   │   │   ├── verify/
│   │   │   │   │   │   └── route.ts
│   │   │   │   │   └── session-routes.test.ts
│   │   │   │   └── layout.tsx
│   │   │   ├── auth/
│   │   │   │   ├── auth-frame.tsx
│   │   │   │   ├── guards.tsx
│   │   │   │   ├── login-flow.tsx
│   │   │   │   ├── permissions.test.ts
│   │   │   │   ├── permissions.ts
│   │   │   │   ├── session-provider.tsx
│   │   │   │   └── use-idle-signout.ts
│   │   │   ├── compliance/
│   │   │   │   ├── crew-detail-screen.tsx
│   │   │   │   ├── crew-screen.tsx
│   │   │   │   ├── dashboard-screen.tsx
│   │   │   │   ├── labels.test.ts
│   │   │   │   ├── labels.ts
│   │   │   │   ├── partner-detail-screen.tsx
│   │   │   │   ├── partners-screen.tsx
│   │   │   │   ├── parts.test.tsx
│   │   │   │   ├── parts.tsx
│   │   │   │   ├── policy-screen.tsx
│   │   │   │   ├── use-debounced.ts
│   │   │   │   ├── vehicle-detail-screen.tsx
│   │   │   │   └── vehicles-screen.tsx
│   │   │   ├── finance/
│   │   │   │   ├── dashboard-screen.tsx
│   │   │   │   ├── invoices-screen.tsx
│   │   │   │   ├── labels.test.ts
│   │   │   │   ├── labels.ts
│   │   │   │   ├── ledger-screen.tsx
│   │   │   │   ├── parts.tsx
│   │   │   │   ├── payment-detail-screen.test.tsx
│   │   │   │   ├── payment-detail-screen.tsx
│   │   │   │   ├── payments-screen.tsx
│   │   │   │   ├── reconciliation-screen.tsx
│   │   │   │   ├── reports-screen.tsx
│   │   │   │   ├── screens.test.tsx
│   │   │   │   ├── settlement-labels.ts
│   │   │   │   ├── settlement-screens.test.tsx
│   │   │   │   ├── settlements-screen.tsx
│   │   │   │   ├── tariffs-screen.tsx
│   │   │   │   └── tax-fees-screen.tsx
│   │   │   ├── operations/
│   │   │   │   ├── audit-complaints.test.tsx
│   │   │   │   ├── audit-screen.tsx
│   │   │   │   ├── configuration-screen.tsx
│   │   │   │   ├── expiry-screen.test.tsx
│   │   │   │   ├── expiry-screen.tsx
│   │   │   │   ├── hospital-detail-screen.tsx
│   │   │   │   ├── hospitals-screen.tsx
│   │   │   │   ├── labels.test.ts
│   │   │   │   ├── labels.ts
│   │   │   │   └── notifications-screen.tsx
│   │   │   ├── screens/
│   │   │   │   ├── guides.test.ts
│   │   │   │   ├── guides.ts
│   │   │   │   ├── registry.test.ts
│   │   │   │   └── registry.ts
│   │   │   ├── server/
│   │   │   │   └── session.ts
│   │   │   └── ui/
│   │   │       ├── empty-row.tsx
│   │   │       ├── error-notice.tsx
│   │   │       ├── form-dialog.tsx
│   │   │       ├── nav.ts
│   │   │       ├── reason-dialog.tsx
│   │   │       ├── screen-frame.tsx
│   │   │       ├── screen-guide.tsx
│   │   │       ├── shell.tsx
│   │   │       ├── tabs.tsx
│   │   │       └── use-resource.ts
│   │   ├── test/
│   │   │   └── setup.ts
│   │   ├── .env.example
│   │   ├── .gitignore
│   │   ├── .prettierignore
│   │   ├── .prettierrc.json
│   │   ├── AGENTS.md
│   │   ├── belnova-admin-console (1).html
│   │   ├── eslint.config.mjs
│   │   ├── next.config.ts
│   │   ├── package-lock.json
│   │   ├── package.json
│   │   ├── playwright.config.ts
│   │   ├── README.md
│   │   ├── tsconfig.json
│   │   └── vitest.config.mts
│   ├── command-centre/
│   │   ├── e2e/
│   │   │   ├── a11y.spec.ts
│   │   │   ├── a11y.ts
│   │   │   ├── auth.spec.ts
│   │   │   ├── backend-api.ts
│   │   │   ├── dispatch.spec.ts
│   │   │   ├── fixtures.ts
│   │   │   ├── fleet-api.ts
│   │   │   ├── helpers.ts
│   │   │   ├── operations.spec.ts
│   │   │   ├── realtime-control.ts
│   │   │   ├── session-lifetime.spec.ts
│   │   │   ├── sessions.spec.ts
│   │   │   └── volume.spec.ts
│   │   ├── scripts/
│   │   │   ├── api-coverage.d.mts
│   │   │   ├── api-coverage.mjs
│   │   │   └── check-api-types.mjs
│   │   ├── src/
│   │   │   ├── api/
│   │   │   │   ├── api-coverage.test.ts
│   │   │   │   ├── client.test.ts
│   │   │   │   ├── client.ts
│   │   │   │   ├── errors.test.ts
│   │   │   │   ├── errors.ts
│   │   │   │   └── schema.d.ts
│   │   │   ├── app/
│   │   │   │   ├── (console)/
│   │   │   │   │   ├── audit/
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── bookings/
│   │   │   │   │   │   └── [id]/
│   │   │   │   │   │       └── page.tsx
│   │   │   │   │   ├── dispatch/
│   │   │   │   │   │   ├── [id]/
│   │   │   │   │   │   │   └── page.tsx
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── escalations/
│   │   │   │   │   │   └── page.tsx
│   │   │   │   │   ├── layout.tsx
│   │   │   │   │   └── page.tsx
│   │   │   │   ├── login/
│   │   │   │   │   └── page.tsx
│   │   │   │   ├── session/
│   │   │   │   │   ├── logout/
│   │   │   │   │   │   └── route.ts
│   │   │   │   │   ├── otp-request/
│   │   │   │   │   │   └── route.ts
│   │   │   │   │   ├── refresh/
│   │   │   │   │   │   └── route.ts
│   │   │   │   │   ├── verify/
│   │   │   │   │   │   └── route.ts
│   │   │   │   │   └── session-routes.test.ts
│   │   │   │   ├── error.tsx
│   │   │   │   └── layout.tsx
│   │   │   ├── auth/
│   │   │   │   ├── guards.tsx
│   │   │   │   ├── login-flow.test.ts
│   │   │   │   ├── login-flow.ts
│   │   │   │   ├── login-form.test.tsx
│   │   │   │   ├── login-form.tsx
│   │   │   │   ├── permissions.test.ts
│   │   │   │   ├── permissions.ts
│   │   │   │   ├── session-provider.test.tsx
│   │   │   │   ├── session-provider.tsx
│   │   │   │   ├── token-store.tabs.test.ts
│   │   │   │   ├── token-store.test.ts
│   │   │   │   └── token-store.ts
│   │   │   ├── dispatch/
│   │   │   │   ├── dispatch-console.test.tsx
│   │   │   │   ├── dispatch-console.tsx
│   │   │   │   ├── dispatch-list.tsx
│   │   │   │   └── use-idempotent-action.ts
│   │   │   ├── live/
│   │   │   │   ├── backoff.test.ts
│   │   │   │   ├── backoff.ts
│   │   │   │   ├── freshness.test.ts
│   │   │   │   ├── freshness.ts
│   │   │   │   ├── live-feed.test.ts
│   │   │   │   ├── live-feed.ts
│   │   │   │   ├── live-provider.tsx
│   │   │   │   ├── use-live-data.test.tsx
│   │   │   │   └── use-live-data.ts
│   │   │   ├── map/
│   │   │   │   └── adapter.tsx
│   │   │   ├── observability/
│   │   │   │   ├── error-reporting.tsx
│   │   │   │   ├── error-tracker.test.ts
│   │   │   │   └── error-tracker.ts
│   │   │   ├── ops/
│   │   │   │   ├── booking-detail.tsx
│   │   │   │   ├── format.ts
│   │   │   │   ├── live-operations.tsx
│   │   │   │   └── screens.test.tsx
│   │   │   ├── server/
│   │   │   │   ├── session.ts
│   │   │   │   ├── single-flight.test.ts
│   │   │   │   └── single-flight.ts
│   │   │   └── ui/
│   │   │       ├── api-error-panel.test.tsx
│   │   │       ├── api-error-panel.tsx
│   │   │       ├── shell.test.tsx
│   │   │       ├── shell.tsx
│   │   │       └── stand-in.tsx
│   │   ├── test/
│   │   │   └── setup.ts
│   │   ├── .env.example
│   │   ├── .gitignore
│   │   ├── .prettierignore
│   │   ├── .prettierrc.json
│   │   ├── AGENTS.md
│   │   ├── eslint.config.mjs
│   │   ├── next.config.ts
│   │   ├── package-lock.json
│   │   ├── package.json
│   │   ├── playwright.config.ts
│   │   ├── README.md
│   │   ├── tsconfig.json
│   │   └── vitest.config.mts
│   ├── fleet-portal/
│   │   └── README.md
│   ├── hospital-portal/
│   │   └── README.md
│   ├── packages/
│   │   ├── ui/
│   │   │   ├── .storybook/
│   │   │   │   ├── main.ts
│   │   │   │   └── preview.ts
│   │   │   ├── src/
│   │   │   │   ├── components/
│   │   │   │   │   ├── AppShell.tsx
│   │   │   │   │   ├── AuthLayout.tsx
│   │   │   │   │   ├── Button.tsx
│   │   │   │   │   ├── Card.tsx
│   │   │   │   │   ├── components.stories.tsx
│   │   │   │   │   ├── components.test.tsx
│   │   │   │   │   ├── console.stories.tsx
│   │   │   │   │   ├── console.test.tsx
│   │   │   │   │   ├── Dialog.tsx
│   │   │   │   │   ├── Icon.tsx
│   │   │   │   │   ├── Notice.tsx
│   │   │   │   │   ├── operations.stories.tsx
│   │   │   │   │   ├── operations.test.tsx
│   │   │   │   │   ├── operations.tsx
│   │   │   │   │   ├── SchematicMap.tsx
│   │   │   │   │   ├── StandIn.tsx
│   │   │   │   │   ├── TextArea.tsx
│   │   │   │   │   ├── TextField.tsx
│   │   │   │   │   ├── theme.test.tsx
│   │   │   │   │   └── ThemeToggle.tsx
│   │   │   │   ├── styles/
│   │   │   │   │   ├── admin/
│   │   │   │   │   │   ├── base.css
│   │   │   │   │   │   ├── components.css
│   │   │   │   │   │   ├── shell.css
│   │   │   │   │   │   └── tokens.css
│   │   │   │   │   ├── admin-theme.css
│   │   │   │   │   └── bellnova.css
│   │   │   │   ├── index.ts
│   │   │   │   └── theme.ts
│   │   │   ├── test/
│   │   │   │   └── setup.ts
│   │   │   ├── .gitignore
│   │   │   ├── .prettierignore
│   │   │   ├── .prettierrc.json
│   │   │   ├── eslint.config.mjs
│   │   │   ├── package-lock.json
│   │   │   ├── package.json
│   │   │   ├── README.md
│   │   │   ├── tsconfig.json
│   │   │   └── vitest.config.mts
│   │   └── web-session/
│   │       ├── src/
│   │       │   ├── client/
│   │       │   │   ├── login-flow.test.ts
│   │       │   │   ├── login-flow.ts
│   │       │   │   ├── session-client.ts
│   │       │   │   ├── token-store.tabs.test.ts
│   │       │   │   ├── token-store.test.ts
│   │       │   │   └── token-store.ts
│   │       │   ├── server/
│   │       │   │   ├── routes.test.ts
│   │       │   │   ├── routes.ts
│   │       │   │   ├── same-origin.ts
│   │       │   │   ├── single-flight.test.ts
│   │       │   │   └── single-flight.ts
│   │       │   ├── index.ts
│   │       │   └── server.ts
│   │       ├── .gitignore
│   │       ├── .prettierignore
│   │       ├── .prettierrc.json
│   │       ├── eslint.config.mjs
│   │       ├── package-lock.json
│   │       ├── package.json
│   │       ├── README.md
│   │       ├── tsconfig.json
│   │       └── vitest.config.mts
│   └── README.md
├── docs/
│   ├── api/
│   │   ├── API_CONVENTIONS.md
│   │   ├── COMPLIANCE_ELIGIBILITY_CONTRACT.md
│   │   ├── GATEWAY_SETTLEMENT_FILE_FORMAT.md
│   │   └── openapi.json
│   ├── architecture/
│   │   ├── BACKEND_MODULES.md
│   │   ├── DATA_FLOW.md
│   │   ├── MONOREPO_STRUCTURE.md
│   │   ├── SECURITY_ARCHITECTURE.md
│   │   ├── SYSTEM_ARCHITECTURE.md
│   │   └── TECHNOLOGY_DECISIONS.md
│   ├── database/
│   │   └── DATABASE.md
│   ├── deployment/
│   │   ├── GO_LIVE_CHECKLIST.md
│   │   ├── README.md
│   │   └── RUNBOOK.md
│   ├── development/
│   │   ├── GIT_WORKFLOW.md
│   │   ├── LOCAL_ONBOARDING_WALKTHROUGH.md
│   │   └── SETUP.md
│   ├── milestones/
│   │   ├── MILESTONE_1_REPORT.md
│   │   ├── MILESTONE_2_PLAN.md
│   │   ├── MILESTONE_3_PLAN.md
│   │   ├── MILESTONE_4_PLAN.md
│   │   ├── MILESTONE_5_PLAN.md
│   │   ├── MILESTONE_6_PLAN.md
│   │   └── MILESTONE_7_PLAN.md
│   ├── phases/
│   │   ├── phase-1-plan.md
│   │   ├── phase-1-report.md
│   │   ├── phase-2-plan.md
│   │   ├── phase-2-report.md
│   │   ├── phase-3-plan.md
│   │   ├── phase-3-report.md
│   │   ├── phase-4-plan.md
│   │   ├── phase-4-report.md
│   │   ├── phase-5-plan.md
│   │   ├── phase-5-report.md
│   │   ├── phase-6-plan.md
│   │   └── phase-6-report.md
│   ├── prompts/
│   │   ├── phase-1.md
│   │   ├── phase-2.md
│   │   ├── phase-3.md
│   │   ├── phase-4.md
│   │   ├── phase-5.md
│   │   └── phase-6.md
│   ├── requirements/
│   │   ├── OPEN_QUESTIONS.md
│   │   ├── README.md
│   │   ├── REQUIREMENTS_ANALYSIS.md
│   │   └── REQUIREMENTS_TRACEABILITY.md
│   ├── roadmap/
│   │   └── belnova-admin-console-roadmap.html
│   ├── security/
│   │   ├── AUTHZ_MATRIX.md
│   │   ├── README.md
│   │   └── RELEASE_SECURITY_REVIEW.md
│   ├── ui-ux-redesign/
│   │   ├── FRONTEND_AUDIT.md
│   │   └── IMPLEMENTATION_TRACKER.md
│   ├── decisions-log.md
│   └── KNOWN_UNRESOLVED_GAPS.md
├── infrastructure/
│   ├── docker/
│   │   ├── postgres/
│   │   │   └── init/
│   │   │       └── 10-create-databases.sh
│   │   ├── .env.example
│   │   └── docker-compose.yml
│   ├── scripts/
│   │   ├── backend-verify.ps1
│   │   ├── backup-restore-drill.ps1
│   │   ├── dev-down.ps1
│   │   ├── dev-up.ps1
│   │   ├── export-openapi.ps1
│   │   └── web-verify.ps1
│   └── README.md
├── .editorconfig
├── .gitattributes
├── .gitignore
├── CLAUDE.md
├── CONTRIBUTING.md
├── README.md
└── teamcontext.md
```
