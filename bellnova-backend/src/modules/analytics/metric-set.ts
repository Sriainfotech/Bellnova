import { weightedMedian } from './analytics-rules';
import type { MetricRow } from './metrics';

/** Reads over the metric rows of one range. Pure; the service decides which rows go in. */
export class MetricSet {
  constructor(private readonly rows: readonly MetricRow[]) {}

  /** Sum of one metric over the range. `dimension` narrows it (default: the total row). */
  sum(metric: string, dimension: [string, string] = ['', '']): number {
    let n = 0;
    for (const r of this.rows) {
      if (
        r.metricKey === metric &&
        r.dimensionKey === dimension[0] &&
        r.dimensionValue === dimension[1]
      )
        n += r.value;
    }
    return n;
  }

  /** The metric's value on each day (0 where the day has no row). */
  byDay(metric: string, days: readonly string[], dimension: [string, string] = ['', '']): number[] {
    const perDay = new Map<string, number>();
    for (const r of this.rows) {
      if (
        r.metricKey === metric &&
        r.dimensionKey === dimension[0] &&
        r.dimensionValue === dimension[1]
      )
        perDay.set(r.day, (perDay.get(r.day) ?? 0) + r.value);
    }
    return days.map((d) => perDay.get(d) ?? 0);
  }

  /** Sum per dimension value, for one dimension key. */
  byDimension(metric: string, dimensionKey: string): Map<string, number> {
    const out = new Map<string, number>();
    for (const r of this.rows) {
      if (r.metricKey === metric && r.dimensionKey === dimensionKey)
        out.set(r.dimensionValue, (out.get(r.dimensionValue) ?? 0) + r.value);
    }
    return out;
  }

  /** Count-weighted median of the daily medians (P6-D4); null with no samples. */
  median(
    medianMetric: string,
    samplesMetric: string,
    dimension: [string, string] = ['', ''],
  ): number | null {
    const samples = new Map<string, number>();
    for (const r of this.rows) {
      if (
        r.metricKey === samplesMetric &&
        r.dimensionKey === dimension[0] &&
        r.dimensionValue === dimension[1]
      )
        samples.set(r.day, r.value);
    }
    const items = this.rows
      .filter(
        (r) =>
          r.metricKey === medianMetric &&
          r.dimensionKey === dimension[0] &&
          r.dimensionValue === dimension[1],
      )
      .map((r) => ({ value: r.value, weight: samples.get(r.day) ?? 0 }));
    const m = weightedMedian(items);
    return m === null ? null : Math.round(m);
  }

  /** The median on each day, with the day's sample count; null where the day had none. */
  medianByDay(
    medianMetric: string,
    samplesMetric: string,
    days: readonly string[],
  ): { median: number | null; samples: number }[] {
    const med = new Map<string, number>();
    const smp = new Map<string, number>();
    for (const r of this.rows) {
      if (r.dimensionKey !== '' || r.dimensionValue !== '') continue;
      if (r.metricKey === medianMetric) med.set(r.day, r.value);
      if (r.metricKey === samplesMetric) smp.set(r.day, r.value);
    }
    return days.map((d) => ({
      median: med.has(d) ? Math.round(med.get(d) as number) : null,
      samples: smp.get(d) ?? 0,
    }));
  }
}
