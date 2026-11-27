import type { DataSourceOptions } from 'typeorm';
import type { EnvironmentVariables } from '../config/env.validation';
import { MIGRATIONS } from './migrations';

/**
 * Builds the single source of TypeORM settings used by both the running
 * application and the migration CLI, so the two can never drift apart.
 *
 * Non-negotiable rules (see docs/database/DATABASE.md):
 *  - `synchronize` is ALWAYS false. Schema changes go through migrations only.
 *  - Migrations are registered explicitly in ./migrations/index.ts.
 *  - Entities are registered by feature modules via `TypeOrmModule.forFeature`
 *    (autoLoadEntities); the CLI data source discovers them by file pattern
 *    so that `migration:generate` can diff them.
 */
export function buildTypeOrmOptions(
  env: Pick<
    EnvironmentVariables,
    | 'DATABASE_HOST'
    | 'DATABASE_PORT'
    | 'DATABASE_NAME'
    | 'DATABASE_USER'
    | 'DATABASE_PASSWORD'
    | 'DATABASE_SSL'
    | 'DATABASE_LOGGING'
    | 'DATABASE_MIGRATIONS_RUN'
  >,
): DataSourceOptions {
  return {
    type: 'postgres',
    host: env.DATABASE_HOST,
    port: env.DATABASE_PORT,
    database: env.DATABASE_NAME,
    username: env.DATABASE_USER,
    password: env.DATABASE_PASSWORD,
    ssl: env.DATABASE_SSL ? { rejectUnauthorized: true } : false,
    synchronize: false,
    migrationsRun: env.DATABASE_MIGRATIONS_RUN,
    migrationsTableName: 'schema_migrations',
    migrationsTransactionMode: 'each',
    migrations: MIGRATIONS,
    logging: env.DATABASE_LOGGING ? ['query', 'error', 'migration'] : ['error', 'migration'],
    applicationName: 'bellnova-backend',
    extra: {
      // Fail fast instead of hanging when the database is unreachable.
      connectionTimeoutMillis: 5000,
    },
  };
}
