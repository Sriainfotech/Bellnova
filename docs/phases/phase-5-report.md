# Phase 5 report: Settlement and reconciliation

Branch `phase-5-settlement-reconciliation`, stacked on `phase-4-finance-core` (Phase 4 was committed and pushed first, at the owner's choice).
Date of the verification runs: 2026-12-05. Nothing in Phase 5 is committed or pushed; Phase 6 is not started.

## Scope delivered vs planned

| Planned | Delivered |
|---|---|
| F-07 settlements | Built (`/finance/settlements`): cycle list, open a cycle, calculate, batches with hold, release and adjust, approve the cycle, send the payout (mock bank labelled), partner statement preview |
| F-08 reconciliation | Built (`/finance/reconciliation`): books summary, gateway file import, import history, exceptions with a resolve dialog |
| F-09 reports | Built (`/finance/reports`): four reports for a period, shown on screen or downloaded as CSV |
| E5.01 to E5.18 | All built (roadmap rows set to Built) |
| (not planned) E5.19, E5.20 | `GET /finance/reconciliation/imports` (import history) and `GET /finance/settlement-cycles/:id` (cycle detail), so F-08 and F-07 can work |
| Migration | `1796700000000-CreateSettlementCyclesAndReconciliation` (registered; `down()` covered by the infrastructure revert test) |
| Adapters | `BankPayoutAdapter` + development mock (`PAYOUT_PROVIDER=none|test`, `test` refused in staging and production); `GatewaySettlementFileAdapter` (generic CSV, `docs/api/GATEWAY_SETTLEMENT_FILE_FORMAT.md`) |
| Seed | the finance demo seed (run by `seed:admin-demo`) adds a second captured payment with deterministic references; `npm run test-support:demo-gateway-file` writes a sample gateway file (match, amount mismatch, failed payment, unknown reference); local databases only |
| No new dependency | CSV is read and written by small local code; the file travels as JSON text |

## Acceptance

Ticks in the roadmap are only where evidence exists. **P5-10 is not ticked** (see below).

| Criterion | Evidence |
|---|---|
| P5-01 cycle lifecycle, calculate idempotent | `settlement-cycles.e2e-spec.ts` (open, validation, overlap 409, calculate twice creates nothing twice, skipped partners listed); `settlement-rules.spec.ts` (state machine) |
| P5-02 suspended held automatically; hold, release, adjust need a reason | e2e: suspended partner's batch is held by calculate; hold, release and adjustment refused (400) without a reason and audited with it |
| P5-03 key required, replay acts once, calculator cannot approve | e2e: approve and paid without a key 400; replay answers `Idempotent-Replay: true` and acts once; with `MAKER_CHECKER_ENABLED` the calculator is refused (403). Browser GP-8: Finance A prepares and cannot approve, Finance B approves and pays |
| P5-04 paid via the adapter, mock labelled, ledger closed | e2e: bank failure answers 502 and changes nothing; payout posts `SETTLEMENT_PAYOUT` entries and the partner payable falls by the payout; `not_configured` answers 409. Browser asserts "Mock bank payout (development)" |
| P5-05 E5.12 additive, read-only, scoped | `billing.e2e-spec.ts` and `settlement-cycles.e2e-spec.ts`: old keys still present with the same meaning, new keys added; a Fleet Owner reads only its own statement; a suspended organisation's members get 403 |
| P5-06 reconciliation | `reconciliation.e2e-spec.ts`: same file twice 409; matches; mismatch, not-captured and unknown-reference exceptions; resolve needs action and reason; `ADJUST_LEDGER` goes through the ledger adjustment (maker-checker applies). Browser GP-9: import, same file refused in words, three exceptions resolved, zero open |
| P5-07 reports | `finance-reports.e2e-spec.ts` (JSON and CSV, RFC 4180, formula guard, range limit, each generation audited); `csv.spec.ts` |
| P5-08 authorisation matrix | e2e authz blocks in each of the three new suites (roles without finance access get 403 on every endpoint, 401 without a token) |
| P5-09 GP-8, GP-9, axe | `e2e/settlement.spec.ts` (GP-8, the overlap refusal, GP-9, F-09 report and CSV download, axe in light and dark for the populated F-07, F-08, F-09 and the resolve dialog); final full Playwright run 68 passed |
| P5-10 every privileged action audited with a reason | **Not met as worded.** Audit query below |

### P5-10: audit query

Run on the browser-test database after the final full Playwright run (`bellnova_p5pw3_test`):

```
 action                          | rows | with_reason | without
 finance.report_generated        |    4 |           0 |       4
 ledger.adjustment_posted        |    2 |           2 |       0
 ledger.adjustment_proposed      |    2 |           2 |       0
 recon.exception_resolved        |    3 |           3 |       0
 recon.imported                  |    1 |           0 |       1
 settlement.adjusted             |    1 |           1 |       0
 settlement.approved             |    1 |           0 |       1
 settlement.created              |    1 |           0 |       1
 settlement.held                 |    1 |           1 |       0
 settlement.paid                 |    1 |           0 |       1
 settlement.released             |    1 |           1 |       0
 settlement_cycle.approved       |    1 |           0 |       1
 settlement_cycle.calculated     |    1 |           0 |       1
 settlement_cycle.opened         |    1 |           0 |       1
 settlement_cycle.paid           |    1 |           0 |       1
```

Reasons are required for hold, release, adjustment, exception resolution and ledger adjustment. Opening, calculating, creating a batch,
approving, paying, importing a gateway file and generating a report (a read) are audited with the actor and the facts (period, file hash, amounts) but carry no reason:
the approve and paid note is optional (P5-D6) and the UI does not ask for one. The owner chooses how far to go (P5-D16): a reason on approve
and paid only, on every action, or accept the current record for open, calculate and import.

## Measured test counts (real runs, this machine)

| Suite | Result |
|---|---|
| Backend `npm test` (unit) | 30 suites, **369 passed** |
| Backend `npm run test:e2e` (fresh DB `bellnova_p5full2_test`, after the last backend change) | 19 suites, **427 passed** |
| Backend `format:check`, `lint`, `typecheck`, `build` | clean |
| `admin-finance` vitest | 12 files, **108 passed** |
| `admin-finance` `format:check`, `lint`, `typecheck`, `api:check`, `build` | clean |
| `packages/ui` `format:check`, `lint`, `typecheck`, vitest | clean (it has no build script) |
| `command-centre` `format:check`, `lint`, `typecheck`, `api:check`, vitest | clean, 20 files, **133 passed** |
| Playwright, first full run (fresh DB `bellnova_p5pw_test`) | 65 passed, 1 failed (GP-9), 2 did not run |
| Playwright, second full run (fresh DB `bellnova_p5pw2_test`, after the fix) | 66 passed, 1 failed (F-09: the test asked for a six-year period and the backend rightly refused more than 366 days), 1 did not run |
| Playwright, third full run (fresh DB `bellnova_p5pw3_test`, after fixing that test, the last edit) | **68 passed, 0 failed** (3.6 minutes) |

The first backend e2e run on a fresh database had 426 of 427 passing; the failures that remained were caused by suites sharing one
database (a revenue baseline, batch counts) and were fixed by asserting on own fixtures or a before/after delta.

## Security checks

- Every Phase 5 endpoint is gated by `platform.finance.read`, `manage` or `approve` on the server; the matrix tests hit each as a role without them (403) and without a token (401).
- Four-eyes: the approver differs from the calculator and batch creator when `MAKER_CHECKER_ENABLED` (403, specific message); off, the audit row says `selfDecided`.
- Money is integer paise; approve and paid need `Idempotency-Key`; replays act once. Payout cannot be zero or negative.
- The ledger stays append-only: adjustments and payouts are new entries, posted at approval and payment; the reconciliation read still shows debit side equal to credit side.
- The mock bank and `PAYOUT_PROVIDER=test` are refused in staging and production; the UI says "Mock bank payout (development)".
- Gateway file: 1 MB and 5,000 row limits, row errors name their line, dates must be real calendar days, content is stored only as its SHA-256 plus the exceptions it produced.
- CSV exports guard against spreadsheet formulas (a text cell starting `=`, `+`, `-`, `@`, tab or CR gets a leading `'`), and every report generation is audited.
- Audit metadata uses no keys that look like secrets or personal data. I did not run a dedicated scan of new responses for contact details; the Phase 5 screens render organisation names, references and amounts only.

## Decisions taken / still open

Taken: P5-D1 to P5-D15 in `docs/decisions-log.md`. Open:
- **P5-D16** which actions need a reason (above). Recorded as gap G-01 in `docs/KNOWN_UNRESOLVED_GAPS.md`; the owner chose to tackle it later.
- A refund still does not reverse platform revenue or partner payable (OQ-019, from Phase 4).
- The roadmap says E5.14 takes a multipart upload; it takes JSON `{fileName, content}` (P5-D9).
- "Record gateway charge as expense" and "Refund unknown payment" from the prototype are not offered (P5-D10): they need an accounting and a refund decision.
- No payout cycle, payout date or bank details exist as business values; the finance person types the cycle dates, and partner bank details are out of scope (M2-D4).
- Users in the seed and tests have no `display_name`, so "calculated by" names can be null in responses.

## Deviations from the plan and earlier-phase fixes

- E5.08 and E5.10 now require an `Idempotency-Key`; the existing e2e calls were updated.
- A held batch keeps status DRAFT; it is not a separate status.
- GP-8 and GP-9 live in `settlement.spec.ts`, not `golden-path.spec.ts`, for run-order independence (as GP-6 and GP-7 did).
- The first Playwright run found a real UI bug (a second run found a wrong date range in my own F-09 test, not a product bug): after an import the file box still showed the old file, so choosing the same file again did nothing and the button stayed disabled. The input is now emptied after a successful import, with a unit test.
- An impossible date such as `2026-02-30` reached the database and answered 500; cycle dates, report periods and gateway-file dates are now checked as real calendar days (400).
- `access.spec.ts`: the Screen map now expects F-07 "Available".
- The roadmap's manual test script names `bellnova-backend/test/fixtures/gateway-settlement-sample.csv`; the file is generated instead by `npm run test-support:demo-gateway-file`, because it depends on the seeded payment references.
- A process I did not start was already listening on port 3000, so this time I ran my own backend on 3100 and web on 3103 (`E2E_API_URL`, `E2E_BASE_URL`) and left that process alone.

## Rollback notes

- The migration's `down()` removes the new tables and columns and deletes idempotency rows that have no booking and makes `idempotent_actions.booking_id` required again; it runs with data present (infrastructure revert test).
- Ledger entries posted by approved adjustments and by payouts stay if code is rolled back; older code reads them as ordinary entries.
- The seeds are re-runnable and fictional; never run them against staging or production.

## What the next phase (6) needs

- The reconciliation tile on F-01 and the settlement cycle states are now real; Phase 6 should read them, not recompute.
- Decide P5-D16, then (if chosen) add the reason requirement before Phase 6 builds on these actions.
- Test setup: `CLAUDE.md` gotchas (fresh `*_test` database per Playwright run, `PAYOUT_PROVIDER=test` and `DEV_OTP_CODE` set in the shell, `NEXT_PUBLIC_API_BASE_URL` fixed at web build time).
