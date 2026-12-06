# Gateway settlement file: the generic CSV format

Used by F-08 (Reconciliation) and `POST /api/v1/finance/reconciliation/imports` (E5.14). Decision D-22 / P5-D9.

The payment gateway has not been chosen yet (OQ-015), so there is no real gateway file to read. This is the one
format Bellnova accepts until a gateway is chosen. When it is, a parser for that gateway's own file replaces
`GenericCsvSettlementFileAdapter` (port: `GatewaySettlementFileAdapter`); the import, the matching and the
exceptions do not change. Nothing in this format is invented by a gateway: a person (or a conversion script)
produces it from whatever statement the gateway sends.

## The file

Plain text CSV (RFC 4180): comma separated, `CRLF` or `LF` line ends, a cell that contains a comma, a quote or a
line break is wrapped in double quotes with inner quotes doubled. UTF-8. At most **1 MB** and **5,000 rows**.

The first line is the header, exactly these three names in this order (case does not matter):

```
provider_reference,amount_paise,settled_on
```

| Column               | Rule                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `provider_reference` | The gateway's own reference for the payment, 1 to 100 characters. It must be the reference stored on the payment. Unique within the file. |
| `amount_paise`       | What the gateway settled for that payment, in **whole paise** (`52500` is ₹525.00). A decimal point is refused. Positive. |
| `settled_on`         | The day the gateway settled it, written `YYYY-MM-DD`, and a real calendar day.                                |

Example:

```
provider_reference,amount_paise,settled_on
pay_demo_fdm00004,52500,2026-12-02
pay_demo_fdm00008,51500,2026-12-02
pay_demo_fdm00003,81000,2026-12-02
gw_9f3a12,123400,2026-12-02
```

## What the import does

1. Reads the whole file first. One bad line refuses the file (400) with a sentence that names the line
   (`Line 3: amount_paise must be a positive whole number of paise.`). Nothing is recorded.
2. Computes the SHA-256 of the text. A file with the same content has already been imported: **409**, whatever
   its name. A corrected file has different content and imports normally.
3. Matches every row to a payment by `provider_reference`:

| Result               | When                                                                      | What finance sees                         |
| -------------------- | ------------------------------------------------------------------------- | ----------------------------------------- |
| Matched              | The payment is `SUCCEEDED` (captured) and the amount is the same          | Counted as matched, no exception          |
| `UNKNOWN_REFERENCE`  | No payment has that reference                                             | An exception, no booking                  |
| `NOT_CAPTURED`       | The payment exists but is `AUTHORISED` or `FAILED`, not captured here     | An exception against the booking          |
| `AMOUNT_MISMATCH`    | The payment is captured but for a different amount                        | An exception showing both amounts         |

4. Records the import, every row and every exception in one transaction, and writes an audit row
   (`recon.imported`: who, how many rows, how many exceptions; never the file text).

## Resolving an exception (E5.16)

Each exception is resolved once, with an action and a **reason** (both required, both audited).

| Exception            | Actions that fit                                                          |
| -------------------- | ------------------------------------------------------------------------- |
| `UNKNOWN_REFERENCE`  | `LINK_TO_BOOKING` (needs `bookingReference`), `ESCALATE_TO_GATEWAY`, `ACKNOWLEDGE` |
| `AMOUNT_MISMATCH`    | `DISPUTE_WITH_GATEWAY`, `ADJUST_LEDGER` (needs balanced `lines`), `ACKNOWLEDGE`    |
| `NOT_CAPTURED`       | `DISPUTE_WITH_GATEWAY`, `ADJUST_LEDGER` (needs balanced `lines`), `ACKNOWLEDGE`    |

Only `ADJUST_LEDGER` can change money, and it never edits a row: it creates a normal ledger adjustment (new,
balanced entries; with maker-checker on, a second finance person approves it on F-06 before anything is posted).
Recording the gateway's charge as an expense, and refunding a payment the system does not know, are **not**
offered: they need a signed-off chart of accounts and refund policy (OQ-019).

## Trying it locally

After `npm run seed:admin-demo`:

```
npm run test-support:demo-gateway-file -- demo-gateway.csv
```

writes a file from the demo payments (one match, one amount mismatch, one not captured, one unknown reference).
Import it on F-08 once per database.
