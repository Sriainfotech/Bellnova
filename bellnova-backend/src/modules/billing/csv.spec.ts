import { csvCell, CsvParseError, parseCsv, toCsv } from './csv';
import {
  GenericCsvSettlementFileAdapter,
  MAX_FILE_ROWS,
  SettlementFileError,
} from './adapters/gateway-settlement-file.adapter';

describe('CSV writer (RFC 4180 with a formula guard)', () => {
  it('quotes a field that holds a comma, a quote or a line end, and doubles the quote', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell('two\r\nlines')).toBe('"two\r\nlines"');
  });

  it('writes numbers and blanks as they are', () => {
    expect(csvCell(-2500)).toBe('-2500');
    expect(csvCell(0)).toBe('0');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(true)).toBe('true');
  });

  it('puts an apostrophe in front of a text cell a spreadsheet would run as a formula', () => {
    for (const text of ['=SUM(A1)', '+1', '-1', '@cmd', '\tx']) {
      expect(csvCell(text)).toBe("'" + text);
    }
    expect(csvCell('=1,2')).toBe('"\'=1,2"');
    expect(csvCell('safe=value')).toBe('safe=value');
  });

  it('ends every line, including the last, with CRLF', () => {
    expect(
      toCsv(
        ['a', 'b'],
        [
          [1, 'x'],
          [2, 'y,z'],
        ],
      ),
    ).toBe('a,b\r\n1,x\r\n2,"y,z"\r\n');
  });
});

describe('CSV reader', () => {
  it('reads CRLF and LF, quotes, embedded line ends, a missing last line end and a byte-order mark', () => {
    const rows = parseCsv('﻿a,b\r\n"x,1","he said ""no"""\n"two\nlines",z');
    expect(rows.map((r) => r.cells)).toEqual([
      ['a', 'b'],
      ['x,1', 'he said "no"'],
      ['two\nlines', 'z'],
    ]);
  });

  it('skips blank lines and reports the line each row starts on', () => {
    const rows = parseCsv('a,b\n\n1,2\n');
    expect(rows.map((r) => r.line)).toEqual([1, 3]);
  });

  it('refuses a quote that is never closed and says where it opened', () => {
    expect(() => parseCsv('a,b\n1,"oops')).toThrow(CsvParseError);
    try {
      parseCsv('a,b\n1,"oops');
    } catch (error) {
      expect((error as CsvParseError).line).toBe(2);
    }
  });

  it('round-trips what the writer wrote', () => {
    const text = toCsv(
      ['a', 'b'],
      [
        ['x,"y"', 'two\nlines'],
        ['plain', ''],
      ],
    );
    expect(parseCsv(text).map((r) => r.cells)).toEqual([
      ['a', 'b'],
      ['x,"y"', 'two\nlines'],
      ['plain', ''],
    ]);
  });
});

describe('gateway settlement file (generic CSV, D-22)', () => {
  const adapter = new GenericCsvSettlementFileAdapter();
  const header = 'provider_reference,amount_paise,settled_on';

  it('reads rows in whole paise', () => {
    const rows = adapter.parse(`${header}\npay_1,52500,2026-12-02\r\npay_2,1000,2026-12-02\n`);
    expect(rows).toEqual([
      { line: 2, providerReference: 'pay_1', amountPaise: 52500, settledOn: '2026-12-02' },
      { line: 3, providerReference: 'pay_2', amountPaise: 1000, settledOn: '2026-12-02' },
    ]);
  });

  it('names the line of every problem', () => {
    const bad = (text: string) => () => adapter.parse(text);
    expect(bad('')).toThrow(/empty/);
    expect(bad(`${header}\n`)).toThrow(/no rows/);
    expect(bad('ref,amount,date\nx,1,2026-12-02')).toThrow(/Line 1: the header/);
    expect(bad(`${header}\npay_1,525.00,2026-12-02`)).toThrow(/Line 2: amount_paise/);
    expect(bad(`${header}\npay_1,0,2026-12-02`)).toThrow(/Line 2: amount_paise/);
    expect(bad(`${header}\npay_1,100,02-12-2026`)).toThrow(/Line 2: settled_on/);
    expect(bad(`${header}\npay_1,100,2026-02-30`)).toThrow(/Line 2: settled_on/);
    expect(bad(`${header}\n,100,2026-12-02`)).toThrow(/Line 2: provider_reference/);
    expect(bad(`${header}\npay_1,100`)).toThrow(/Line 2: expected 3 columns/);
    expect(bad(`${header}\npay_1,100,2026-12-02\npay_1,100,2026-12-02`)).toThrow(
      /Line 3: pay_1 appears twice/,
    );
  });

  it('refuses a file with too many rows', () => {
    const many = Array.from({ length: MAX_FILE_ROWS + 1 }, (_, i) => `r${i},1,2026-12-02`).join(
      '\n',
    );
    expect(() => adapter.parse(`${header}\n${many}`)).toThrow(SettlementFileError);
  });
});
