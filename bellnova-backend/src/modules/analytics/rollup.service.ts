import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { JobRunner, type JobRun } from '../../common/jobs/job-runner';
import { addDays, daysBetween, istDay, isIsoDay } from './analytics-rules';
import { computeMetrics, MARKER, type MetricRow } from './metrics';

export const ANALYTICS_ROLLUP_JOB = 'analytics.daily-rollup';

/** How far back the scheduled job looks for a day that was never rolled up (the backfill command goes further). */
const LOOKBACK_DAYS = 7;
/** A backfill computes this many days per query run, to keep each query small. */
const CHUNK_DAYS = 31;

export interface RollupResult {
  skipped: boolean;
  days: string[];
  rows: number;
  run: JobRun;
}

/**
 * Stores the daily metrics (E6.11). `rollupDays` replaces a day's rows inside one transaction, so running it twice, or
 * after the source data was corrected, leaves exactly the rows the current data gives. One instance runs at a time.
 */
@Injectable()
export class RollupService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RollupService.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly jobs: JobRunner,
  ) {}

  onApplicationBootstrap(): void {
    const minutes = this.config.get('ANALYTICS_ROLLUP_INTERVAL_MINUTES', { infer: true });
    if (minutes <= 0) return;
    this.timer = setInterval(() => {
      this.rollupMissing('SCHEDULED').catch((error: unknown) =>
        this.logger.error(
          `Analytics rollup failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        ),
      );
    }, minutes * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** The IST days between `from` and `to` that already have a rollup marker. */
  async rolledUpDays(from: string, to: string): Promise<Set<string>> {
    const rows = await this.dataSource.query<{ day: string }[]>(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day FROM analytics_daily_metrics
        WHERE metric_key = $1 AND day BETWEEN $2::date AND $3::date`,
      [MARKER, from, to],
    );
    return new Set(rows.map((r) => r.day));
  }

  /** Stored rows for the given days. */
  async storedRows(days: readonly string[]): Promise<MetricRow[]> {
    if (days.length === 0) return [];
    const rows = await this.dataSource.query<
      { day: string; k: string; dk: string; dv: string; v: string }[]
    >(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, metric_key AS k, dimension_key AS dk,
              dimension_value AS dv, value_numeric AS v
         FROM analytics_daily_metrics WHERE day = ANY($1::date[]) AND metric_key <> $2`,
      [days, MARKER],
    );
    return rows.map((r) => ({
      day: r.day,
      metricKey: r.k,
      dimensionKey: r.dk,
      dimensionValue: r.dv,
      value: Number(r.v),
    }));
  }

  /** Computes and stores every day from `from` to `to` (complete days only), replacing what was there. */
  async rollupDays(from: string, to: string): Promise<{ days: string[]; rows: number }> {
    if (!isIsoDay(from) || !isIsoDay(to) || from > to) {
      throw new RangeError('Give two real days (YYYY-MM-DD) with the first not after the second');
    }
    const today = istDay(new Date());
    if (to >= today)
      throw new RangeError('Only complete days can be rolled up; today is still open');
    let total = 0;
    const days = daysBetween(from, to);
    for (let start = from; start <= to; start = addDays(start, CHUNK_DAYS)) {
      const end = addDays(start, CHUNK_DAYS - 1) < to ? addDays(start, CHUNK_DAYS - 1) : to;
      const metrics = await computeMetrics(this.dataSource, start, end);
      total += metrics.length;
      await this.dataSource.transaction(async (tx) => {
        const span = daysBetween(start, end);
        await tx.query(`DELETE FROM analytics_daily_metrics WHERE day = ANY($1::date[])`, [span]);
        const all: MetricRow[] = [
          ...metrics,
          ...span.map((day) => ({
            day,
            metricKey: MARKER,
            dimensionKey: '',
            dimensionValue: '',
            value: 1,
          })),
        ];
        for (let i = 0; i < all.length; i += 1000) {
          const part = all.slice(i, i + 1000);
          await tx.query(
            `INSERT INTO analytics_daily_metrics (day, metric_key, dimension_key, dimension_value, value_numeric)
             SELECT * FROM unnest($1::date[], $2::text[], $3::text[], $4::text[], $5::numeric[])
             ON CONFLICT (day, metric_key, dimension_key, dimension_value)
             DO UPDATE SET value_numeric = EXCLUDED.value_numeric, computed_at = now()`,
            [
              part.map((r) => r.day),
              part.map((r) => r.metricKey),
              part.map((r) => r.dimensionKey),
              part.map((r) => r.dimensionValue),
              part.map((r) => r.value),
            ],
          );
        }
      });
    }
    return { days, rows: total };
  }

  /**
   * The scheduled job (E6.11): finds the complete IST days of the last week that were never rolled up, and rolls them up.
   * Yesterday is normally the only one. Records a `job_runs` row; a second instance records SKIPPED.
   */
  async rollupMissing(
    trigger: 'SCHEDULED' | 'MANUAL' = 'MANUAL',
    now: Date = new Date(),
  ): Promise<RollupResult> {
    const yesterday = addDays(istDay(now), -1);
    const first = addDays(yesterday, -(LOOKBACK_DAYS - 1));
    const result = await this.jobs.run(ANALYTICS_ROLLUP_JOB, trigger, async () => {
      const done = await this.rolledUpDays(first, yesterday);
      const missing = daysBetween(first, yesterday).filter((d) => !done.has(d));
      let rows = 0;
      for (const day of missing) rows += (await this.rollupDays(day, day)).rows;
      return {
        value: { days: missing, rows },
        summary: { days: missing.length, rows, through: yesterday },
      };
    });
    return {
      skipped: result.skipped,
      days: result.skipped ? [] : result.value.days,
      rows: result.skipped ? 0 : result.value.rows,
      run: result.run,
    };
  }
}
