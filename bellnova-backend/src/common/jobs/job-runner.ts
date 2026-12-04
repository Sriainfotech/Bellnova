import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { withAdvisoryLock } from './advisory-lock';

export type JobTrigger = 'SCHEDULED' | 'MANUAL';
export type JobOutcome = 'RUNNING' | 'COMPLETED' | 'FAILED' | 'SKIPPED';

/** Counts and dates only: this is stored as JSON next to the run. */
export type JobSummary = Record<string, string | number | boolean | null>;

export interface JobRun {
  id: string;
  jobKey: string;
  trigger: JobTrigger;
  outcome: JobOutcome;
  startedAt: string;
  finishedAt: string | null;
  summary: JobSummary | null;
}

export type JobRunResult<T> =
  { run: JobRun; skipped: false; value: T } | { run: JobRun; skipped: true; value: null };

interface JobRunRow {
  id: string;
  job_key: string;
  trigger: JobTrigger;
  outcome: JobOutcome;
  started_at: Date;
  finished_at: Date | null;
  summary: JobSummary | null;
}

const COLUMNS = 'id, job_key, trigger, outcome, started_at, finished_at, summary';

const toRun = (row: JobRunRow): JobRun => ({
  id: row.id,
  jobKey: row.job_key,
  trigger: row.trigger,
  outcome: row.outcome,
  startedAt: new Date(row.started_at).toISOString(),
  finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
  summary: row.summary,
});

/**
 * Runs a named job on at most one instance at a time and leaves a `job_runs` row for every attempt:
 * COMPLETED, FAILED, or SKIPPED when another instance already holds the lock.
 * Other scheduled jobs reuse it by calling `run` with their own key.
 */
@Injectable()
export class JobRunner {
  private readonly logger = new Logger(JobRunner.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async run<T>(
    jobKey: string,
    trigger: JobTrigger,
    work: () => Promise<{ value: T; summary: JobSummary }>,
  ): Promise<JobRunResult<T>> {
    let runId: string | undefined;
    const locked = await withAdvisoryLock(this.dataSource, `job:${jobKey}`, async () => {
      const [{ id }] = await this.dataSource.query<{ id: string }[]>(
        `INSERT INTO job_runs (job_key, trigger) VALUES ($1, $2) RETURNING id`,
        [jobKey, trigger],
      );
      runId = id;
      try {
        const { value, summary } = await work();
        await this.finish(id, 'COMPLETED', summary);
        return value;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown error';
        this.logger.error(`Job ${jobKey} failed: ${message}`);
        await this.finish(id, 'FAILED', { error: message.slice(0, 300) });
        throw error;
      }
    });

    if (locked.acquired) {
      return { run: await this.getRun(runId as string), skipped: false, value: locked.value };
    }
    const [row] = await this.dataSource.query<JobRunRow[]>(
      `INSERT INTO job_runs (job_key, trigger, outcome, finished_at, summary)
       VALUES ($1, $2, 'SKIPPED', now(), $3::jsonb)
       RETURNING ${COLUMNS}`,
      [jobKey, trigger, JSON.stringify({ reason: 'Another instance is already running this job' })],
    );
    return { run: toRun(row), skipped: true, value: null };
  }

  /** Newest first. */
  async recentRuns(jobKey: string, limit = 10): Promise<JobRun[]> {
    const rows = await this.dataSource.query<JobRunRow[]>(
      `SELECT ${COLUMNS} FROM job_runs WHERE job_key = $1 ORDER BY started_at DESC, id LIMIT $2`,
      [jobKey, limit],
    );
    return rows.map(toRun);
  }

  /** The newest COMPLETED run, or null. */
  async lastCompleted(jobKey: string): Promise<JobRun | null> {
    const [row] = await this.dataSource.query<JobRunRow[]>(
      `SELECT ${COLUMNS} FROM job_runs WHERE job_key = $1 AND outcome = 'COMPLETED'
        ORDER BY started_at DESC, id LIMIT 1`,
      [jobKey],
    );
    return row ? toRun(row) : null;
  }

  private async finish(id: string, outcome: JobOutcome, summary: JobSummary): Promise<void> {
    await this.dataSource.query(
      `UPDATE job_runs SET outcome = $2, finished_at = now(), summary = $3::jsonb WHERE id = $1`,
      [id, outcome, JSON.stringify(summary)],
    );
  }

  private async getRun(id: string): Promise<JobRun> {
    const [row] = await this.dataSource.query<JobRunRow[]>(
      `SELECT ${COLUMNS} FROM job_runs WHERE id = $1`,
      [id],
    );
    return toRun(row);
  }
}
