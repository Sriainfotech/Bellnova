import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Initial migration: enables the PostgreSQL extensions the platform depends on.
 *
 * - postgis   : geospatial types and functions (GPS, service zones, dispatch radius).
 * - pgcrypto  : gen_random_uuid() for UUID primary keys and cryptographic helpers.
 * - citext    : case-insensitive text for identifiers such as e-mail addresses.
 *
 * No business tables are created here. Domain tables (identity, organisations,
 * audit, ...) are added by later migrations once the requirements are approved.
 *
 * NOTE: CREATE EXTENSION needs elevated privileges. On managed databases
 * (e.g. AWS RDS / Azure Flexible Server) these extensions must be allow-listed
 * and the migration run by a role permitted to create them.
 */
export class EnableDatabaseExtensions1795737600000 implements MigrationInterface {
  name = 'EnableDatabaseExtensions1795737600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS "postgis"');
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS "pgcrypto"');
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS "citext"');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Extensions are dropped in reverse order. This fails safely if any later
    // migration has created objects that depend on them.
    await queryRunner.query('DROP EXTENSION IF EXISTS "citext"');
    await queryRunner.query('DROP EXTENSION IF EXISTS "pgcrypto"');
    await queryRunner.query('DROP EXTENSION IF EXISTS "postgis"');
  }
}
