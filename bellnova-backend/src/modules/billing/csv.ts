/**
 * CSV in and out (P5-D9, P5-D11). RFC 4180: CRLF line ends, a field is quoted when it holds a comma, a
 * quote, a CR or an LF, and a quote inside a field is doubled. No library: the rules are small.
 */

/**
 * Spreadsheet programs run a text cell that starts with = + - @ (or a tab or CR) as a formula. A text cell
 * like that gets a leading apostrophe. Numbers are written as they are: a negative amount is not a formula.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export type CsvCell = string | number | boolean | null | undefined;

export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

export class CsvParseError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}

export interface CsvRow {
  /** The line the row starts on, counting from 1. */
  line: number;
  cells: string[];
}

/**
 * Reads RFC 4180 text into rows of strings, each with the line it starts on. Accepts CRLF or LF, a final line without a line
 * end, and quoted fields with embedded line ends. Blank lines are skipped. An unterminated quote is an error naming the line.
 */
export function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let rowLine = 1;
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let i = 0;
  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0] === '')) rows.push({ line: rowLine, cells: row });
    row = [];
  };
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  while (i < source.length) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      if (ch === '\n') line += 1;
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      quoted = true;
      startLine = line;
      i += 1;
    } else if (ch === ',') {
      endField();
      i += 1;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      endRow();
      line += 1;
      rowLine = line;
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (quoted) throw new CsvParseError('A quoted field is never closed', startLine);
  if (field !== '' || row.length > 0) endRow();
  return rows;
}
