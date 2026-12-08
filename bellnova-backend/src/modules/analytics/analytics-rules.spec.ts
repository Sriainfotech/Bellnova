import {
  addDays,
  canOpenView,
  daysBetween,
  isIsoDay,
  istDay,
  parseRange,
  percent,
  resolveRange,
  SCREEN_ID_TO_VIEW,
  VIEW_ACCESS,
  VIEW_KEYS,
  weightedMedian,
} from './analytics-rules';
import { KPI_DEFINITIONS } from './kpi-definitions';
import { MetricSet } from './metric-set';
import type { MetricRow } from './metrics';

const roles = (...r: string[]) => new Set(r);
const perms = (...p: string[]) => new Set(p);

describe('IST days (D-23)', () => {
  it('puts 18:29 UTC on the same IST day and 18:31 UTC on the next', () => {
    expect(istDay(new Date('2026-12-05T18:29:59Z'))).toBe('2026-12-05');
    expect(istDay(new Date('2026-12-05T18:30:00Z'))).toBe('2026-12-06');
    expect(istDay(new Date('2026-12-05T18:31:00Z'))).toBe('2026-12-06');
  });

  it('moves across month and year ends and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('accepts only real calendar days', () => {
    expect(isIsoDay('2026-02-28')).toBe(true);
    expect(isIsoDay('2026-02-30')).toBe(false);
    expect(isIsoDay('2026-2-3')).toBe(false);
    expect(isIsoDay('not a day')).toBe(false);
  });

  it('resolves a range to N days ending today in IST', () => {
    const now = new Date('2026-12-05T20:00:00Z'); // 01:30 on the 6th in IST
    const rr = resolveRange('7d', now);
    expect(rr.to).toBe('2026-12-06');
    expect(rr.from).toBe('2026-11-30');
    expect(rr.days).toHaveLength(7);
    expect(resolveRange('30d', now).days).toHaveLength(30);
    expect(resolveRange('90d', now).days).toHaveLength(90);
  });

  it('defaults to 30 days and refuses anything else', () => {
    expect(parseRange(undefined)).toBe('30d');
    expect(parseRange('7d')).toBe('7d');
    expect(parseRange('14d')).toBeNull();
    expect(parseRange('90')).toBeNull();
  });
});

describe('weighted median of daily medians (P6-D4)', () => {
  it('returns null with nothing to weigh', () => {
    expect(weightedMedian([])).toBeNull();
    expect(weightedMedian([{ value: 10, weight: 0 }])).toBeNull();
  });

  it('gives a heavy day more say than a light one', () => {
    // Day A: median 60 over 1 trip. Day B: median 300 over 9 trips. The middle trip is on day B.
    expect(
      weightedMedian([
        { value: 60, weight: 1 },
        { value: 300, weight: 9 },
      ]),
    ).toBe(300);
  });

  it('averages the two middle values on an exact tie', () => {
    expect(
      weightedMedian([
        { value: 100, weight: 5 },
        { value: 200, weight: 5 },
      ]),
    ).toBe(150);
  });

  it('is the plain median for equal weights', () => {
    expect(
      weightedMedian([
        { value: 5, weight: 1 },
        { value: 1, weight: 1 },
        { value: 3, weight: 1 },
      ]),
    ).toBe(3);
  });
});

describe('percent', () => {
  it('is null when nothing could have happened, otherwise one decimal', () => {
    expect(percent(1, 0)).toBeNull();
    expect(percent(1, 3)).toBe(33.3);
    expect(percent(0, 5)).toBe(0);
  });
});

describe('who may open which view (P6-D1)', () => {
  const analytics = 'platform.analytics.read';
  const finance = 'platform.finance.read';
  const superAdmin = [roles('SUPER_ADMIN'), perms(analytics, finance)] as const;
  const quality = [roles('COMPLIANCE_QUALITY'), perms(analytics)] as const;
  const financeStaff = [roles('FINANCE'), perms(analytics, finance)] as const;

  it('matches the screen catalogue of the roadmap', () => {
    const open = (who: readonly [Set<string>, Set<string>]) =>
      VIEW_KEYS.filter((v) => canOpenView(v, who[0], who[1]));
    expect(open(superAdmin)).toEqual([...VIEW_KEYS]);
    expect(open(quality)).toEqual(['overview', 'operations', 'supply', 'partners', 'quality']);
    expect(open(financeStaff)).toEqual(['overview', 'partners', 'finance']);
    expect(canOpenView('reports', ...financeStaff)).toBe(true);
    expect(canOpenView('reports', ...quality)).toBe(true);
  });

  it('needs the analytics permission even for the right role', () => {
    expect(canOpenView('overview', roles('SUPER_ADMIN'), perms())).toBe(false);
  });

  it('needs finance read for the finance view even for a role that is listed', () => {
    expect(canOpenView('finance', roles('FINANCE'), perms(analytics))).toBe(false);
  });

  it('keeps the dispatcher and everyone else out', () => {
    expect(canOpenView('overview', roles('DISPATCHER'), perms(analytics))).toBe(false);
  });

  it('maps every screen id back to its view, once', () => {
    expect(Object.keys(SCREEN_ID_TO_VIEW).sort()).toEqual([
      'N-01',
      'N-02',
      'N-03',
      'N-04',
      'N-05',
      'N-06',
      'N-07',
      'N-08',
    ]);
    expect(new Set(Object.values(VIEW_ACCESS).map((v) => v.screenId)).size).toBe(8);
  });
});

describe('KPI definitions (P6-04)', () => {
  it('state the time zone, and say median or mean where a duration or rating is involved', () => {
    for (const [key, def] of Object.entries(KPI_DEFINITIONS)) {
      expect(def.definition.length).toBeGreaterThan(30);
      if (def.unit === 'seconds') expect(def.definition).toMatch(/median/i);
      if (/IST|Indian Standard Time|right now/.test(def.definition) === false) {
        throw new Error(`${key} does not say which window or time zone it uses`);
      }
    }
    expect(KPI_DEFINITIONS['partners.rating'].definition).toMatch(/mean/i);
  });

  it('never carries a target or threshold', () => {
    for (const def of Object.values(KPI_DEFINITIONS)) {
      expect(def.definition).not.toMatch(/target of|at least \d|within \d+ min/i);
    }
  });
});

describe('MetricSet', () => {
  const row = (
    day: string,
    metricKey: string,
    value: number,
    dimensionKey = '',
    dimensionValue = '',
  ): MetricRow => ({ day, metricKey, dimensionKey, dimensionValue, value });

  const set = new MetricSet([
    row('2026-12-01', 'b', 2),
    row('2026-12-02', 'b', 3),
    row('2026-12-01', 'b', 1, 'category', 'BLS'),
    row('2026-12-02', 'b', 4, 'category', 'ALS'),
    row('2026-12-01', 'm', 60),
    row('2026-12-01', 's', 1),
    row('2026-12-02', 'm', 300),
    row('2026-12-02', 's', 9),
  ]);

  it('sums totals and dimensions separately', () => {
    expect(set.sum('b')).toBe(5);
    expect(set.sum('b', ['category', 'BLS'])).toBe(1);
    expect(set.byDimension('b', 'category').get('ALS')).toBe(4);
  });

  it('lists days in order and puts 0 where a day has no row', () => {
    expect(set.byDay('b', ['2026-11-30', '2026-12-01', '2026-12-02'])).toEqual([0, 2, 3]);
  });

  it('weights daily medians by their samples', () => {
    expect(set.median('m', 's')).toBe(300);
    expect(set.medianByDay('m', 's', ['2026-12-01', '2026-12-03'])).toEqual([
      { median: 60, samples: 1 },
      { median: null, samples: 0 },
    ]);
  });
});
