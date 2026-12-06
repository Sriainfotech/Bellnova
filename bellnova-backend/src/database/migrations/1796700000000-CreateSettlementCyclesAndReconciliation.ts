import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin / Finance Console, Phase 5: settlement cycles and reconciliation.
 *  - settlement_cycles group the per-partner batches (D-21). The period and the payout date are chosen by finance;
 *    nothing here ships a default.
 *  - settlement_batches: cycle link, hold flag and reason, adjustment total.
 *  - settlement_adjustments: signed corrections on a DRAFT batch, posted as new ledger entries on approval.
 *  - recon_imports (one row per gateway file, unique by SHA-256), recon_rows, recon_exceptions (D-22).
 *  - idempotent_actions: booking_id becomes optional and subject_id is added, so cycle and batch actions use the
 *    same table as booking actions (existing rows and callers are unchanged).
 * No fare, tax, fee, payout date or other business value is inserted (rule 3). Existing permissions are reused.
 * down() drops the new tables and columns. Settlement batches keep their rows; cycle links, holds and adjustment
 * records are lost, so take a backup before reverting on real data. idempotent_actions rows without a booking are
 * removed because the old shape cannot hold them.
 */
export class CreateSettlementCyclesAndReconciliation1796700000000 implements MigrationInterface {
  name = 'CreateSettlementCyclesAndReconciliation1796700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE settlement_cycles (
        id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        period_start          date        NOT NULL,
        period_end            date        NOT NULL,
        payout_date           date        NOT NULL,
        status                varchar(16) NOT NULL DEFAULT 'OPEN',
        created_by_user_id    uuid        NOT NULL REFERENCES users (id),
        calculated_by_user_id uuid REFERENCES users (id),
        approved_by_user_id   uuid REFERENCES users (id),
        paid_by_user_id       uuid REFERENCES users (id),
        bank_reference        varchar(100),
        bank_adapter          varchar(40),
        created_at            timestamptz NOT NULL DEFAULT now(),
        calculated_at         timestamptz,
        approved_at           timestamptz,
        paid_at               timestamptz,
        CONSTRAINT ck_settlement_cycle_status CHECK (status IN ('OPEN', 'CALCULATED', 'APPROVED', 'PAID')),
        CONSTRAINT ck_settlement_cycle_period CHECK (period_end >= period_start),
        CONSTRAINT ck_settlement_cycle_payout CHECK (payout_date >= period_end)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_settlement_cycles_created ON settlement_cycles (created_at DESC)`,
    );

    await queryRunner.query(`
      ALTER TABLE settlement_batches
        ADD COLUMN cycle_id         uuid REFERENCES settlement_cycles (id),
        ADD COLUMN held             boolean NOT NULL DEFAULT false,
        ADD COLUMN hold_reason      varchar(500),
        ADD COLUMN adjustment_paise bigint  NOT NULL DEFAULT 0,
        ADD CONSTRAINT ck_settlement_hold_reason CHECK (NOT held OR hold_reason IS NOT NULL)`);
    await queryRunner.query(
      `CREATE INDEX ix_settlement_batches_cycle ON settlement_batches (cycle_id)`,
    );
    // One batch per partner in a cycle: calculating twice cannot duplicate.
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_settlement_batch_cycle_partner ON settlement_batches (cycle_id, organization_id)
         WHERE cycle_id IS NOT NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE settlement_adjustments (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        batch_id           uuid        NOT NULL REFERENCES settlement_batches (id),
        amount_paise       bigint      NOT NULL,
        reason             varchar(500) NOT NULL,
        created_by_user_id uuid        NOT NULL REFERENCES users (id),
        created_at         timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_settlement_adjustment_amount CHECK (amount_paise <> 0)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_settlement_adjustments_batch ON settlement_adjustments (batch_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE recon_imports (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        file_name          varchar(200) NOT NULL,
        sha256             char(64)    NOT NULL,
        row_count          integer     NOT NULL,
        matched_count      integer     NOT NULL,
        exception_count    integer     NOT NULL,
        imported_by_user_id uuid       NOT NULL REFERENCES users (id),
        imported_at        timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_recon_imports_sha UNIQUE (sha256)
      )`);
    await queryRunner.query(`
      CREATE TABLE recon_rows (
        id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        import_id           uuid        NOT NULL REFERENCES recon_imports (id),
        line_number         integer     NOT NULL,
        provider_reference  varchar(100) NOT NULL,
        amount_paise        bigint      NOT NULL,
        settled_on          date        NOT NULL,
        matched_payment_id  uuid REFERENCES payments (id),
        CONSTRAINT uq_recon_rows_ref UNIQUE (import_id, provider_reference)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_recon_rows_payment ON recon_rows (matched_payment_id)`,
    );
    await queryRunner.query(`
      CREATE TABLE recon_exceptions (
        id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        import_id               uuid        NOT NULL REFERENCES recon_imports (id),
        kind                    varchar(24) NOT NULL,
        provider_reference      varchar(100) NOT NULL,
        booking_id              uuid REFERENCES bookings (id),
        file_amount_paise       bigint      NOT NULL,
        payment_amount_paise    bigint,
        details                 varchar(300) NOT NULL,
        status                  varchar(12) NOT NULL DEFAULT 'OPEN',
        resolution_action       varchar(30),
        resolution_reason       varchar(500),
        resolution_adjustment_id uuid REFERENCES ledger_adjustments (id),
        resolved_by_user_id     uuid REFERENCES users (id),
        resolved_at             timestamptz,
        created_at              timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_recon_exception_kind CHECK (kind IN ('UNKNOWN_REFERENCE', 'AMOUNT_MISMATCH', 'NOT_CAPTURED')),
        CONSTRAINT ck_recon_exception_status CHECK (status IN ('OPEN', 'RESOLVED')),
        CONSTRAINT ck_recon_exception_resolved CHECK (
          status = 'OPEN' OR (resolution_action IS NOT NULL AND resolution_reason IS NOT NULL AND resolved_by_user_id IS NOT NULL))
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_recon_exceptions_status ON recon_exceptions (status, created_at DESC)`,
    );

    // Cycle and batch actions have no booking: make the booking optional and add a subject.
    await queryRunner.query(`
      ALTER TABLE idempotent_actions
        ALTER COLUMN booking_id DROP NOT NULL,
        ADD COLUMN subject_id uuid,
        ADD CONSTRAINT ck_idempotent_actions_subject CHECK (booking_id IS NOT NULL OR subject_id IS NOT NULL)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM idempotent_actions WHERE booking_id IS NULL`);
    await queryRunner.query(`
      ALTER TABLE idempotent_actions
        DROP CONSTRAINT ck_idempotent_actions_subject,
        DROP COLUMN subject_id,
        ALTER COLUMN booking_id SET NOT NULL`);
    await queryRunner.query(`DROP TABLE recon_exceptions`);
    await queryRunner.query(`DROP TABLE recon_rows`);
    await queryRunner.query(`DROP TABLE recon_imports`);
    await queryRunner.query(`DROP TABLE settlement_adjustments`);
    await queryRunner.query(`DROP INDEX uq_settlement_batch_cycle_partner`);
    await queryRunner.query(`DROP INDEX ix_settlement_batches_cycle`);
    await queryRunner.query(`
      ALTER TABLE settlement_batches
        DROP CONSTRAINT ck_settlement_hold_reason,
        DROP COLUMN adjustment_paise,
        DROP COLUMN hold_reason,
        DROP COLUMN held,
        DROP COLUMN cycle_id`);
    await queryRunner.query(`DROP TABLE settlement_cycles`);
  }
}
