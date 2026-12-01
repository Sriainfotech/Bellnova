import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Milestone 7c: idempotent dispatch actions.
 *
 * A dispatcher's offer, reassign, override, cancel or fail may be repeated by the client after an
 * ambiguous failure (for example a timeout). The client sends an Idempotency-Key; the first execution
 * stores its response here and a repeat with the same key and the same request returns that response
 * instead of acting twice. Keys are scoped to the person (actor), like booking creation.
 */
export class CreateIdempotentActions1796212800000 implements MigrationInterface {
  name = 'CreateIdempotentActions1796212800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE idempotent_actions (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        actor_user_id    uuid        NOT NULL REFERENCES users (id),
        idempotency_key  varchar(128) NOT NULL,
        action           varchar(40) NOT NULL,
        booking_id       uuid        NOT NULL REFERENCES bookings (id),
        request_hash     char(64)    NOT NULL,
        response         jsonb,
        created_at       timestamptz NOT NULL DEFAULT now(),
        completed_at     timestamptz,
        CONSTRAINT uq_idempotent_actions_key UNIQUE (actor_user_id, idempotency_key)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_idempotent_actions_booking ON idempotent_actions (booking_id, created_at)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE idempotent_actions');
  }
}
