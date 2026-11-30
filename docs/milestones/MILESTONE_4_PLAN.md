# Milestone 4 — Fares, Billing, Payments Recording and Partner Ledgers

| Item | Value |
|---|---|
| Branch | `feature/backend-m4-fares-ledgers` (stacked on Milestone 3) |
| Started | 2026-11-30 |
| Goal | Configurable fares (estimate before booking, final bill after the trip), invoices, payment recording, an immutable money ledger and partner settlements (FTS §3.7, §6; DRD §3.4, §7) |
| Out of scope | A real payment gateway (interface and webhook framework only), refund *policy* (refunds are manual and authorised), credit notes after invoicing, outstation/return trips, city-specific tariffs, coupons, GST e-invoicing |

## 1. Decisions (project lead, 2026-11-30)

| ID | Decision |
|---|---|
| M4-D1 | **Scope:** tariff engine, estimates, versioned quotes, final bill with authorised adjustments, invoices, cash and hospital-credit payments, trip ledger, partner ledger, settlement batches. Gateway **interface + webhook verification** only; no gateway connected. |
| M4-D2 | **Fare formula:** standard order, all values configurable (§2). Recorded as **OQ-020** for client sign-off. |
| M4-D3 | **Estimate distance:** straight-line distance × configurable road factor, labelled as an estimate. The **final bill uses the GPS distance** recorded during the trip. |
| M4-D4 | **Platform fee:** per partner agreement, a percentage and/or a fixed amount per trip. Tolls and parking pass through to the partner. |

**Nothing is hard-coded or pre-filled.** No tariff, fee, tax rate, settlement cycle or refund rule
ships with the system. Finance enters every value, and every change is audited. If no tariff
is configured, the booking shows "quote required".

## 2. Fare formula (M4-D2, OQ-020)

All amounts are integer **paise**, in INR.

```text
billable_km    = max(0, distance_km − included_km)
billable_wait  = max(0, waiting_min − waiting_free_min)
core           = (base_fare + billable_km × per_km + billable_wait × per_wait_min) × category_multiplier
crew_equipment = crew/equipment charge of the plan
night          = (core + crew_equipment) × night_surcharge_% if the trip starts inside the night window
adjustments    = approved additional charges, discounts and corrections (taxable)
taxable        = core + crew_equipment + night + adjustments
tax            = taxable × tax_%
pass_through   = approved tolls + parking (at actuals, not taxed)
total          = taxable + tax + pass_through, rounded to the nearest rupee (a ROUNDING line shows the difference)
```

- Each line is rounded half-up to the paisa. The total is rounded to the rupee.
- **Waiting time** is measured from `ARRIVED` to `ON_TRIP`.
- **Night** is decided by the `ON_TRIP` time in `COMPLIANCE_TIMEZONE`. The night window may
  cross midnight.
- **Distance:**
  - *Estimate:* straight line × `road_factor` of the plan.
  - *Final:* the GPS path recorded between `ON_TRIP` and `AT_DESTINATION`. If fewer than two
    fixes exist, the estimate distance is used and the quote is flagged `distance_source =
    ESTIMATED` for finance review.
- **Plan selection:**
  1. the hospital's **contract plan** (replaces the standard tariff);
  2. otherwise a channel-specific standard plan;
  3. otherwise the generic standard plan for the service category.

  Only `ACTIVE` plans are used. Active plans can't be edited; a change means publishing a new
  version.
- **Manual quotation** (FTS §6): finance can set the final bill explicitly, with a mandatory
  reason.

## 3. Quotes, adjustments and invoices

- **Quotes are versioned and immutable** (DRD §7 "quote versioning"). An `ESTIMATE` is
  recorded at booking time and shown to the requester. `FINAL` versions are created at
  completion and after every approved adjustment.
- **Adjustments** (FTS §6 "attributable to a rule or authorised adjustment"):

  | Type | Proposed by | Becomes effective |
  |---|---|---|
  | Toll, parking | Assigned crew, during or right after the trip | Immediately (pass-through at actuals; visible on the bill) |
  | Additional charge | Assigned crew | **Only after the requester approves** (DRD §3.4 customer approval of material changes) |
  | Discount, correction | Finance, with a reason | Immediately |

  Adjustments are allowed only until the invoice is issued.
- **Invoice:** issued automatically at completion when nothing is pending approval and the
  partner has an active agreement. Otherwise the booking waits in the finance queue and
  finance issues it.
  - Numbering: sequential per Indian financial year, `BN/2026-27/000001`. The format needs
    tax/legal review.
  - An invoice is never edited.
- **Financial status** is separate from the trip status (M3-D1):
  - `billingStatus`: `QUOTE_REQUIRED` → `ESTIMATED` → `AWAITING_INVOICE` → `INVOICED`
  - `paymentStatus`: `UNPAID` / `PART_PAID` / `PAID` / `ON_CREDIT` / `REFUNDED`

## 4. Payments

- **Recorded methods:**
  - `CASH`, either collected by the **crew** (recorded by the driver) or received by the platform (recorded by finance);
  - `BANK_TRANSFER` (e.g. a hospital settling its credit), recorded by finance;
  - `GATEWAY`, from verified provider webhooks.
- **Hospital credit is a payment status** (`ON_CREDIT`), not a payment method (corrected during implementation).
- **Cash collected by the crew** is held by the partner, so it reduces the partner payable rather than increasing platform cash.
- **Refunds** reopen the customer receivable. A credit-note flow that reduces what is owed comes with the refund policy (OQ-020 #6).
- **No card data is ever stored** (DRD §3.4).
- **Webhooks:** the signature is verified, and processing is **idempotent per provider event
  ID** (DRD §7, §9.1). A development-only `test` provider (HMAC-SHA256) exercises the flow,
  and is refused in staging/production like the development OTP provider.
- **Refunds:** finance only, with a reason, never more than the amount paid. There's no
  automatic refund policy until the client defines one.

## 5. Ledger and settlements

- An **append-only ledger** (database trigger). Each invoice posts:

  | Account | Amount |
  |---|---|
  | Customer receivable | +total |
  | Tax payable | +tax |
  | Platform revenue | platform fee + rounding |
  | Partner payable | taxable − platform fee + pass-through |

  The entries balance by construction, and this is checked in tests. Payments and refunds
  post against the receivable.
- **Partner agreement:**
  - platform fee % and/or fixed amount;
  - settlement cycle (`WEEKLY`, or `DAYS_AFTER_TRIP` = N, e.g. T+2);
  - effective from a date.

  A fleet partner without an active agreement can't be invoiced automatically.
- **Settlement batch** (finance):
  - collects unsettled partner-payable entries that are due under the cycle;
  - `DRAFT` → `APPROVED` → `PAID` (with a payout reference; bank details come later, M2-D4);
  - entries are locked to one batch.
- **Reconciliation report** (DRD §13): per invoice, invoice total vs payments vs ledger
  receivable, listing mismatches as an exception queue.

## 6. Permissions

| Permission | Roles |
|---|---|
| `platform.finance.read` | Finance, Super Admin |
| `platform.finance.manage` | Finance, Super Admin (tariffs, agreements, invoices, payments, refunds, settlements) |
| `fleet.read` (existing) | Fleet Owner: own partner ledger and settlement statements |
| `bookings.read` (existing) | Hospital: bills and invoices of own bookings |
| `driver.operate` (existing) | Crew: propose tolls/parking/additional charges, record cash on own trip |
| (own booking) | Patient: estimate, bill, approve/reject additional charges |

## 7. Acceptance tests

- Calculator unit tests for every component, rounding and the night window.
- No tariff means "quote required". An estimate shows on the booking.
- The final bill uses GPS distance and waiting time.
- A contract plan beats the standard plan.
- An additional charge needs requester approval. Toll/parking pass through untaxed.
- Invoice numbers are sequential and invoices immutable. Ledger entries balance and can't be
  modified.
- Cash payments make the booking `PAID`. Overpayment and over-refund are rejected.
- Webhook signatures are verified and replays have no effect.
- Settlement batches include only due, unsettled entries of that partner, and never twice.
- Hospitals and partners see only their own bills and statements. Finance APIs are closed to
  everyone else.

## 8. Status and verification (2026-11-30)

**Status: COMPLETED (backend).** Money rules await client and tax-adviser sign-off (OQ-020). There
is no real gateway yet (OQ-015).

| Check (`infrastructure\scripts\backend-verify.ps1 -E2E`) | Result |
|---|---|
| Format, lint, type check, build | Passed |
| Unit tests | **190 passed** (15 suites): fare calculator (every component, night window across midnight, rounding, 200-case "lines sum to total" property test, revenue split balance) and financial-year numbering |
| End-to-end tests | **138 passed** (6 suites); the new billing suite has **19 tests** covering every acceptance test in §7 |
| Migration | `CreateBillingLedger` runs, reverts and re-runs |

**Corrected during implementation:**
- **Payment model.** "Hospital credit" was first modelled as a payment method. It is a payment
  status (`ON_CREDIT`), settled later by bank transfer. Cash now records who collected it,
  because crew-collected cash belongs to the partner and must reduce the partner payable.
- **Gateway duplicates.** A gateway re-sending the same payment under a new event ID was never
  double-counted, but was reported as "rejected". It is now recognised as a duplicate.

**Carried forward:**
- a real payment gateway (OQ-015);
- refund policy and credit notes;
- cancellation charges;
- coupons;
- outstation/return trips;
- GST invoice format;
- hospital credit limits and ageing;
- payout rails and bank details;
- per-driver earnings.
