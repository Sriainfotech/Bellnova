import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Milestone 4: tariffs, quotes, invoices, payments, ledger and settlements.
 * See docs/milestones/MILESTONE_4_PLAN.md.
 *
 * No monetary values are seeded (master instructions: never hard-code fees,
 * commission, settlement frequency, refund rules or contract rates).
 * All amounts are integer paise (bigint).
 *
 * Database-enforced invariants:
 *  - fare_quotes, invoices and ledger_entries are append-only (triggers);
 *  - one invoice per booking; invoice numbers unique;
 *  - gateway events are processed once (unique provider + event id);
 *  - a ledger entry belongs to at most one settlement batch.
 */
export class CreateBillingLedger1796083200000 implements MigrationInterface {
  name = 'CreateBillingLedger1796083200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION billing_block_modification() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION '% is append-only: % is not permitted', TG_TABLE_NAME, TG_OP;
      END
      $$`);
    const appendOnly = async (table: string) => {
      await queryRunner.query(`
        CREATE TRIGGER trg_${table}_append_only BEFORE UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION billing_block_modification()`);
    };

    // --- Tariff plans (versioned; ACTIVE plans are immutable) ---------------------------
    await queryRunner.query(`
      CREATE TABLE tariff_plans (
        id                           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name                         varchar(120) NOT NULL,
        service_category_code        varchar(40)  NOT NULL REFERENCES service_categories (code),
        channel                      varchar(16),
        hospital_organization_id     uuid REFERENCES organizations (id),
        status                       varchar(16)  NOT NULL DEFAULT 'DRAFT',
        currency                     char(3)      NOT NULL DEFAULT 'INR',
        base_fare_paise              bigint       NOT NULL,
        included_km                  numeric(7,2) NOT NULL,
        per_km_paise                 bigint       NOT NULL,
        waiting_free_minutes         integer      NOT NULL,
        waiting_per_minute_paise     bigint       NOT NULL,
        category_multiplier          numeric(5,3) NOT NULL,
        crew_equipment_charge_paise  bigint       NOT NULL,
        night_surcharge_percent      numeric(5,2) NOT NULL,
        night_start                  char(5),
        night_end                    char(5),
        tax_percent                  numeric(5,2) NOT NULL,
        road_factor                  numeric(4,2) NOT NULL,
        created_by_user_id           uuid REFERENCES users (id),
        activated_by_user_id         uuid REFERENCES users (id),
        activated_at                 timestamptz,
        retired_at                   timestamptz,
        created_at                   timestamptz NOT NULL DEFAULT now(),
        updated_at                   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_tariff_status CHECK (status IN ('DRAFT', 'ACTIVE', 'RETIRED')),
        CONSTRAINT ck_tariff_channel CHECK (channel IS NULL OR channel IN ('PATIENT', 'HOSPITAL')),
        CONSTRAINT ck_tariff_contract CHECK (hospital_organization_id IS NULL OR channel = 'HOSPITAL'),
        CONSTRAINT ck_tariff_amounts CHECK (base_fare_paise >= 0 AND per_km_paise >= 0 AND waiting_per_minute_paise >= 0
          AND crew_equipment_charge_paise >= 0 AND included_km >= 0 AND waiting_free_minutes >= 0),
        CONSTRAINT ck_tariff_rates CHECK (category_multiplier > 0 AND night_surcharge_percent >= 0
          AND tax_percent >= 0 AND tax_percent <= 100 AND road_factor >= 1),
        CONSTRAINT ck_tariff_night CHECK ((night_start IS NULL) = (night_end IS NULL)
          AND (night_start IS NULL OR (night_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND night_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')))
      )`);
    // One ACTIVE plan per scope (category + channel + hospital contract).
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_tariff_active_scope ON tariff_plans
        (service_category_code, COALESCE(channel, '*'), COALESCE(hospital_organization_id, '00000000-0000-0000-0000-000000000000'::uuid))
        WHERE status = 'ACTIVE'`);

    // --- Partner agreements ------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE partner_agreements (
        id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id             uuid         NOT NULL REFERENCES organizations (id),
        platform_fee_percent        numeric(5,2) NOT NULL,
        platform_fee_fixed_paise    bigint       NOT NULL,
        settlement_cycle            varchar(20)  NOT NULL,
        settlement_delay_days       integer      NOT NULL,
        status                      varchar(16)  NOT NULL DEFAULT 'ACTIVE',
        effective_from              date         NOT NULL,
        created_by_user_id          uuid REFERENCES users (id),
        retired_at                  timestamptz,
        created_at                  timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_agreement_fee CHECK (platform_fee_percent BETWEEN 0 AND 100 AND platform_fee_fixed_paise >= 0),
        CONSTRAINT ck_agreement_cycle CHECK (settlement_cycle IN ('WEEKLY', 'DAYS_AFTER_TRIP')),
        CONSTRAINT ck_agreement_delay CHECK (settlement_delay_days BETWEEN 0 AND 90),
        CONSTRAINT ck_agreement_status CHECK (status IN ('ACTIVE', 'RETIRED'))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_agreement_active ON partner_agreements (organization_id) WHERE status = 'ACTIVE'`,
    );

    // --- Booking financial state (separate from trip status, M3-D1) -------------------
    await queryRunner.query(`
      CREATE TABLE booking_financials (
        booking_id        uuid PRIMARY KEY REFERENCES bookings (id),
        billing_status    varchar(20) NOT NULL,
        payment_status    varchar(20) NOT NULL DEFAULT 'UNPAID',
        tariff_plan_id    uuid REFERENCES tariff_plans (id),
        needs_review      boolean     NOT NULL DEFAULT false,
        review_reason     varchar(300),
        updated_at        timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_financials_billing CHECK (billing_status IN ('QUOTE_REQUIRED', 'ESTIMATED', 'AWAITING_INVOICE', 'INVOICED', 'NOT_BILLABLE')),
        CONSTRAINT ck_financials_payment CHECK (payment_status IN ('UNPAID', 'PART_PAID', 'PAID', 'ON_CREDIT', 'REFUNDED'))
      )`);

    await queryRunner.query(`
      CREATE TABLE fare_quotes (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id         uuid        NOT NULL REFERENCES bookings (id),
        version            integer     NOT NULL,
        kind               varchar(10) NOT NULL,
        tariff_plan_id     uuid REFERENCES tariff_plans (id),
        inputs             jsonb       NOT NULL,
        lines              jsonb       NOT NULL,
        taxable_paise      bigint      NOT NULL,
        tax_paise          bigint      NOT NULL,
        pass_through_paise bigint      NOT NULL,
        rounding_paise     bigint      NOT NULL,
        total_paise        bigint      NOT NULL,
        currency           char(3)     NOT NULL DEFAULT 'INR',
        reason             varchar(300),
        created_by_user_id uuid,
        created_at         timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_fare_quotes_version UNIQUE (booking_id, version),
        CONSTRAINT ck_fare_quotes_kind CHECK (kind IN ('ESTIMATE', 'FINAL', 'MANUAL')),
        CONSTRAINT ck_fare_quotes_total CHECK (total_paise >= 0 AND total_paise % 100 = 0)
      )`);
    await appendOnly('fare_quotes');

    await queryRunner.query(`
      CREATE TABLE fare_adjustments (
        id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id           uuid        NOT NULL REFERENCES bookings (id),
        kind                 varchar(20) NOT NULL,
        amount_paise         bigint      NOT NULL,
        reason               varchar(300) NOT NULL,
        status               varchar(16) NOT NULL,
        proposed_by_user_id  uuid REFERENCES users (id),
        decided_by_user_id   uuid REFERENCES users (id),
        decided_at           timestamptz,
        created_at           timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_adjustment_kind CHECK (kind IN ('TOLL', 'PARKING', 'ADDITIONAL_CHARGE', 'DISCOUNT', 'CORRECTION')),
        CONSTRAINT ck_adjustment_status CHECK (status IN ('PROPOSED', 'APPROVED', 'REJECTED'))
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_fare_adjustments_booking ON fare_adjustments (booking_id)`,
    );

    // --- Invoices --------------------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE invoice_sequences (
        fiscal_year  varchar(7) PRIMARY KEY,
        last_number  integer    NOT NULL
      )`);
    await queryRunner.query(`
      CREATE TABLE invoices (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        number             varchar(24) NOT NULL,
        booking_id         uuid        NOT NULL REFERENCES bookings (id),
        quote_id           uuid        NOT NULL REFERENCES fare_quotes (id),
        payer_type         varchar(16) NOT NULL,
        hospital_organization_id uuid REFERENCES organizations (id),
        partner_organization_id  uuid REFERENCES organizations (id),
        taxable_paise      bigint      NOT NULL,
        tax_paise          bigint      NOT NULL,
        pass_through_paise bigint      NOT NULL,
        total_paise        bigint      NOT NULL,
        currency           char(3)     NOT NULL DEFAULT 'INR',
        issued_by_user_id  uuid,
        issued_at          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_invoices_number UNIQUE (number),
        CONSTRAINT uq_invoices_booking UNIQUE (booking_id),
        CONSTRAINT ck_invoices_payer CHECK (payer_type IN ('PATIENT', 'HOSPITAL'))
      )`);
    await appendOnly('invoices');

    // --- Payments, refunds, gateway events ------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE payments (
        id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id           uuid        NOT NULL REFERENCES bookings (id),
        invoice_id           uuid REFERENCES invoices (id),
        method               varchar(20) NOT NULL,
        collected_by         varchar(10),
        provider             varchar(30) NOT NULL,
        provider_reference   varchar(100),
        amount_paise         bigint      NOT NULL CHECK (amount_paise > 0),
        refunded_paise       bigint      NOT NULL DEFAULT 0,
        status               varchar(16) NOT NULL,
        recorded_by_user_id  uuid REFERENCES users (id),
        created_at           timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_payments_method CHECK (method IN ('CASH', 'BANK_TRANSFER', 'GATEWAY')),
        -- Cash collected by the crew is held by the partner, not by the platform.
        CONSTRAINT ck_payments_collected_by CHECK ((method = 'CASH') = (collected_by IS NOT NULL) AND (collected_by IS NULL OR collected_by IN ('CREW', 'PLATFORM'))),
        CONSTRAINT ck_payments_status CHECK (status IN ('SUCCEEDED', 'FAILED')),
        CONSTRAINT ck_payments_refund CHECK (refunded_paise >= 0 AND refunded_paise <= amount_paise),
        CONSTRAINT uq_payments_provider_reference UNIQUE (provider, provider_reference)
      )`);
    await queryRunner.query(`CREATE INDEX ix_payments_booking ON payments (booking_id)`);
    await queryRunner.query(`
      CREATE TABLE refunds (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        payment_id          uuid        NOT NULL REFERENCES payments (id),
        amount_paise        bigint      NOT NULL CHECK (amount_paise > 0),
        reason              varchar(300) NOT NULL,
        created_by_user_id  uuid REFERENCES users (id),
        created_at          timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(`
      CREATE TABLE payment_webhook_events (
        id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        provider       varchar(30) NOT NULL,
        event_id       varchar(100) NOT NULL,
        event_type     varchar(60) NOT NULL,
        payload_sha256 char(64)    NOT NULL,
        outcome        varchar(30) NOT NULL,
        received_at    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_webhook_event UNIQUE (provider, event_id)
      )`);

    // --- Ledger and settlements --------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE settlement_batches (
        id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id       uuid        NOT NULL REFERENCES organizations (id),
        cutoff_date           date        NOT NULL,
        status                varchar(16) NOT NULL DEFAULT 'DRAFT',
        total_payable_paise   bigint      NOT NULL,
        entry_count           integer     NOT NULL,
        payout_reference      varchar(100),
        created_by_user_id    uuid REFERENCES users (id),
        approved_by_user_id   uuid REFERENCES users (id),
        paid_by_user_id       uuid REFERENCES users (id),
        created_at            timestamptz NOT NULL DEFAULT now(),
        approved_at           timestamptz,
        paid_at               timestamptz,
        CONSTRAINT ck_settlement_status CHECK (status IN ('DRAFT', 'APPROVED', 'PAID'))
      )`);
    await queryRunner.query(`
      CREATE TABLE ledger_entries (
        id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        booking_id           uuid REFERENCES bookings (id),
        invoice_id           uuid REFERENCES invoices (id),
        payment_id           uuid REFERENCES payments (id),
        refund_id            uuid REFERENCES refunds (id),
        organization_id      uuid REFERENCES organizations (id),
        account              varchar(30) NOT NULL,
        amount_paise         bigint      NOT NULL,
        entry_type           varchar(30) NOT NULL,
        occurred_at          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_ledger_account CHECK (account IN ('CUSTOMER_RECEIVABLE', 'PLATFORM_REVENUE', 'PARTNER_PAYABLE', 'TAX_PAYABLE', 'CASH_AND_BANK'))
      )`);
    await queryRunner.query(`CREATE INDEX ix_ledger_booking ON ledger_entries (booking_id)`);
    await queryRunner.query(
      `CREATE INDEX ix_ledger_partner ON ledger_entries (organization_id, account)`,
    );
    await appendOnly('ledger_entries');
    // Settlement membership lives outside the immutable ledger rows.
    await queryRunner.query(`
      CREATE TABLE settlement_items (
        ledger_entry_id  bigint PRIMARY KEY REFERENCES ledger_entries (id),
        batch_id         uuid   NOT NULL REFERENCES settlement_batches (id)
      )`);

    // --- Permissions ------------------------------------------------------------------------
    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('platform.finance.read',   'Platform-wide: view tariffs, bills, payments, ledgers and settlements'),
        ('platform.finance.manage', 'Platform-wide: manage tariffs, agreements, invoices, payments, refunds and settlements')
    `);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_code)
      SELECT r.id, p.code FROM roles r
        JOIN permissions p ON p.code IN ('platform.finance.read', 'platform.finance.manage')
       WHERE r.code IN ('FINANCE', 'SUPER_ADMIN')`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM permissions WHERE code IN ('platform.finance.read', 'platform.finance.manage')`,
    );
    for (const table of [
      'settlement_items',
      'ledger_entries',
      'settlement_batches',
      'payment_webhook_events',
      'refunds',
      'payments',
      'invoices',
      'invoice_sequences',
      'fare_adjustments',
      'fare_quotes',
      'booking_financials',
      'partner_agreements',
      'tariff_plans',
    ]) {
      await queryRunner.query(`DROP TABLE ${table}`);
    }
    await queryRunner.query('DROP FUNCTION billing_block_modification()');
  }
}
