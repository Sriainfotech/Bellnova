/**
 * Exits with code 1 if the target database has pending migrations.
 *
 * `typeorm migration:show` always exits 0, so CI and deployment pipelines use
 * this script as a gate instead:
 *   npm run migration:check          (TypeScript sources)
 *   node dist/database/check-migrations.js   (compiled build)
 */
import dataSource from './data-source';

async function main(): Promise<void> {
  await dataSource.initialize();
  try {
    const pending = await dataSource.showMigrations();
    process.stdout.write(
      pending ? 'Pending migrations found.\n' : 'Database schema is up to date.\n',
    );
    process.exitCode = pending ? 1 : 0;
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Migration check failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
