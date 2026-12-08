/**
 * The analytics rules in one place (P6-D1, P6-D2, P6-D4): which views exist and who may open each, how a range
 * maps to IST calendar days, and how a median of daily medians is formed. Pure functions, no database.
 */

export const ANALYTICS_TIME_ZONE = 'Asia/Kolkata';

export const RANGES = ['7d', '30d', '90d'] as const;
export type AnalyticsRange = (typeof RANGES)[number];
export const RANGE_DAYS: Record<AnalyticsRange, number> = { '7d': 7, '30d': 30, '90d': 90 };

export const VIEW_KEYS = [
  'overview',
  'operations',
  'supply',
  'partners',
  'channels',
  'finance',
  'quality',
] as const;
export type AnalyticsViewKey = (typeof VIEW_KEYS)[number];

/** `reports` (N-08) is the saved-views screen: it has no figures of its own and no export. */
export type ScreenViewKey = AnalyticsViewKey | 'reports';

export interface ViewAccess {
  screenId: string;
  title: string;
  /** Platform roles that may open the screen (SUPER_ADMIN always may). */
  roles: readonly string[];
  /** Extra platform permissions that are also needed. */
  permissions: readonly string[];
}

const ALL_ANALYTICS_ROLES = ['SUPER_ADMIN', 'COMPLIANCE_QUALITY', 'FINANCE'] as const;
const OPERATIONS_ROLES = ['SUPER_ADMIN', 'COMPLIANCE_QUALITY'] as const;

export const VIEW_ACCESS: Record<ScreenViewKey, ViewAccess> = {
  overview: {
    screenId: 'N-01',
    title: 'Overview',
    roles: ALL_ANALYTICS_ROLES,
    permissions: [],
  },
  operations: { screenId: 'N-02', title: 'Operations', roles: OPERATIONS_ROLES, permissions: [] },
  supply: { screenId: 'N-03', title: 'Supply & fleet', roles: OPERATIONS_ROLES, permissions: [] },
  partners: {
    screenId: 'N-04',
    title: 'Partner performance',
    roles: ALL_ANALYTICS_ROLES,
    permissions: [],
  },
  channels: {
    screenId: 'N-05',
    title: 'Channel & hospitals',
    roles: ['SUPER_ADMIN'],
    permissions: [],
  },
  finance: {
    screenId: 'N-06',
    title: 'Finance analytics',
    roles: ['SUPER_ADMIN', 'FINANCE'],
    permissions: ['platform.finance.read'],
  },
  quality: { screenId: 'N-07', title: 'Quality', roles: OPERATIONS_ROLES, permissions: [] },
  reports: {
    screenId: 'N-08',
    title: 'Reports & exports',
    roles: ALL_ANALYTICS_ROLES,
    permissions: [],
  },
};

export const SCREEN_ID_TO_VIEW: Record<string, ScreenViewKey> = Object.fromEntries(
  (Object.entries(VIEW_ACCESS) as [ScreenViewKey, ViewAccess][]).map(([key, v]) => [
    v.screenId,
    key,
  ]),
);

/** True when someone holding `roles` and `permissions` may open `view`. */
export function canOpenView(
  view: ScreenViewKey,
  roles: ReadonlySet<string>,
  permissions: ReadonlySet<string>,
): boolean {
  const rule = VIEW_ACCESS[view];
  if (!permissions.has('platform.analytics.read')) return false;
  if (!rule.roles.some((r) => roles.has(r))) return false;
  return rule.permissions.every((p) => permissions.has(p));
}

// --- Days (IST) ---------------------------------------------------------------------------------------

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar day written YYYY-MM-DD (2026-02-30 is not one). */
export function isIsoDay(value: string): boolean {
  const m = DAY.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** The IST calendar day of an instant, as YYYY-MM-DD. */
export function istDay(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ANALYTICS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Every day from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

export interface ResolvedRange {
  range: AnalyticsRange;
  from: string;
  to: string;
  days: string[];
}

/** A range ends today (IST) and covers N calendar days. */
export function resolveRange(range: AnalyticsRange, now: Date): ResolvedRange {
  const to = istDay(now);
  const from = addDays(to, -(RANGE_DAYS[range] - 1));
  return { range, from, to, days: daysBetween(from, to) };
}

export function parseRange(value: string | undefined): AnalyticsRange | null {
  if (value === undefined || value === '') return '30d';
  return (RANGES as readonly string[]).includes(value) ? (value as AnalyticsRange) : null;
}

// --- Medians (D-23, P6-D4) --------------------------------------------------------------------------

export interface Weighted {
  value: number;
  weight: number;
}

/**
 * The median of daily medians, each counted as many times as the day had samples. Not the median of every trip: the
 * rollup keeps one median per day, so this is the closest figure it can form. Null when there is nothing to weigh.
 */
export function weightedMedian(items: readonly Weighted[]): number | null {
  const usable = items.filter((i) => i.weight > 0 && Number.isFinite(i.value));
  const total = usable.reduce((n, i) => n + i.weight, 0);
  if (total === 0) return null;
  const sorted = [...usable].sort((a, b) => a.value - b.value);
  const half = total / 2;
  let seen = 0;
  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    seen += item.weight;
    if (seen > half) return item.value;
    if (seen === half) {
      const next = sorted[i + 1];
      return next ? (item.value + next.value) / 2 : item.value;
    }
  }
  return sorted[sorted.length - 1].value;
}

/** Whole percent with one decimal, or null when the denominator is zero. */
export function percent(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 1000) / 10;
}
