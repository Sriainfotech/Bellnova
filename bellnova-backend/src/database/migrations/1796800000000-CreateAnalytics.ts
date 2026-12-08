import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin / Finance Console, Phase 6: analytics.
 *  - analytics_daily_metrics: one row per IST day, metric, dimension key and dimension value (D-23). Counts,
 *    medians and money in integer paise only; no booking, patient or complaint text (P6-D8). Totals use the
 *    empty string as dimension key and value so the primary key needs no NULLs.
 *  - analytics_saved_views: a person's saved screen, range and zone, optionally shared.
 *  - Permission platform.analytics.read for SUPER_ADMIN, COMPLIANCE_QUALITY and FINANCE (D-03). The per-screen
 *    role scope is enforced by the service, not by more permissions.
 *  - Plain time indexes the daily rollup scans by day (bookings, offers, payments, ledger, invoices).
 * No value of any kind is inserted. down() drops the tables, the indexes and the permission grants.
 */
export class CreateAnalytics1796800000000 implements MigrationInterface {
  name = 'CreateAnalytics1796800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE analytics_daily_metrics (
        day              date         NOT NULL,
        metric_key       varchar(60)  NOT NULL,
        dimension_key    varchar(30)  NOT NULL DEFAULT '',
        dimension_value  varchar(80)  NOT NULL DEFAULT '',
        value_numeric    numeric(20, 4) NOT NULL,
        computed_at      timestamptz  NOT NULL DEFAULT now(),
        PRIMARY KEY (day, metric_key, dimension_key, dimension_value)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_analytics_metric_day ON analytics_daily_metrics (metric_key, day)`,
    );

    await queryRunner.query(`
      CREATE TABLE analytics_saved_views (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     uuid         NOT NULL REFERENCES users (id),
        screen_id   varchar(8)   NOT NULL,
        name        varchar(80)  NOT NULL,
        filters     jsonb        NOT NULL DEFAULT '{}'::jsonb,
        shared      boolean      NOT NULL DEFAULT false,
        created_at  timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_analytics_saved_views_screen CHECK (screen_id ~ '^N-0[1-8]$'),
        CONSTRAINT ck_analytics_saved_views_name CHECK (length(btrim(name)) BETWEEN 1 AND 80)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_analytics_saved_views_user ON analytics_saved_views (user_id, created_at DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_analytics_saved_views_shared ON analytics_saved_views (screen_id) WHERE shared`,
    );

    await queryRunner.query(`CREATE INDEX ix_analytics_bookings_created ON bookings (created_at)`);
    await queryRunner.query(
      `CREATE INDEX ix_analytics_offers_offered ON dispatch_offers (offered_at)`,
    );
    await queryRunner.query(`CREATE INDEX ix_analytics_payments_created ON payments (created_at)`);
    await queryRunner.query(
      `CREATE INDEX ix_analytics_ledger_occurred ON ledger_entries (occurred_at)`,
    );
    await queryRunner.query(`CREATE INDEX ix_analytics_invoices_issued ON invoices (issued_at)`);

    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('platform.analytics.read', 'Platform-wide: open the analytics screens and export their figures')`);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_code)
      SELECT r.id, 'platform.analytics.read' FROM roles r
       WHERE r.code IN ('SUPER_ADMIN', 'COMPLIANCE_QUALITY', 'FINANCE')`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM role_permissions WHERE permission_code = 'platform.analytics.read'`,
    );
    await queryRunner.query(`DELETE FROM permissions WHERE code = 'platform.analytics.read'`);
    for (const index of [
      'ix_analytics_invoices_issued',
      'ix_analytics_ledger_occurred',
      'ix_analytics_payments_created',
      'ix_analytics_offers_offered',
      'ix_analytics_bookings_created',
    ]) {
      await queryRunner.query(`DROP INDEX ${index}`);
    }
    await queryRunner.query(`DROP TABLE analytics_saved_views`);
    await queryRunner.query(`DROP TABLE analytics_daily_metrics`);
  }
}
