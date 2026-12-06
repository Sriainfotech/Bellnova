# Phase 5 plan: Settlement & reconciliation

Branch `phase-5-settlement-reconciliation`, stacked on `phase-4-finance-core`. Prompt: `docs/prompts/phase-5.md`.
Decisions relied on (all **Accepted** in roadmap section 15, checked 2026-12-04): D-14 maker-checker scope,
D-21 settlement cycles over per-partner batches, D-22 generic CSV behind `GatewaySettlementFileAdapter`.
Phase 4 report: all twelve criteria evidenced. No new dependency (CSV is parsed and written by small local code,
the file travels as JSON text, so no multipart library is needed).

## What exists and is reused

`SettlementsService` (`createBatch`, `approve`, `markPaid`, `statement`, `reconciliation`), `settlement_batches`,
`settlement_items` (a ledger entry belongs to one batch), `LedgerEntry`, `ActionIdempotencyService`, the maker-checker
flag, `AuditService`, the Phase 4 gateway-adapter pattern, `LedgerService.create` (balanced adjustments), and the
admin-finance screen kit (`finance/parts.tsx`, `labels.ts`).

## Design (and the decisions logged as P5-D1 …)

| ID | Decision |
|---|---|
| P5-D1 | `idempotent_actions.booking_id` becomes nullable and gets `subject_id` (uuid, nullable), so cycle and batch actions use the same table and service. `IdempotentRun.bookingId` becomes optional and `subjectId` is added; existing callers are unchanged (their request hash is unchanged). |
| P5-D2 | A cycle is opened by finance with `periodStart`, `periodEnd` (not in the future) and `payoutDate` (not before `periodEnd`). No default period or payout date exists anywhere (rule 3). Status `OPEN → CALCULATED → APPROVED → PAID`, one pure state machine in `settlement-rules.ts`. |
| P5-D3 | **Calculate** is allowed in OPEN and CALCULATED and is idempotent: it creates a DRAFT batch (through `SettlementsService.createBatch`, with `cutoffDate = periodEnd` and the cycle id) only for fleet partners that have an active agreement, no batch in this cycle yet, and something due; the rest are listed as `skipped` with a reason. Running it twice creates nothing twice. A partner whose organisation status is SUSPENDED gets its batch **held automatically** (`hold_reason` says why). |
| P5-D4 | **Adjustments** are signed non-zero amounts on a DRAFT batch, with a reason. They are posted as new ledger entries **when the batch is approved** (`PARTNER_PAYABLE` ± on the partner, `PLATFORM_REVENUE` ∓, type `SETTLEMENT_ADJUSTMENT`), and those entries are linked in `settlement_items` so the statement does not list them as unsettled. The payout is `total_payable_paise + adjustment_paise` and must stay above zero (409 otherwise). |
| P5-D5 | **Hold/release** needs a reason. A held batch is skipped by cycle approve and cycle paid and refused by the per-batch approve and paid (409). Held batches keep status DRAFT and can be released and handled one by one after the cycle moved on. |
| P5-D6 | **Approve** (cycle E5.07 and batch E5.08) needs an `Idempotency-Key`. With `MAKER_CHECKER_ENABLED` the approver must differ from the person who calculated / created the batches (403 with a specific message); off, the audit row says `selfDecided`. A cycle approve needs at least one non-held batch. Approve and paid take an optional note stored as the audit reason; hold, release, adjustment and exception resolution require a reason (400 without). |
| P5-D7 | **Paid** (cycle E5.09) needs an `Idempotency-Key`, sends one payout file through `BankPayoutAdapter` (development adapter = mock, labelled in the UI, refused in staging/production through a new `PAYOUT_PROVIDER` setting: `none` or `test`), records the bank reference on the cycle and on each batch, and closes each partner payable with new ledger entries (`PARTNER_PAYABLE` −, `CASH_AND_BANK` −, type `SETTLEMENT_PAYOUT`, amount = payout). An adapter failure answers 502 and changes nothing. The single-batch `paid` (E5.10) keeps the typed bank reference (finance paid outside the adapter) and gains the key. |
| P5-D8 | E5.12 stays additive: every old field keeps its name and meaning; batches gain `cycleId`, `held`, `holdReason`, `adjustmentPaise`, `payoutPaise`; the response gains `cycles[]` and `adjustments[]`. A snapshot test of the old fields guards it. E5.11 returns the same body. |
| P5-D9 | Gateway file (D-22): CSV with a header `provider_reference,amount_paise,settled_on`; documented in `docs/api/GATEWAY_SETTLEMENT_FILE_FORMAT.md`; at most 5,000 rows and 1 MB; RFC 4180 quoting; a row error names its line (400). The browser reads the file as text and sends `{fileName, content}`; the server stores the SHA-256 of the content (unique: the same file twice is 409). |
| P5-D10 | Matching: a row matches a payment with the same `provider_reference` and the same amount that has `SUCCEEDED`. Exception kinds: `UNKNOWN_REFERENCE` (no such payment), `AMOUNT_MISMATCH` (same reference, other amount), `NOT_CAPTURED` (payment exists but is not SUCCEEDED). The booking id is stored when known. Resolution actions: for mismatch / not captured `DISPUTE_WITH_GATEWAY`, `ADJUST_LEDGER` (finance gives balanced lines; goes through `LedgerService.create`, so maker-checker applies and the exception stores the adjustment id), `ACKNOWLEDGE`; for unknown reference `LINK_TO_BOOKING` (booking reference or id), `ESCALATE_TO_GATEWAY`, `ACKNOWLEDGE`. Action and reason are required; any money effect is new ledger rows only. **Not offered:** the prototype's "Record gateway charge as expense" (no expense account exists; needs an accounting decision) and "Refund unknown payment" (moves money outside a booking). Both go to the open decisions. |
| P5-D11 | Reports (prototype F-09): `gst` (tax by invoice for a period), `revenue-by-category`, `partner-payables`, `payment-failures`. `GET /finance/reports/:key?from&to&format=json|csv`. CSV is RFC 4180 (CRLF, quote when needed) with a formula guard (a text cell starting `= + - @`, tab or CR gets a leading `'`; numbers are not touched). Every export writes an audit row (key, period, format, row count, actor). Money columns are integer paise. |
| P5-D12 | Added to the catalogue: `GET /finance/reconciliation/imports` (E5.19, import history for F-08). E5.08 and E5.10 now require an `Idempotency-Key` (existing e2e calls updated). |

## Ordered steps

1. **Migration** `1796700000000-CreateSettlementCyclesAndReconciliation` (registered in `migrations/index.ts`): the tables in the prompt plus `recon_exceptions.resolution_adjustment_id`, `settlement_batches` columns, `idempotent_actions` change; `down()` works with data. No value is inserted.
2. **Entities** in `billing.entities.ts` (or a new `settlement.entities.ts`, registered in `billing.module.ts`).
3. **Rules**: `settlement-rules.ts` (+ spec): cycle state machine, who may approve, what a hold excludes, payout arithmetic; `csv.ts` (+ spec): writer with guard and the gateway-file parser.
4. **Adapters**: `adapters/bank-payout.adapter.ts` (port, `DevelopmentBankPayoutAdapter`, `GatewayError`-style `PayoutError`), `PAYOUT_PROVIDER` in `env.validation.ts` (+ staging/production refusal), `.env.example`.
5. **Services**: extend `settlements.service.ts` (cycle id on batches, hold, adjustments, key, four-eyes, statement fields); new `settlement-cycles.service.ts`, `reconciliation.service.ts`, `finance-reports.service.ts`.
6. **Controllers** (all with `@RequirePlatformPermission` or the org permission, Swagger request and response DTOs, documented errors): new `settlement-cycles.controller.ts`, `reconciliation.controller.ts`, `finance-reports.controller.ts`; extend `billing.controller.ts` for E5.05, E5.06, E5.08, E5.10 and E5.12; DTOs in `dto/settlement.dto.ts`, `dto/reconciliation.dto.ts`, `dto/reports.dto.ts` (unique class names: Swagger names are global).
7. **Tests (backend)**: unit specs above; e2e `settlement-cycles.e2e-spec.ts`, `reconciliation.e2e-spec.ts`, `finance-reports.e2e-spec.ts`; E5.12 superset snapshot and Fleet Owner scoping in `billing.e2e-spec.ts`; update the existing settlement calls for the key.
8. **Seed**: `seed-finance-demo.ts` gets the settlement scenario (a gateway file for the seeded payments with one mismatch and one unknown reference, documented in the seed output) using the existing flagged placeholder agreement; nothing else.
9. **Contract**: build, export `docs/api/openapi.json`, `npm run api:generate` in both web apps, `api:check`.
10. **Web** (`admin-finance/src/finance/`): `settlements-screen.tsx` (F-07: cycle list and stepper, open-cycle form, calculate, lines with hold/adjust, approve, paid with mock-bank label, partner statement preview), `reconciliation-screen.tsx` (F-08: summary from E5.13, import form that reads a CSV file, import history, exceptions with resolve dialog), `reports-screen.tsx` (F-09: report list, period, preview, CSV download); pages under `app/(console)/finance/{settlements,reconciliation,reports}`; registry `built: true`; labels; vitest tests.
11. **Browser**: `e2e/settlement.spec.ts` with GP-8 and GP-9 (the roadmap names `golden-path.spec.ts`; they live here for run-order independence, as GP-6/GP-7 did), axe light and dark for F-07, F-08, F-09 and their dialogs.
12. **Finish** exactly as section 12 of the prompt; roadmap rows (E5.01 to E5.19), SCREENS paths, `ACCEPTANCE_DONE` only with evidence; `docs/phases/phase-5-report.md`; `CLAUDE.md` for Phase 6; decisions appended to `docs/decisions-log.md`. No commit unless asked; Phase 6 not started.

## Risks

- **Existing callers of E5.08/E5.10** lose their no-key behaviour (intended; tests updated, noted in the report).
- **Seed and e2e state:** each full Playwright run needs a fresh `*_test` database (the scenarios are consumed).
- **Jest e2e order:** suites share one database; new suites create their own partners/entries or clean up what they touch.
- **Ledger convention:** adjustments and payouts must keep "debit side = credit side" (checked by the reconciliation endpoint and by tests).
- **Large single turn:** the work is long; I will keep each layer verified (typecheck, unit, e2e) before the next.

## Out of scope (as in the prompt)

Fleet Portal statement screen, real bank or gateway, partner bank details (M2-D4), Command Centre, mobile.
