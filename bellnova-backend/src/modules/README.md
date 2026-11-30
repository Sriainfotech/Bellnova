# Domain modules

Each business domain lives in its own folder and exposes a Nest module plus a small public
service API. Module rules: [docs/architecture/BACKEND_MODULES.md](../../../docs/architecture/BACKEND_MODULES.md).

| Module            | Owns                                                                                                                                                                                                                 | Depends on                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `users/`          | `users`                                                                                                                                                                                                              | —                          |
| `roles/`          | `roles`, `permissions`, `role_permissions`                                                                                                                                                                           | —                          |
| `audit/`          | `audit_logs`                                                                                                                                                                                                         | —                          |
| `organizations/`  | `organizations`, `organization_memberships`, `membership_roles`                                                                                                                                                      | users, roles, audit        |
| `auth/`           | `otp_challenges`, `auth_sessions`                                                                                                                                                                                    | users, audit               |
| `access-control/` | — (read model over memberships/roles)                                                                                                                                                                                | audit                      |
| `account/`        | —                                                                                                                                                                                                                    | users, organizations       |
| `fleet/`          | `service_categories`, `document_types`, `equipment_items`, `service_category_equipment`, `partner_profiles`, `vehicles`, `vehicle_equipment`, `crew_compliance`, `compliance_documents`, `compliance_document_files` | audit (+ storage)          |
| `dispatch/`       | `bookings`, `booking_patient_details`, `booking_status_history`, `cancellation_reasons`, `vehicle_availability`, `dispatch_offers`, `trip_locations`                                                                 | fleet (eligibility), audit |

Every controller route must declare an access policy (`@Public`, `@Authenticated`,
`@RequireOrganizationPermission`, `@RequirePlatformPermission`); routes without one are
rejected. See docs/architecture/SECURITY_ARCHITECTURE.md.
