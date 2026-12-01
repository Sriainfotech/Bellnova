import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Milestone 7c: indexes for the Command Centre dashboard (GET /dispatch/overview).
 *
 * Its "last 24 hours" figures look at recent acceptances and recently finished bookings. Without these
 * indexes the queries read every booking and every status change ever recorded, and the dashboard got
 * slower with every day of history (measured: about 50 ms with a small database, about 500 ms after a few
 * thousand bookings). The tables are append-heavy; the indexes are narrow.
 */
export class IndexDashboardQueries1796256000000 implements MigrationInterface {
  name = 'IndexDashboardQueries1796256000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX ix_booking_status_history_status_time ON booking_status_history (to_status, occurred_at)`,
    );
    await queryRunner.query(`CREATE INDEX ix_bookings_updated_at ON bookings (updated_at)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX ix_bookings_updated_at');
    await queryRunner.query('DROP INDEX ix_booking_status_history_status_time');
  }
}
