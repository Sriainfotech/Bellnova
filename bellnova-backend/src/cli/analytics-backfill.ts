/**
 * Rolls up past IST days into analytics_daily_metrics (E6.11).
 *
 *   npm run analytics:backfill -- --from=2026-10-01            from that day through yesterday
 *   npm run analytics:backfill -- --from=2026-10-01 --to=2026-10-31
 *
 * Re-running a day replaces its rows, so the command is safe to repeat and gives the same numbers every time. Only
 * complete days are rolled up. Reads and writes analytics tables only.
 */
// This command must not run the background schedulers.
process.env.NOTIFICATIONS_PROCESS_INTERVAL_MS = '0';
process.env.DISPATCH_TIMEOUT_CHECK_INTERVAL_SECONDS = '0';
process.env.COMPLIANCE_EXPIRY_SWEEP_INTERVAL_MINUTES = '0';
process.env.ANALYTICS_ROLLUP_INTERVAL_MINUTES = '0';
process.env.INCIDENT_ESCALATION_CHECK_SECONDS = '0';

import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { addDays, isIsoDay, istDay } from '../modules/analytics/analytics-rules';
import { RollupService } from '../modules/analytics/rollup.service';

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

const say = (text: string) => process.stdout.write(`${text}\n`);
const complain = (text: string) => process.stderr.write(`${text}\n`);

async function main(): Promise<void> {
  const from = argument('from');
  const yesterday = addDays(istDay(new Date()), -1);
  const to = argument('to') ?? yesterday;
  if (!from || !isIsoDay(from) || !isIsoDay(to)) {
    complain('Usage: npm run analytics:backfill -- --from=YYYY-MM-DD [--to=YYYY-MM-DD]');
    process.exitCode = 1;
    return;
  }
  if (from > to || to > yesterday) {
    complain(
      `--from must not be after --to, and --to must not be after ${yesterday} (the last complete day).`,
    );
    process.exitCode = 1;
    return;
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const result = await app.get(RollupService).rollupDays(from, to);
    say(`Rolled up ${result.days.length} day(s), ${from} to ${to}: ${result.rows} metric rows.`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  complain(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
