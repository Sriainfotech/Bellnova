import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin / Finance Console, Phase 4: finance core.
 *  - tariff_plans: PENDING_SIGNOFF and APPROVED, version label (groups the plans of one version, D-16), sign-off
 *    reference, who and when, effective date, and `is_placeholder` (set only by the local demo seed).
 *  - partner_agreements: `is_placeholder`.
 *  - payments: AUTHORISED (D-18), `captured_at`, `failure_reason`, `retry_link_sent_at`.
 *  - document_sequences: numbers for credit notes and hospital invoices (invoices keep `invoice_sequences`).
 *  - credit_notes (append-only), hospital_invoices and their lines, ledger_adjustments and
 *    ledger_entries.adjustment_id (D-20). Every row refers to a booking by id and copies nothing from it.
 *  - Setting CANCELLATION_FEE_RULE with NO value: no fare, tax, fee or cancellation value ships in a migration (rule 3).
 *  - Permission platform.finance.approve for SUPER_ADMIN and FINANCE.
 *  - Notification event PAYMENT_RETRY_LINK (SMS + in-app), draft English wording (OQ-021), no link and no personal data.
 * down() puts tariffs in review back to DRAFT, removes AUTHORISED payments (they never reached the ledger) and drops
 * the new tables. Ledger rows stay (the ledger is append-only) and lose only their adjustment link; credit notes,
 * hospital invoices and adjustment records are lost, so take a backup before reverting on real data.
 */
export class ExtendFinanceConsole1796600000000 implements MigrationInterface {
  name = 'ExtendFinanceConsole1796600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // --- Tariff plans ------------------------------------------------------------------------
    await queryRunner.query(`ALTER TABLE tariff_plans DROP CONSTRAINT ck_tariff_status`);
    await queryRunner.query(`
      ALTER TABLE tariff_plans
        ADD COLUMN version_label           varchar(60),
        ADD COLUMN signoff_reference       varchar(200),
        ADD COLUMN signed_off_by_user_id   uuid REFERENCES users (id),
        ADD COLUMN signed_off_at           timestamptz,
        ADD COLUMN effective_from          date,
        ADD COLUMN is_placeholder          boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`
      ALTER TABLE tariff_plans
        ADD CONSTRAINT ck_tariff_status
          CHECK (status IN ('DRAFT', 'PENDING_SIGNOFF', 'APPROVED', 'ACTIVE', 'RETIRED')),
        ADD CONSTRAINT ck_tariff_signoff
          CHECK (status <> 'APPROVED' OR (signoff_reference IS NOT NULL AND effective_from IS NOT NULL))`);
    await queryRunner.query(
      `CREATE INDEX ix_tariff_version_label ON tariff_plans (version_label) WHERE version_label IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE partner_agreements ADD COLUMN is_placeholder boolean NOT NULL DEFAULT false`,
    );

    // --- Payments ------------------------------------------------------------------------------
    await queryRunner.query(`ALTER TABLE payments DROP CONSTRAINT ck_payments_status`);
    await queryRunner.query(`
      ALTER TABLE payments
        ADD COLUMN captured_at         timestamptz,
        ADD COLUMN failure_reason      varchar(200),
        ADD COLUMN retry_link_sent_at  timestamptz,
        ADD CONSTRAINT ck_payments_status CHECK (status IN ('AUTHORISED', 'SUCCEEDED', 'FAILED'))`);

    // --- Numbers for documents that are not customer invoices ------------------------------------
    await queryRunner.query(`
      CREATE TABLE document_sequences (
        kind         varchar(20) NOT NULL,
        fiscal_year  varchar(9)  NOT NULL,
        last_number  integer     NOT NULL,
        PRIMARY KEY (kind, fiscal_year),
        CONSTRAINT ck_document_sequences_kind CHECK (kind IN ('CREDIT_NOTE', 'HOSPITAL_INVOICE'))
      )`);

    // --- Credit notes (one per refund) --------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE credit_notes (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        number              varchar(24)  NOT NULL,
        booking_id          uuid         NOT NULL REFERENCES bookings (id),
        invoice_id          uuid         NOT NULL REFERENCES invoices (id),
        refund_id           uuid         REFERENCES refunds (id),
        amount_paise        bigint       NOT NULL CHECK (amount_paise > 0),
        reason              varchar(300) NOT NULL,
        issued_by_user_id   uuid REFERENCES users (id),
        issued_at           timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_credit_notes_number UNIQUE (number),
        CONSTRAINT uq_credit_notes_refund UNIQUE (refund_id)
      )`);
    await queryRunner.query(`CREATE INDEX ix_credit_notes_booking ON credit_notes (booking_id)`);
    await queryRunner.query(`
      CREATE TRIGGER trg_credit_notes_append_only BEFORE UPDATE OR DELETE ON credit_notes
      FOR EACH ROW EXECUTE FUNCTION billing_block_modification()`);

    // --- Hospital (institutional) invoices ------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE hospital_invoices (
        id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        number                    varchar(24),
        hospital_organization_id  uuid        NOT NULL REFERENCES organizations (id),
        period_start              date        NOT NULL,
        period_end                date        NOT NULL,
        status                    varchar(10) NOT NULL DEFAULT 'DRAFT',
        total_paise               bigint      NOT NULL CHECK (total_paise >= 0),
        paid_reference            varchar(100),
        created_by_user_id        uuid REFERENCES users (id),
        issued_by_user_id         uuid REFERENCES users (id),
        issued_at                 timestamptz,
        paid_by_user_id           uuid REFERENCES users (id),
        paid_at                   timestamptz,
        created_at                timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_hospital_invoices_status CHECK (status IN ('DRAFT', 'ISSUED', 'PAID')),
        CONSTRAINT ck_hospital_invoices_period CHECK (period_end >= period_start),
        CONSTRAINT ck_hospital_invoices_number CHECK ((status = 'DRAFT') = (number IS NULL)),
        CONSTRAINT uq_hospital_invoices_number UNIQUE (number)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_hospital_invoices_hospital ON hospital_invoices (hospital_organization_id, period_start)`,
    );
    await queryRunner.query(`
      CREATE TABLE hospital_invoice_lines (
        hospital_invoice_id  uuid   NOT NULL REFERENCES hospital_invoices (id),
        booking_id           uuid   NOT NULL REFERENCES bookings (id),
        invoice_id           uuid   NOT NULL REFERENCES invoices (id),
        amount_paise         bigint NOT NULL CHECK (amount_paise >= 0),
        PRIMARY KEY (hospital_invoice_id, booking_id),
        CONSTRAINT uq_hospital_invoice_lines_booking UNIQUE (booking_id)
      )`);

    // --- Manual ledger adjustments --------------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE ledger_adjustments (
        id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id        uuid REFERENCES bookings (id),
        reason            varchar(500) NOT NULL,
        lines             jsonb        NOT NULL,
        status            varchar(10)  NOT NULL DEFAULT 'PENDING',
        created_by        uuid         NOT NULL REFERENCES users (id),
        approved_by       uuid REFERENCES users (id),
        decided_at        timestamptz,
        decision_reason   varchar(500),
        created_at        timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_ledger_adjustments_status CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED'))
      )`);
    await queryRunner.query(
      `ALTER TABLE ledger_entries ADD COLUMN adjustment_id uuid REFERENCES ledger_adjustments (id)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_ledger_adjustment ON ledger_entries (adjustment_id) WHERE adjustment_id IS NOT NULL`,
    );

    // --- Setting and permission (no values) -------------------------------------------------------------
    await queryRunner.query(`
      INSERT INTO platform_settings (key, value, is_placeholder, open_question) VALUES
        ('CANCELLATION_FEE_RULE', NULL, true, 'OQ-019')`);
    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('platform.finance.approve', 'Platform-wide: sign off and publish tariffs, approve ledger adjustments and finance settings')`);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_code)
      SELECT r.id, 'platform.finance.approve' FROM roles r WHERE r.code IN ('SUPER_ADMIN', 'FINANCE')`);

    // Draft wording, as for STAFF_INVITED in Phase 1. The patient app has no payment screen yet, so no link is promised.
    await queryRunner.query(
      `INSERT INTO notification_templates (event_code, channel, language, version, title, body, status, activated_at)
       VALUES ('PAYMENT_RETRY_LINK', 'SMS', 'en', 1, NULL, $1, 'ACTIVE', now()),
              ('PAYMENT_RETRY_LINK', 'IN_APP', 'en', 1, $2, $1, 'ACTIVE', now())`,
      [
        'Your payment of {{amount}} for booking {{reference}} did not go through. Please try again from the Bellnova app.',
        'Payment did not go through',
      ],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM notifications WHERE template_id IN (SELECT id FROM notification_templates WHERE event_code = 'PAYMENT_RETRY_LINK')`,
    );
    await queryRunner.query(
      `DELETE FROM notification_templates WHERE event_code = 'PAYMENT_RETRY_LINK'`,
    );
    await queryRunner.query(`DELETE FROM permissions WHERE code = 'platform.finance.approve'`);
    await queryRunner.query(`DELETE FROM platform_settings WHERE key = 'CANCELLATION_FEE_RULE'`);

    await queryRunner.query(`DROP INDEX ix_ledger_adjustment`);
    await queryRunner.query(`ALTER TABLE ledger_entries DROP COLUMN adjustment_id`);
    await queryRunner.query(`DROP TABLE ledger_adjustments`);
    await queryRunner.query(`DROP TABLE hospital_invoice_lines`);
    await queryRunner.query(`DROP TABLE hospital_invoices`);
    await queryRunner.query(`DROP TRIGGER trg_credit_notes_append_only ON credit_notes`);
    await queryRunner.query(`DROP TABLE credit_notes`);
    await queryRunner.query(`DROP TABLE document_sequences`);

    await queryRunner.query(`DELETE FROM payments WHERE status = 'AUTHORISED'`);
    await queryRunner.query(`
      ALTER TABLE payments
        DROP CONSTRAINT ck_payments_status,
        DROP COLUMN retry_link_sent_at,
        DROP COLUMN failure_reason,
        DROP COLUMN captured_at,
        ADD CONSTRAINT ck_payments_status CHECK (status IN ('SUCCEEDED', 'FAILED'))`);

    await queryRunner.query(`ALTER TABLE partner_agreements DROP COLUMN is_placeholder`);
    await queryRunner.query(
      `UPDATE tariff_plans SET status = 'DRAFT' WHERE status IN ('PENDING_SIGNOFF', 'APPROVED')`,
    );
    await queryRunner.query(`DROP INDEX ix_tariff_version_label`);
    await queryRunner.query(`
      ALTER TABLE tariff_plans
        DROP CONSTRAINT ck_tariff_signoff,
        DROP CONSTRAINT ck_tariff_status,
        DROP COLUMN is_placeholder,
        DROP COLUMN effective_from,
        DROP COLUMN signed_off_at,
        DROP COLUMN signed_off_by_user_id,
        DROP COLUMN signoff_reference,
        DROP COLUMN version_label,
        ADD CONSTRAINT ck_tariff_status CHECK (status IN ('DRAFT', 'ACTIVE', 'RETIRED'))`);
  }
}
