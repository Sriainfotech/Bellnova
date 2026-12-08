# local-world: fill a local database by using the API

Local use only (the scripts refuse any host but localhost). Everything is created through the real API as the
people in the cast, so permissions, reasons, maker-checker and the audit log all run exactly as they do for a person.
Nothing is written to the database directly. The names, phone numbers (`+9199999xxxxx`) and amounts are fictional.
Money amounts and fees are demo values typed by the tester, signed off by no client (reference `LOCAL-DEMO-*`).

## Before you run

- Backend on port 3000 with: `DEV_OTP_CODE=246810 OTP_LENGTH=6 MAKER_CHECKER_ENABLED=true PAYOUT_PROVIDER=test`
  and the one-time-code limits raised (`OTP_MAX_REQUESTS_PER_HOUR=50 OTP_RESEND_COOLDOWN_SECONDS=0`).
- A database where Rohan (`+919999920001`, Super Admin) and a Compliance & Quality officer (`+919999920003`) and a
  Finance user (`+919999920005`) already exist (create Rohan with `npm run admin:bootstrap`, the others on the A-08 screen).
- Node 20 or newer.

## Run, in order

```
node 01-world.mjs            # staff, hospitals, partners, people, equipment checklist
node 02-fleet.mjs            # vehicles, documents, files, submissions, reviews
node 03-config-finance.mjs   # zones, settings, policy version, templates, tariffs, partner agreements
node 04-trips.mjs            # drivers online, completed trips, a cancellation, a booking nobody can serve
node 04b-live.mjs            # one trip in progress and one on its way
node 05-money.mjs            # payments, refund, cash, failed payment, hospital invoices, ledger corrections
node 06-settle-quality.mjs   # settlement cycle, gateway file and exceptions, ratings, complaints
node 07-incidents-misc.mjs   # incidents, access requests, expiry check
node 08-renewal.mjs          # an early renewal waiting for review
```

Each step remembers what it created in `state.json` (not committed), so a step that stopped half way can be run
again without duplicating. Delete `state.json` only together with the database it describes.
