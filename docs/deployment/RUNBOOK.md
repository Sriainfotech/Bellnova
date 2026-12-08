# BELNOVA operations runbook

For the person on call. It describes what exists today. Where a value depends on a client decision
([OQ-005](../requirements/OPEN_QUESTIONS.md) hosting, [OQ-006](../requirements/OPEN_QUESTIONS.md) retention) it says
**not decided** instead of guessing one. Nothing here is a client-signed service level.

Status of the platform: **not deployable to production yet.** The backend refuses to start in `staging` or
`production` while only development adapters exist (see [Go-live checklist](GO_LIVE_CHECKLIST.md)).

## 1. What runs

| Part                | What it is                                                | Health                                              |
| ------------------- | --------------------------------------------------------- | --------------------------------------------------- |
| `bellnova-backend`  | NestJS API and Socket.IO, one process per instance        | `GET /api/health/live`, `GET /api/health/ready`     |
| PostgreSQL 17       | Primary data, PostGIS. Migrations only, never `synchronize` | `ready` fails when it cannot reach the database     |
| Redis               | Real-time fan-out, rate limits                             | `ready` reports it                                  |
| S3-compatible store | Compliance document files                                  | `ready` reports it                                  |
| `admin-finance`     | Next.js console. The only server code is four `/session/*` token routes | Page loads; `/login` answers 200 |

Route traffic only after `ready` returns 200. Restart an instance whose `live` fails.

## 2. Release and rollback

1. `npm ci && npm run build` in `bellnova-backend`.
2. `npm run migration:run:dist` against the target database, as its own step before traffic moves, then
   `node dist/database/check-migrations.js`. It exits 1 while a migration is pending: use it as the gate.
3. Start `node dist/main.js`. Wait for `ready`.
4. Build the web app **with the API address it will use** (`NEXT_PUBLIC_API_BASE_URL` is inlined at build time).

**Rollback.** Stop sending traffic to the new version, start the previous build. If the release added a migration, the
previous build still works with it unless the release notes say otherwise (migrations here only add). Reverting a
migration (`npm run migration:revert`, one step at a time) is a last resort and loses what the step created. The two
analytics tables are derived data: dropping them loses nothing that cannot be rebuilt with the backfill (section 4);
saved views are the only thing in them a person typed.

## 3. Settings that must be right

| Setting                                                | Production value                            | Why                                                                 |
| ------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------- |
| `NODE_ENV`                                             | `production`                                | Turns on every refusal below                                        |
| `MFA_ENFORCED`                                         | `true` (needs `MFA_ENCRYPTION_KEY`)         | Privileged staff must use a second factor (OQ-007)                  |
| `MAKER_CHECKER_ENABLED`                                | `true`                                      | A second person approves money and configuration changes            |
| `DATABASE_SSL`, `LOG_FORMAT`                           | `true`, `json`                              | Required in staging and production                                  |
| `SWAGGER_ENABLED`                                      | unset                                       | The API document is off unless asked for                            |
| `OTP_PROVIDER`, `PAYMENT_PROVIDER`, `PAYOUT_PROVIDER`, `NOTIFICATIONS_*_PROVIDER` | a real adapter | The development ones (`development`, `test`) are refused in staging and production. **No real adapter exists yet.** |
| `DEV_OTP_CODE`                                         | unset                                       | Refused in production                                               |
| `ANALYTICS_ROLLUP_INTERVAL_MINUTES`                    | `60` (0 turns the timer off)                | How often the daily rollup looks for days to summarise              |

Secrets come from the platform's secret manager as environment variables. They are never in git; `.env.example`
holds names only.

## 4. Scheduled jobs and the analytics rollup

Jobs run through `JobRunner`: a session advisory lock, so only one instance runs a job at a time, and a row in
`job_runs` (`job_key`, `started_at`, `finished_at`, `outcome`, `trigger`, `summary`). A second instance that finds the
lock taken records `SKIPPED`: that is normal, not a fault.

| `job_key`               | What it does                                             | If it stops                                                         |
| ----------------------- | -------------------------------------------------------- | ------------------------------------------------------------------- |
| `compliance.expiry-sweep` | Marks expiring and expired documents, sends reminders  | Reminders and automatic lapses are late                             |
| `analytics.daily-rollup`  | Summarises finished IST days into `analytics_daily_metrics` | Nothing breaks: days not yet summarised are worked out live, slower, and the screens say so |

Check the last runs:

```sql
SELECT job_key, outcome, trigger, started_at, finished_at, summary
  FROM job_runs ORDER BY started_at DESC LIMIT 20;
```

**Analytics are late or look wrong.** The screens list the days they worked out live. To summarise past days again
(safe to repeat: a day is replaced in one transaction and gives the same numbers every time):

```
npm run analytics:backfill -- --from=2026-10-01            # through yesterday
npm run analytics:backfill -- --from=2026-10-01 --to=2026-10-31
```

**Before go-live, and after loading old history, run the backfill from the first booking date.** The timer only looks
at the last 7 days, so an older gap stays live. Live days are correct but slow: on a test database with about 330
bookings a day, 90-day views with nothing summarised took between 0.7 and 1.7 s (the budget is 800 ms), against
under 160 ms for five of the seven views once summarised (Phase 6 report, "Performance"). **Two views stay slow even
when summarised:** the overview and supply views include a live count of eligible vehicles, which checks every vehicle
(known gap G-18). On the test machine they measured about 0.4 to 1.0 s, and the vehicle list in Compliance measured
about 0.26 to 0.4 s. If the fleet grows, expect these to grow with it. Postgres `jit` made it worse in the same test
(see the report); that setting is the hosting owner's decision.

Days are Indian Standard Time days. Only complete days are summarised; today is always live. A median over several
days is the sample-weighted median of the daily medians, as the figure's own definition says.

## 5. Backups and restore

**Not decided:** how often backups are taken, how long they are kept, where they are stored, and the recovery point and
recovery time the client wants. These depend on hosting ([OQ-005](../requirements/OPEN_QUESTIONS.md)) and retention
([OQ-006](../requirements/OPEN_QUESTIONS.md)). Do not state numbers to anyone until they are agreed.

What exists is a **drill** that proves a dump can be restored and the copy works:

```powershell
.\infrastructure\scripts\backup-restore-drill.ps1 -Source <local database name>
```

It dumps the source (read only), restores into `<name>_drill`, compares row counts, checks that no migration is
pending, starts the backend on the copy, signs in as a demo user, requires the **audit hash chain** to verify, and reads
an analytics view. Last measured run: see the Phase 6 report. Run it again on the real database, from a real backup,
before go-live and after any change of hosting.

## 6. When something is wrong

| Symptom                                           | Look at                                                                 | Do                                                                                   |
| ------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `ready` fails                                     | Database, Redis, object store reachability                               | Fix the dependency; do not restart in a loop                                         |
| A staff member cannot sign in                     | `AU-03` recovery requests in Users & access (A-08)                       | A Super Admin reviews it, with a reason; two-step is reset by a second person        |
| Doubt that audit records were altered             | `GET /api/v1/audit-logs/integrity` (`valid`, `checked`, `firstInvalidSequence`) | Treat `valid: false` as a security incident; keep the database as it is             |
| A payout or capture failed                        | The 502 on that action: the record is unchanged                          | Retry with the **same** `Idempotency-Key`; a replay answers `Idempotent-Replay: true` |
| A CSV or report is questioned                     | Audit log: `analytics.exported`, `finance.report_generated`              | The entry shows who, which view, which period                                        |
| A migration is pending on start                   | `node dist/database/check-migrations.js` exits 1                         | Run the migration step (section 2) before sending traffic                            |

Audit entries are append-only and hash-chained. Never edit or delete them to "fix" a record.

## 7. What is deliberately not here

- No monitoring, alerting or log shipping is set up: it follows the hosting decision (OQ-005).
- No on-call rota, escalation contacts or service levels: the client has not provided them.
- No real SMS, payment gateway, bank payout or email provider is connected. Each sits behind an adapter with a
  development mock that is labelled as a mock in the screens and refused in staging and production.
