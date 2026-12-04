import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin / Finance Console, Phase 3: compliance operations and configuration.
 *  - organizations.status gains SETUP_PENDING (a hospital that has no portal admin yet, D-12).
 *  - hospital_departments (D-12).
 *  - service_zones: names only, no geometry and no dispatch effect (D-13).
 *  - platform_settings: a fixed list of known keys. They start with a NULL value and is_placeholder = true:
 *    no business value ships in a migration (rule 3).
 *  - config_change_requests: every change to zones, categories and settings goes through one (D-14).
 *  - job_runs: one row per scheduled job run, written by the advisory-locked job runner (D-26, ADR-007).
 *  - notification_templates: the EMAIL channel (D-15).
 *  - Permissions platform.config.read, .propose, .approve.
 * down() turns SETUP_PENDING organisations into SUSPENDED (they could not sign in before either) and removes
 * EMAIL templates and their outbox rows, so the whole history can be reverted with data in place.
 */
export class CreatePlatformConfigAndHospitals1796500000000 implements MigrationInterface {
  name = 'CreatePlatformConfigAndHospitals1796500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE organizations DROP CONSTRAINT ck_organizations_status`);
    await queryRunner.query(`
      ALTER TABLE organizations ADD CONSTRAINT ck_organizations_status
        CHECK (status IN ('ACTIVE', 'SUSPENDED', 'SETUP_PENDING'))`);

    await queryRunner.query(`
      CREATE TABLE hospital_departments (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id  uuid         NOT NULL REFERENCES organizations (id),
        name             varchar(120) NOT NULL,
        created_by_user_id uuid REFERENCES users (id),
        created_at       timestamptz  NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_hospital_departments_name ON hospital_departments (organization_id, lower(name))`,
    );

    await queryRunner.query(`
      CREATE TABLE service_zones (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name        varchar(160) NOT NULL,
        status      varchar(16)  NOT NULL DEFAULT 'PUBLISHED',
        created_at  timestamptz  NOT NULL DEFAULT now(),
        updated_at  timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_service_zones_status CHECK (status IN ('PUBLISHED', 'RETIRED'))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_service_zones_name ON service_zones (lower(name))`,
    );

    await queryRunner.query(`
      CREATE TABLE platform_settings (
        key            varchar(80) PRIMARY KEY,
        value          jsonb,
        is_placeholder boolean     NOT NULL DEFAULT true,
        open_question  varchar(20),
        updated_at     timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(`
      INSERT INTO platform_settings (key, value, is_placeholder, open_question) VALUES
        ('OFFER_RESPONSE_TIMEOUT_SECONDS', NULL, true, 'OQ-020'),
        ('DISPATCH_RANKING_WEIGHTS',       NULL, true, 'OQ-020')`);

    await queryRunner.query(`
      CREATE TABLE config_change_requests (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        target           varchar(16) NOT NULL,
        action           varchar(16) NOT NULL,
        payload          jsonb       NOT NULL,
        reason           varchar(500) NOT NULL,
        sign_off_reference varchar(120) NOT NULL,
        status           varchar(20) NOT NULL DEFAULT 'PENDING_APPROVAL',
        proposed_by      uuid        NOT NULL REFERENCES users (id),
        proposed_at      timestamptz NOT NULL DEFAULT now(),
        decided_by       uuid        REFERENCES users (id),
        decided_at       timestamptz,
        decision_reason  varchar(500),
        CONSTRAINT ck_config_requests_target CHECK (target IN ('ZONE', 'CATEGORY', 'SETTING')),
        CONSTRAINT ck_config_requests_action CHECK (action IN ('CREATE', 'UPDATE')),
        CONSTRAINT ck_config_requests_status CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED'))
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_config_requests_status ON config_change_requests (status, proposed_at DESC)`,
    );

    await queryRunner.query(`
      CREATE TABLE job_runs (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        job_key      varchar(80) NOT NULL,
        started_at   timestamptz NOT NULL DEFAULT now(),
        finished_at  timestamptz,
        outcome      varchar(16) NOT NULL DEFAULT 'RUNNING',
        trigger      varchar(16) NOT NULL DEFAULT 'SCHEDULED',
        summary      jsonb,
        CONSTRAINT ck_job_runs_outcome CHECK (outcome IN ('RUNNING', 'COMPLETED', 'FAILED', 'SKIPPED')),
        CONSTRAINT ck_job_runs_trigger CHECK (trigger IN ('SCHEDULED', 'MANUAL'))
      )`);
    await queryRunner.query(`CREATE INDEX ix_job_runs_key ON job_runs (job_key, started_at DESC)`);

    await queryRunner.query(
      `ALTER TABLE notification_templates DROP CONSTRAINT ck_template_channel`,
    );
    await queryRunner.query(`
      ALTER TABLE notification_templates ADD CONSTRAINT ck_template_channel
        CHECK (channel IN ('SMS', 'PUSH', 'IN_APP', 'EMAIL'))`);

    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('platform.config.read',    'Platform-wide: view zones, categories, settings and change requests'),
        ('platform.config.propose', 'Platform-wide: propose a configuration change'),
        ('platform.config.approve', 'Platform-wide: approve or reject a configuration change')`);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_code)
      SELECT r.id, p.code FROM roles r
        JOIN permissions p ON p.code IN ('platform.config.read', 'platform.config.propose', 'platform.config.approve')
       WHERE r.code = 'SUPER_ADMIN'`);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_code)
      SELECT r.id, 'platform.config.read' FROM roles r WHERE r.code = 'COMPLIANCE_QUALITY'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM permissions WHERE code IN
        ('platform.config.read', 'platform.config.propose', 'platform.config.approve')`);
    await queryRunner.query(`DELETE FROM notifications WHERE channel = 'EMAIL'`);
    await queryRunner.query(`DELETE FROM notification_templates WHERE channel = 'EMAIL'`);
    await queryRunner.query(
      `ALTER TABLE notification_templates DROP CONSTRAINT ck_template_channel`,
    );
    await queryRunner.query(`
      ALTER TABLE notification_templates ADD CONSTRAINT ck_template_channel
        CHECK (channel IN ('SMS', 'PUSH', 'IN_APP'))`);
    await queryRunner.query('DROP TABLE job_runs');
    await queryRunner.query('DROP TABLE config_change_requests');
    await queryRunner.query('DROP TABLE platform_settings');
    await queryRunner.query('DROP TABLE service_zones');
    await queryRunner.query('DROP TABLE hospital_departments');
    await queryRunner.query(
      `UPDATE organizations SET status = 'SUSPENDED' WHERE status = 'SETUP_PENDING'`,
    );
    await queryRunner.query(`ALTER TABLE organizations DROP CONSTRAINT ck_organizations_status`);
    await queryRunner.query(`
      ALTER TABLE organizations ADD CONSTRAINT ck_organizations_status
        CHECK (status IN ('ACTIVE', 'SUSPENDED'))`);
  }
}
