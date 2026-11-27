# bellnova-mobile

Two Flutter (Dart) applications for Android and iOS. **Not started**: implementation follows
the backend foundation and API contracts.

| App | Folder | Users |
|---|---|---|
| Patient App | [patient-app/](patient-app/) | Patients and their attendants |
| Ambulance Partner App | [partner-app/](partner-app/) | Ambulance drivers and crew |

## Planned approach

- Each app is an independent Flutter project (`flutter create`) with its own `pubspec.yaml`.
- Shared code (API client, models, auth/session handling, design tokens) goes into one Dart
  package under `bellnova-mobile/packages/`, created when the first app starts. API models are
  generated from the backend OpenAPI document.
- **No business logic duplicated from the backend.** The apps display server decisions such
  as fares, eligibility and trip state.
- The Partner App must handle GPS heartbeat, background location, lost connectivity and
  reconnection, always treating the server's trip status as authoritative.
- Tokens are kept in platform secure storage (Keychain / Android Keystore).
