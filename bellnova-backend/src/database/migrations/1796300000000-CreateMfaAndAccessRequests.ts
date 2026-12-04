import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin / Finance Console, Phase 1 (ADR-004, D-01, D-04):
 *  - TOTP two-step for privileged roles: user_mfa, mfa_backup_codes, mfa_challenges.
 *  - Access and account-recovery requests (AU-12, AU-03): access_requests.
 *  - Permission platform.roles.manage (role matrix, two-step resets, request decisions) for SUPER_ADMIN.
 *  - Notification event STAFF_INVITED (SMS + in-app) for people added to an organisation.
 */
export class CreateMfaAndAccessRequests1796300000000 implements MigrationInterface {
  name = 'CreateMfaAndAccessRequests1796300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE user_mfa (
        user_id            uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
        secret_ciphertext  text,
        enabled_at         timestamptz,
        last_used_step     bigint,
        reset_required     boolean     NOT NULL DEFAULT false,
        reset_reason       varchar(16),
        created_at         timestamptz NOT NULL DEFAULT now(),
        updated_at         timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_user_mfa_reset_reason CHECK (reset_reason IS NULL OR reset_reason IN ('ADMIN_RESET', 'RECOVERY'))
      )`);
    await queryRunner.query(`
      CREATE TABLE mfa_backup_codes (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        code_hash   char(64)    NOT NULL,
        used_at     timestamptz,
        created_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_mfa_backup_code UNIQUE (user_id, code_hash)
      )`);
    await queryRunner.query(`
      CREATE TABLE mfa_challenges (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id      uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        purpose      varchar(8)  NOT NULL,
        device_name  varchar(100),
        attempts     integer     NOT NULL DEFAULT 0,
        expires_at   timestamptz NOT NULL,
        consumed_at  timestamptz,
        created_at   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_mfa_challenge_purpose CHECK (purpose IN ('LOGIN', 'ENROL'))
      )`);
    await queryRunner.query('CREATE INDEX ix_mfa_challenges_user ON mfa_challenges (user_id)');
    await queryRunner.query(`
      CREATE TABLE access_requests (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        kind                varchar(10)  NOT NULL,
        user_id             uuid REFERENCES users (id),
        phone_e164          varchar(16),
        screen_id           varchar(10),
        reason              varchar(300),
        status              varchar(10)  NOT NULL DEFAULT 'PENDING',
        decided_by_user_id  uuid REFERENCES users (id),
        decided_at          timestamptz,
        decision_reason     varchar(500),
        created_at          timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_access_requests_kind CHECK (kind IN ('ACCESS', 'RECOVERY')),
        CONSTRAINT ck_access_requests_status CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
        CONSTRAINT ck_access_requests_subject CHECK (
          (kind = 'ACCESS' AND user_id IS NOT NULL AND screen_id IS NOT NULL) OR
          (kind = 'RECOVERY' AND phone_e164 IS NOT NULL))
      )`);
    await queryRunner.query(
      'CREATE INDEX ix_access_requests_status ON access_requests (status, created_at DESC)',
    );

    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('platform.roles.manage', 'Platform-wide: edit the role permission matrix, reset two-step verification, decide access and recovery requests')`);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_code)
      SELECT r.id, 'platform.roles.manage' FROM roles r WHERE r.code = 'SUPER_ADMIN'`);

    // Draft English wording (OQ-021): no personal data, only the organisation name.
    await queryRunner.query(
      `INSERT INTO notification_templates (event_code, channel, language, version, title, body, status, activated_at)
       VALUES ('STAFF_INVITED', 'SMS', 'en', 1, NULL, $1, 'ACTIVE', now()),
              ('STAFF_INVITED', 'IN_APP', 'en', 1, $2, $1, 'ACTIVE', now())`,
      [
        'You have been added to {{organizationName}} on Bellnova. Sign in with this mobile number.',
        'Welcome to Bellnova',
      ],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM notifications WHERE template_id IN (SELECT id FROM notification_templates WHERE event_code = 'STAFF_INVITED')`,
    );
    await queryRunner.query(
      `DELETE FROM notification_templates WHERE event_code = 'STAFF_INVITED'`,
    );
    await queryRunner.query(`DELETE FROM permissions WHERE code = 'platform.roles.manage'`);
    await queryRunner.query('DROP TABLE access_requests');
    await queryRunner.query('DROP TABLE mfa_challenges');
    await queryRunner.query('DROP TABLE mfa_backup_codes');
    await queryRunner.query('DROP TABLE user_mfa');
  }
}
