import type { components } from '@/api/schema';
import { formatMoney } from '@/finance/labels';

/**
 * Wording and number formats for the Analytics screens. Presentation only: every figure arrives finished from
 * the API (counts, percentages, whole seconds, whole paise) and is only formatted here, never calculated.
 */
export type Kpi = components['schemas']['AnalyticsKpiResponse'];

export const RANGES = ['7d', '30d', '90d'] as const;
export type Range = (typeof RANGES)[number];

export const RANGE_LABEL: Record<Range, string> = {
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
};

export function isRange(value: string | null | undefined): value is Range {
  return (RANGES as readonly string[]).includes(value ?? '');
}

export const NO_DATA = 'No data';

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return NO_DATA;
  return new Intl.NumberFormat('en-IN').format(value);
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined) return NO_DATA;
  return `${value}%`;
}

/** 90 → "1 min 30 s", 3725 → "1 h 2 min", 45 → "45 s". */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return NO_DATA;
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  if (whole < 3600) {
    const rest = whole % 60;
    return rest === 0 ? `${Math.floor(whole / 60)} min` : `${Math.floor(whole / 60)} min ${rest} s`;
  }
  const minutes = Math.round((whole % 3600) / 60);
  return minutes === 0
    ? `${Math.floor(whole / 3600)} h`
    : `${Math.floor(whole / 3600)} h ${minutes} min`;
}

export function formatRating(value: number | null | undefined): string {
  if (value === null || value === undefined) return NO_DATA;
  return `${value.toFixed(1)} / 5`;
}

export function formatKpi(kpi: Pick<Kpi, 'unit' | 'value'>): string {
  switch (kpi.unit) {
    case 'percent':
      return formatPercent(kpi.value);
    case 'seconds':
      return formatDuration(kpi.value);
    case 'paise':
      return kpi.value === null ? NO_DATA : formatMoney(kpi.value);
    default:
      return formatCount(kpi.value);
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-01" → "1 Dec". An IST calendar day, shown as the day it is (no time zone maths). */
export function shortDay(day: string): string {
  const [, month, date] = day.split('-');
  return `${Number(date)} ${MONTHS[Number(month) - 1] ?? ''}`.trim();
}

/** A label for the screen's own query string, so a saved view reopens with the same range and zone. */
export function viewQuery(range: Range, zone: string | null): string {
  const query = new URLSearchParams({ range });
  if (zone) query.set('zone', zone);
  return `?${query.toString()}`;
}
