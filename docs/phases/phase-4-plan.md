# Phase 4 plan: Finance core

Branch `phase-4-finance-core`, stacked on `phase-3-compliance-operations`. Prompt: `docs/prompts/phase-4.md`.
Roadmap decisions relied on, all **Accepted** in section 15: D-14 (maker-checker scope), D-16 (tariff versioning),
D-17 (tax per plan, fee per partner), D-18 (webhooks are the source of truth, staff capture only authorised payments),
D-19 (numbering `BN/<FY>/<n>`, printable HTML, no PDF library), D-20 (credit notes, hospital invoices).
Phase 3 gate: P3-01 to P3-11 are all verified (`docs/phases/phase-3-report.md`).

## What exists today (so nothing is rebuilt)

`modules/billing` already has tariff plans (DRAFT, ACTIVE, RETIRED), partner agreements, quotes, adjustments, invoices
(auto-issued at trip completion, number `BN/<FY>/<n>`), payments (cash, bank transfer, gateway webhook, signature-checked
and idempotent per provider event), refunds, an append-only ledger with `splitRevenue`, settlements and reconciliation
(Phase 5). The ledger convention is signed amounts: `CUSTOMER_RECEIVABLE` and `CASH_AND_BANK` are the debit side; revenue,
tax and partner payable are the credit side. A posting balances when the two sides add up to the same amount.
`ActionIdempotencyService` and the `/meta/environment` payment-gateway badge exist. None of the Phase 4 console endpoints
return typed responses yet; Phase 4 adds response DTOs so the web types are generated.

## Decisions I am taking (logged as P4-D1 … in `docs/decisions-log.md`)

| ID | Decision |
| --- | --- |
| P4-D1 | A tariff **version** is the set of plans sharing a `version_label`. The lifecycle (submit, sign-off, publish) is per plan; the F-02 screen applies each step to every plan of the version, one call per plan. |
| P4-D2 | Sign-off records `signoff_reference` and `effective_from` (platform.finance.approve). Publish needs APPROVED and is refused (409) before the effective date, so "effective" and "active" never disagree and plan selection needs no date logic. |
| P4-D3 | Maker-checker on publish: the publisher must differ from the plan's creator when `MAKER_CHECKER_ENABLED` is on (403 with a specific message); off, the audit row says `selfDecided`. Sign-off does not need a second person (the client signs, not staff). |
| P4-D4 | One new known setting, `CANCELLATION_FEE_RULE` (no value, placeholder, OQ-019 #4). Finance settings go through the existing change requests but need `platform.finance.manage` to propose and `platform.finance.approve` to decide, not the config permissions, so Finance staff can use F-03. |
| P4-D5 | Payment states: `AUTHORISED` is added. Webhook `payment.authorised` records an authorised payment (no ledger); `payment.failed` records a `FAILED` payment with a short reason; `payment.succeeded` still posts directly (and captures an authorised payment with the same reference). Net paid still counts only `SUCCEEDED`. |
| P4-D6 | `PaymentGatewayAdapter` (`capture`, `refund`) with `DevelopmentGatewayAdapter` (deterministic references; a reference starting `fail-` fails, for tests). Refused in staging and production like the other development adapters. Capture and refund responses and F-04 label it as a mock. |
| P4-D7 | Capture needs an Idempotency-Key (400 without one) and an AUTHORISED payment (409 otherwise). If the invoice is not issued yet it is issued in the same transaction. One payment, one invoice, one balanced ledger set; a replay returns the stored response with `Idempotent-Replay: true`. |
| P4-D8 | Refund needs an Idempotency-Key and a reason, cannot exceed the refundable amount, calls the gateway only for GATEWAY payments, posts reversing ledger entries and creates one credit note `CN/<FY>/<n>`. Numbers for credit notes and hospital invoices come from a new `document_sequences` table. |
| P4-D9 | Cancellation charge: only for a cancelled booking with no invoice, only when `CANCELLATION_FEE_RULE` has a signed-off value (otherwise 409 with the reason). It creates a MANUAL quote with one line and invoices it; with no partner assigned, all of it is platform revenue. The rule may carry `percentOfEstimateBp`, `fixedPaise`, `taxPercent`; a missing part is zero. |
| P4-D10 | Hospital invoice: draft from ON_CREDIT bookings whose invoice was issued inside the period and that are on no other hospital invoice; lines hold `booking_id` and `invoice_id` only; 409 for an overlapping period of the same hospital. Issue allocates `HI/<FY>/<n>`. Recording the hospital's payment (reference, amount equal to the total) posts one bank-transfer payment per booking, so the ledger and each booking's status stay right. |
| P4-D11 | Ledger adjustment: lines are signed amounts, at least two, one booking optional, balanced by the convention above, reason required. With `MAKER_CHECKER_ENABLED` it is created PENDING and a different person approves or rejects it (two small extra endpoints, E4.36 and E4.37); off, it posts at once. Entries carry `adjustment_id`; nothing is ever updated. |
| P4-D12 | Placeholders: `tariff_plans` and `partner_agreements` get `is_placeholder`. Only the local demo seed sets it; the screens show a "Placeholder values" banner when a shown plan has it. No migration inserts a fare, tax, fee or cancellation value. |
| P4-D13 | F-03 shows per-plan tax, per-partner agreements and the settings (invoice numbering, rounding, cancellation rule) with their OQ references. The reconciliation tile on F-01 is shown only if the existing reconciliation read answers; Phase 5 owns it. |

## Backend, in order

1. **Migration `1796600000000-ExtendFinanceConsole`** (registered in `migrations/index.ts`, reversible):
   tariff status check adds PENDING_SIGNOFF and APPROVED; columns `version_label`, `signoff_reference`,
   `signed_off_by_user_id`, `signed_off_at`, `effective_from`, `is_placeholder`; `partner_agreements.is_placeholder`;
   payments status adds AUTHORISED, `captured_at`, `failure_reason`, `retry_link_sent_at`; `document_sequences`;
   `credit_notes`; `hospital_invoices`, `hospital_invoice_lines` (unique `booking_id`); `ledger_adjustments`;
   `ledger_entries.adjustment_id`; permission `platform.finance.approve` (SUPER_ADMIN, FINANCE); setting row
   `CANCELLATION_FEE_RULE` (no value). The append-only triggers stay. `down()` is safe with data present.
2. **Rules in one place (pure files, unit-tested):** `tariff-rules.ts` (state machine, publish checks),
   `ledger-rules.ts` (sides, balance, debit/credit view), `finance-rules.ts` (payment state derivation, cancellation fee,
   credit-note and refund limits).
3. **Services:** extend `tariffs.service.ts`, `payments.service.ts`, `billing.service.ts` (bill view adds refunds, credit
   notes, ledger, gateway mode); new `finance-console.service.ts` (summary, payments list, settings, invoices, credit notes,
   ledger read), `hospital-invoices.service.ts`, `ledger.service.ts`, `invoice-document.service.ts` (printable HTML, resend),
   `adapters/payment-gateway.adapter.ts` and `development-gateway.adapter.ts`.
4. **Controllers:** `finance-console.controller.ts` for new routes; existing `FinanceController` routes keep their paths
   and gain Swagger response DTOs. Every route has an access decorator; money routes read `Idempotency-Key`.
5. **Notifications:** one new event, `PAYMENT_RETRY_LINK` (variables `reference`, `amount`, no personal data), for the retry
   link. Invoice resend reuses `INVOICE_ISSUED`.
6. **OpenAPI:** export, regenerate types in both web apps, `api:check`.

## Frontend (admin-finance, `@bellnova/ui`, `data-screen-id` on each)

F-01 `/finance`, F-02 `/finance/tariffs`, F-03 `/finance/tax-and-fees`, F-04 `/finance/payments`, F-04.2
`/finance/payments/[bookingId]`, F-05 `/finance/invoices`, F-06 `/finance/ledger`; registry entries `built: true`; sidebar
group "Finance & Settlement" for SUPER_ADMIN and FINANCE; reason dialogs wherever the prototype asks for one; the mock
gateway is labelled. State comes only from API responses.

## Seed

`seed:admin-demo` also runs a finance demo seed (fictional people, placeholder amounts flagged `is_placeholder`): a published
tariff version for three categories, a draft version by Finance A, a partner agreement, and bookings in the states the
screens need (authorised awaiting capture, failed, captured and refundable, on credit for a hospital, one cancelled). It
goes through the same services the console uses (`manualQuote`, `issueInvoice`, payment recording).

## Tests

- Unit: tariff rules, maker-checker, ledger balancing, credit-note numbering, payment state derivation, cancellation fee.
- Backend e2e: `finance-console.e2e-spec.ts` (capture idempotency, retry link, cancellation charge, hospital invoices,
  ledger adjustments, authorisation matrix, schema/no-booking-copy test) and `billing.e2e-spec.ts` extensions (tariff
  lifecycle, refund limits, webhook processed once).
- Playwright: `e2e/finance.spec.ts` (F-01 to F-06 states, placeholder banner, mock label), GP-6 and GP-7 in
  `golden-path.spec.ts`, axe in light and dark for all seven screens.

## Risks

- Capture, refund and the webhook all touch payment rows; the lock order is booking financials, then payment.
- The demo seed must not trigger real-looking notifications (cursor skip, as in the volume seed).
- Phase 5 owns settlement and reconciliation: nothing here changes their behaviour.
- Roadmap list says E4.17 "502 gateway": a gateway failure leaves the payment AUTHORISED and the key reusable.

## Out of scope

Settlement and reconciliation (Phase 5), Patient App payment screens, choosing a gateway, GST rules, a PDF library.
