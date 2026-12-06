import { CsvParseError, parseCsv } from '../csv';

/**
 * Gateway settlement file port (D-22, P5-D9). The format is documented in
 * docs/api/GATEWAY_SETTLEMENT_FILE_FORMAT.md: a generic CSV with the header
 * `provider_reference,amount_paise,settled_on`. When a gateway is chosen (OQ-015) an adapter for its file
 * replaces this parser; the import, matching and exceptions do not change.
 */
export const GATEWAY_SETTLEMENT_FILE = Symbol('GATEWAY_SETTLEMENT_FILE');

export interface SettlementFileRow {
  line: number;
  providerReference: string;
  amountPaise: number;
  settledOn: string;
}

/** The file cannot be read. `message` says what is wrong and on which line; the caller answers 400. */
export class SettlementFileError extends Error {}

export interface GatewaySettlementFileAdapter {
  readonly format: string;
  parse(content: string): SettlementFileRow[];
}

export const MAX_FILE_ROWS = 5000;
export const MAX_FILE_BYTES = 1_000_000;

const HEADER = ['provider_reference', 'amount_paise', 'settled_on'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,15}$/;

/** A real calendar day: 2026-02-30 matches the pattern but is not a date. */
function isRealDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** The documented generic CSV format. Money is whole paise: a value with a decimal point is refused. */
export class GenericCsvSettlementFileAdapter implements GatewaySettlementFileAdapter {
  readonly format = 'generic-csv';

  parse(content: string): SettlementFileRow[] {
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
      throw new SettlementFileError('The file is larger than 1 MB.');
    }
    let table;
    try {
      table = parseCsv(content);
    } catch (error) {
      if (error instanceof CsvParseError) {
        throw new SettlementFileError(`Line ${error.line}: ${error.message}.`);
      }
      throw error;
    }
    const [head, ...body] = table;
    if (!head) throw new SettlementFileError('The file is empty.');
    const names = head.cells.map((c) => c.trim().toLowerCase());
    if (names.length !== HEADER.length || HEADER.some((h, i) => names[i] !== h)) {
      throw new SettlementFileError(`Line ${head.line}: the header must be ${HEADER.join(',')}.`);
    }
    if (body.length === 0) throw new SettlementFileError('The file has no rows.');
    if (body.length > MAX_FILE_ROWS) {
      throw new SettlementFileError(`The file has more than ${MAX_FILE_ROWS} rows.`);
    }
    const seen = new Set<string>();
    return body.map((row) => {
      if (row.cells.length !== HEADER.length) {
        throw new SettlementFileError(`Line ${row.line}: expected ${HEADER.length} columns.`);
      }
      const [reference, amount, settledOn] = row.cells.map((c) => c.trim()) as [
        string,
        string,
        string,
      ];
      if (reference === '' || reference.length > 100) {
        throw new SettlementFileError(
          `Line ${row.line}: provider_reference must be 1 to 100 characters.`,
        );
      }
      if (!AMOUNT.test(amount) || Number(amount) === 0) {
        throw new SettlementFileError(
          `Line ${row.line}: amount_paise must be a positive whole number of paise.`,
        );
      }
      if (!isRealDate(settledOn)) {
        throw new SettlementFileError(
          `Line ${row.line}: settled_on must be a date written YYYY-MM-DD.`,
        );
      }
      if (seen.has(reference)) {
        throw new SettlementFileError(`Line ${row.line}: ${reference} appears twice in the file.`);
      }
      seen.add(reference);
      return {
        line: row.line,
        providerReference: reference,
        amountPaise: Number(amount),
        settledOn,
      };
    });
  }
}
