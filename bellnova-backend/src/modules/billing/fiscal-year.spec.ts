import { fiscalYear } from './billing.service';

describe('fiscalYear (Indian financial year, April–March, IST)', () => {
  it.each([
    ['2026-04-01T00:00:00+05:30', '2026-27'],
    ['2027-03-31T23:59:00+05:30', '2026-27'],
    ['2027-03-31T18:30:00Z', '2027-28'], // 00:00 IST on 1 April
    ['2026-12-01T10:00:00Z', '2026-27'],
    ['2099-06-15T00:00:00Z', '2099-00'],
  ])('%s is in %s', (instant, expected) => {
    expect(fiscalYear(new Date(instant))).toBe(expected);
  });
});
