import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Milestone 1, Tasks 5–6: identity, organisations, RBAC, OTP authentication,
 * sessions and the append-only audit log.
 *
 * Seed data:
 *  - Roles: the 10 DRD §2 roles (decision OQ-003, 2026-11-27).
 *  - Permissions: ONLY those needed by Milestone 1 endpoints, mapped from the
 *    DRD §2 "typical permissions" table. Booking, dispatch, finance and other
 *    permissions are added by the migrations of those modules.
 *  - The single PLATFORM organisation ("Bellnova Operations") that holds
 *    command-centre, compliance, finance and super-admin memberships.
 *
 * `is_privileged` marks roles proposed for MFA (OQ-007, still open); it is
 * informational until the MFA method is approved.
 */
export class CreateIdentityAccessAndAudit1795766400000 implements MigrationInterface {
  name = 'CreateIdentityAccessAndAudit1795766400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // --- Users ---------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE users (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        phone_e164    varchar(16)  NOT NULL,
        display_name  varchar(120),
        status        varchar(16)  NOT NULL DEFAULT 'ACTIVE',
        created_at    timestamptz  NOT NULL DEFAULT now(),
        updated_at    timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_users_phone_e164 UNIQUE (phone_e164),
        CONSTRAINT ck_users_phone_e164 CHECK (phone_e164 ~ '^\\+[1-9][0-9]{7,14}$'),
        CONSTRAINT ck_users_status CHECK (status IN ('ACTIVE', 'SUSPENDED'))
      )`);

    // --- Organisations -------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE organizations (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name        varchar(200) NOT NULL,
        type        varchar(20)  NOT NULL,
        status      varchar(16)  NOT NULL DEFAULT 'ACTIVE',
        created_at  timestamptz  NOT NULL DEFAULT now(),
        updated_at  timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_organizations_type CHECK (type IN ('PLATFORM', 'HOSPITAL', 'FLEET_PARTNER')),
        CONSTRAINT ck_organizations_status CHECK (status IN ('ACTIVE', 'SUSPENDED'))
      )`);
    // Exactly one PLATFORM (Bellnova operations) organisation may exist.
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_organizations_single_platform ON organizations (type) WHERE type = 'PLATFORM'`,
    );

    // --- Roles and permissions -----------------------------------------------
    await queryRunner.query(`
      CREATE TABLE roles (
        id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        code           varchar(40)  NOT NULL,
        name           varchar(80)  NOT NULL,
        scope          varchar(20)  NOT NULL,
        is_privileged  boolean      NOT NULL DEFAULT false,
        description    text         NOT NULL,
        created_at     timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_roles_code UNIQUE (code),
        CONSTRAINT ck_roles_scope CHECK (scope IN ('PERSONAL', 'PLATFORM', 'HOSPITAL', 'FLEET_PARTNER'))
      )`);
    await queryRunner.query(`
      CREATE TABLE permissions (
        code         varchar(80) PRIMARY KEY,
        description  text NOT NULL
      )`);
    await queryRunner.query(`
      CREATE TABLE role_permissions (
        role_id          uuid        NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
        permission_code  varchar(80) NOT NULL REFERENCES permissions (code) ON DELETE CASCADE,
        PRIMARY KEY (role_id, permission_code)
      )`);

    // --- Memberships ---------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE organization_memberships (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id             uuid        NOT NULL REFERENCES users (id),
        organization_id     uuid        NOT NULL REFERENCES organizations (id),
        status              varchar(16) NOT NULL DEFAULT 'ACTIVE',
        created_by_user_id  uuid        REFERENCES users (id),
        created_at          timestamptz NOT NULL DEFAULT now(),
        updated_at          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_memberships_user_org UNIQUE (user_id, organization_id),
        CONSTRAINT ck_memberships_status CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED'))
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_memberships_organization ON organization_memberships (organization_id)`,
    );
    await queryRunner.query(`
      CREATE TABLE membership_roles (
        membership_id  uuid NOT NULL REFERENCES organization_memberships (id) ON DELETE CASCADE,
        role_id        uuid NOT NULL REFERENCES roles (id),
        PRIMARY KEY (membership_id, role_id)
      )`);

    // --- OTP challenges and sessions ----------------------------------------
    await queryRunner.query(`
      CREATE TABLE otp_challenges (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        phone_e164   varchar(16) NOT NULL,
        code_hash    char(64)    NOT NULL,
        expires_at   timestamptz NOT NULL,
        attempts     integer     NOT NULL DEFAULT 0,
        consumed_at  timestamptz,
        created_at   timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_otp_challenges_phone_created ON otp_challenges (phone_e164, created_at DESC)`,
    );
    await queryRunner.query(`
      CREATE TABLE auth_sessions (
        id                           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id                      uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        refresh_token_hash           char(64)    NOT NULL,
        previous_refresh_token_hash  char(64),
        device_name                  varchar(100),
        created_at                   timestamptz NOT NULL DEFAULT now(),
        last_used_at                 timestamptz NOT NULL DEFAULT now(),
        expires_at                   timestamptz NOT NULL,
        revoked_at                   timestamptz,
        revoked_reason               varchar(40),
        CONSTRAINT uq_auth_sessions_refresh UNIQUE (refresh_token_hash)
      )`);
    await queryRunner.query(`CREATE INDEX ix_auth_sessions_user ON auth_sessions (user_id)`);
    await queryRunner.query(
      `CREATE INDEX ix_auth_sessions_previous_refresh ON auth_sessions (previous_refresh_token_hash)`,
    );

    // --- Audit log (append-only, hash-chained) -------------------------------
    // No foreign keys: audit records must outlive the records they describe.
    await queryRunner.query(`
      CREATE TABLE audit_logs (
        sequence           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        id                 uuid         NOT NULL,
        occurred_at        timestamptz  NOT NULL,
        actor_user_id      uuid,
        action             varchar(100) NOT NULL,
        entity_type        varchar(60)  NOT NULL,
        entity_id          varchar(64),
        organization_id    uuid,
        reason             varchar(500),
        correlation_id     varchar(128),
        platform_override  boolean      NOT NULL DEFAULT false,
        metadata           jsonb        NOT NULL DEFAULT '{}'::jsonb,
        previous_hash      char(64),
        hash               char(64)     NOT NULL,
        CONSTRAINT uq_audit_logs_id UNIQUE (id)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_audit_logs_org_sequence ON audit_logs (organization_id, sequence DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_audit_logs_entity ON audit_logs (entity_type, entity_id)`,
    );
    await queryRunner.query(`CREATE INDEX ix_audit_logs_actor ON audit_logs (actor_user_id)`);
    await queryRunner.query(`
      CREATE FUNCTION audit_logs_block_modification() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'audit_logs is append-only: % is not permitted', TG_OP;
      END
      $$`);
    await queryRunner.query(`
      CREATE TRIGGER trg_audit_logs_block_update_delete
      BEFORE UPDATE OR DELETE ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION audit_logs_block_modification()`);
    await queryRunner.query(`
      CREATE TRIGGER trg_audit_logs_block_truncate
      BEFORE TRUNCATE ON audit_logs
      FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_block_modification()`);

    // --- Seed: DRD §2 roles --------------------------------------------------
    await queryRunner.query(`
      INSERT INTO roles (code, name, scope, is_privileged, description) VALUES
        ('PATIENT',             'Patient / Attendant',    'PERSONAL',      false, 'Create bookings; view own trips, invoices and support'),
        ('DRIVER_EMT',          'Driver / EMT',           'FLEET_PARTNER', false, 'Receive assigned jobs; trip states; incident report; navigation'),
        ('FLEET_OWNER',         'Fleet Owner',            'FLEET_PARTNER', false, 'Manage own vehicles, crews, documents and settlements'),
        ('HOSPITAL_DESK_AGENT', 'Hospital Desk Agent',    'HOSPITAL',      false, 'Create and track bookings for authorized hospital'),
        ('HOSPITAL_ADMIN',      'Hospital Administrator', 'HOSPITAL',      true,  'Manage hospital users, reports, contracts and billing'),
        ('DISPATCHER',          'Dispatcher',             'PLATFORM',      false, 'View dispatch queue; assign/reassign; communicate'),
        ('SHIFT_SUPERVISOR',    'Shift Supervisor',       'PLATFORM',      true,  'Override assignment with reason; escalations; audit review'),
        ('COMPLIANCE_QUALITY',  'Compliance / Quality',   'PLATFORM',      true,  'Approve partner credentials; inspect incidents and scorecards'),
        ('FINANCE',             'Finance',                'PLATFORM',      true,  'Tariffs, receipts, partner payouts, reconciliation'),
        ('SUPER_ADMIN',         'Super Admin',            'PLATFORM',      true,  'System configuration, city boundaries, access and audit')
    `);

    // --- Seed: Milestone 1 permissions ---------------------------------------
    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('organizations.read',            'View details of an organisation the user belongs to'),
        ('memberships.read',              'List members and roles of the organisation'),
        ('memberships.manage',            'Add members, change their roles and suspend/revoke memberships in the organisation'),
        ('audit.read',                    'Read audit records of the organisation'),
        ('platform.organizations.read',   'Platform-wide: view any organisation'),
        ('platform.organizations.manage', 'Platform-wide: create organisations'),
        ('platform.memberships.read',     'Platform-wide: list members of any organisation'),
        ('platform.memberships.manage',   'Platform-wide: manage members of any organisation'),
        ('platform.audit.read',           'Platform-wide: read audit records of any organisation')
    `);

    // Mapping derived from DRD §2 "typical permissions" (only M1 capabilities).
    const grants: Record<string, string[]> = {
      DRIVER_EMT: ['organizations.read'],
      FLEET_OWNER: ['organizations.read', 'memberships.read', 'memberships.manage'],
      HOSPITAL_DESK_AGENT: ['organizations.read'],
      HOSPITAL_ADMIN: ['organizations.read', 'memberships.read', 'memberships.manage'],
      DISPATCHER: ['organizations.read'],
      SHIFT_SUPERVISOR: ['organizations.read', 'audit.read', 'platform.audit.read'],
      COMPLIANCE_QUALITY: ['organizations.read', 'platform.organizations.read'],
      FINANCE: ['organizations.read'],
      SUPER_ADMIN: [
        'organizations.read',
        'memberships.read',
        'memberships.manage',
        'audit.read',
        'platform.organizations.read',
        'platform.organizations.manage',
        'platform.memberships.read',
        'platform.memberships.manage',
        'platform.audit.read',
      ],
    };
    for (const [roleCode, permissionCodes] of Object.entries(grants)) {
      await queryRunner.query(
        `INSERT INTO role_permissions (role_id, permission_code)
         SELECT r.id, p.code FROM roles r JOIN permissions p ON p.code = ANY($2::varchar[])
         WHERE r.code = $1`,
        [roleCode, permissionCodes],
      );
    }

    // --- Seed: the platform organisation -------------------------------------
    await queryRunner.query(
      `INSERT INTO organizations (name, type) VALUES ('Bellnova Operations', 'PLATFORM')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE audit_logs');
    await queryRunner.query('DROP FUNCTION audit_logs_block_modification()');
    await queryRunner.query('DROP TABLE auth_sessions');
    await queryRunner.query('DROP TABLE otp_challenges');
    await queryRunner.query('DROP TABLE membership_roles');
    await queryRunner.query('DROP TABLE organization_memberships');
    await queryRunner.query('DROP TABLE role_permissions');
    await queryRunner.query('DROP TABLE permissions');
    await queryRunner.query('DROP TABLE roles');
    await queryRunner.query('DROP TABLE organizations');
    await queryRunner.query('DROP TABLE users');
  }
}
