import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Milestone 2: fleet partner, vehicle, crew and compliance master data.
 * See docs/milestones/MILESTONE_2_PLAN.md.
 *
 * Seed data:
 *  - Service categories: the DRD §1.2 pilot classes (Patient Transport, BLS, ALS).
 *  - Document types (DRD §4.1). Required types follow decision M2-D1:
 *    vehicle RC, permit, fitness, insurance; crew driving licence.
 *    Everything is data and can be changed by authorised admins.
 *  - Equipment items: NONE (decision M2-D2, clinical content from the client).
 *  - Permissions for fleet management and compliance review/configuration.
 */
export class CreateFleetCompliance1795996800000 implements MigrationInterface {
  name = 'CreateFleetCompliance1795996800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const status = `CHECK (compliance_status IN ('DRAFT', 'PENDING', 'APPROVED', 'SUSPENDED', 'EXPIRED'))`;

    // --- Catalogue -------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE service_categories (
        code         varchar(40) PRIMARY KEY,
        name         varchar(80)  NOT NULL,
        description  text         NOT NULL,
        is_active    boolean      NOT NULL DEFAULT true,
        sort_order   integer      NOT NULL DEFAULT 0
      )`);
    await queryRunner.query(`
      CREATE TABLE document_types (
        code             varchar(40) PRIMARY KEY,
        name             varchar(120) NOT NULL,
        subject_type     varchar(16)  NOT NULL,
        is_required      boolean      NOT NULL DEFAULT false,
        requires_expiry  boolean      NOT NULL DEFAULT false,
        description      text         NOT NULL,
        updated_at       timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_document_types_subject CHECK (subject_type IN ('PARTNER', 'VEHICLE', 'CREW'))
      )`);
    await queryRunner.query(`
      CREATE TABLE equipment_items (
        id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name         varchar(120) NOT NULL,
        description  text,
        is_active    boolean      NOT NULL DEFAULT true,
        created_at   timestamptz  NOT NULL DEFAULT now(),
        updated_at   timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_equipment_items_name UNIQUE (name)
      )`);
    await queryRunner.query(`
      CREATE TABLE service_category_equipment (
        service_category_code  varchar(40) NOT NULL REFERENCES service_categories (code),
        equipment_item_id      uuid        NOT NULL REFERENCES equipment_items (id),
        PRIMARY KEY (service_category_code, equipment_item_id)
      )`);

    // --- Partner, vehicles, crew ---------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE partner_profiles (
        organization_id     uuid PRIMARY KEY REFERENCES organizations (id),
        legal_name          varchar(200) NOT NULL,
        registered_address  varchar(500) NOT NULL,
        operating_city      varchar(100) NOT NULL,
        compliance_status   varchar(16)  NOT NULL DEFAULT 'DRAFT',
        status_reason       varchar(500),
        created_at          timestamptz  NOT NULL DEFAULT now(),
        updated_at          timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_partner_profiles_status ${status}
      )`);
    await queryRunner.query(`
      CREATE TABLE vehicles (
        id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id        uuid         NOT NULL REFERENCES organizations (id),
        registration_number    varchar(20)  NOT NULL,
        service_category_code  varchar(40)  NOT NULL REFERENCES service_categories (code),
        make                   varchar(60),
        model                  varchar(60),
        manufacture_year       smallint,
        compliance_status      varchar(16)  NOT NULL DEFAULT 'DRAFT',
        status_reason          varchar(500),
        created_by_user_id     uuid REFERENCES users (id),
        created_at             timestamptz  NOT NULL DEFAULT now(),
        updated_at             timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_vehicles_registration UNIQUE (registration_number),
        CONSTRAINT ck_vehicles_registration CHECK (registration_number ~ '^[A-Z0-9]{4,20}$'),
        CONSTRAINT ck_vehicles_year CHECK (manufacture_year IS NULL OR manufacture_year BETWEEN 1980 AND 2100),
        CONSTRAINT ck_vehicles_status ${status}
      )`);
    await queryRunner.query(`CREATE INDEX ix_vehicles_organization ON vehicles (organization_id)`);
    await queryRunner.query(`
      CREATE TABLE vehicle_equipment (
        vehicle_id           uuid        NOT NULL REFERENCES vehicles (id),
        equipment_item_id    uuid        NOT NULL REFERENCES equipment_items (id),
        is_present           boolean     NOT NULL,
        recorded_by_user_id  uuid REFERENCES users (id),
        recorded_at          timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (vehicle_id, equipment_item_id)
      )`);
    await queryRunner.query(`
      CREATE TABLE crew_compliance (
        membership_id      uuid PRIMARY KEY REFERENCES organization_memberships (id),
        organization_id    uuid        NOT NULL REFERENCES organizations (id),
        compliance_status  varchar(16) NOT NULL DEFAULT 'DRAFT',
        status_reason      varchar(500),
        created_at         timestamptz NOT NULL DEFAULT now(),
        updated_at         timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_crew_compliance_status ${status}
      )`);

    // --- Documents and evidence files --------------------------------------------
    await queryRunner.query(`
      CREATE TABLE compliance_documents (
        id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id      uuid         NOT NULL REFERENCES organizations (id),
        subject_type         varchar(16)  NOT NULL,
        subject_id           uuid         NOT NULL,
        document_type_code   varchar(40)  NOT NULL REFERENCES document_types (code),
        document_number      varchar(64)  NOT NULL,
        issuing_authority    varchar(120),
        issue_date           date,
        expiry_date          date,
        verification_status  varchar(16)  NOT NULL DEFAULT 'PENDING',
        verified_by_user_id  uuid REFERENCES users (id),
        verified_at          timestamptz,
        rejection_reason     varchar(500),
        created_by_user_id   uuid REFERENCES users (id),
        created_at           timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_compliance_documents_subject CHECK (subject_type IN ('PARTNER', 'VEHICLE', 'CREW')),
        CONSTRAINT ck_compliance_documents_status CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED')),
        CONSTRAINT ck_compliance_documents_dates CHECK (issue_date IS NULL OR expiry_date IS NULL OR expiry_date >= issue_date)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_compliance_documents_subject ON compliance_documents (organization_id, subject_type, subject_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_compliance_documents_expiry ON compliance_documents (expiry_date) WHERE verification_status = 'VERIFIED'`,
    );
    await queryRunner.query(`
      CREATE TABLE compliance_document_files (
        id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        document_id          uuid         NOT NULL REFERENCES compliance_documents (id),
        organization_id      uuid         NOT NULL REFERENCES organizations (id),
        storage_key          varchar(300) NOT NULL,
        content_type         varchar(60)  NOT NULL,
        size_bytes           integer      NOT NULL CHECK (size_bytes > 0),
        sha256               char(64)     NOT NULL,
        uploaded_by_user_id  uuid REFERENCES users (id),
        created_at           timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_compliance_document_files_key UNIQUE (storage_key)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_compliance_document_files_document ON compliance_document_files (document_id)`,
    );

    // --- Seed: service categories (DRD §1.2 pilot classes) -----------------------
    await queryRunner.query(`
      INSERT INTO service_categories (code, name, description, sort_order) VALUES
        ('PATIENT_TRANSPORT', 'Patient Transport', 'Non-emergency patient transport', 10),
        ('BLS', 'BLS', 'Basic Life Support ambulance', 20),
        ('ALS', 'ALS', 'Advanced Life Support ambulance', 30)
    `);

    // --- Seed: document types (DRD §4.1; required per decision M2-D1) -------------
    await queryRunner.query(`
      INSERT INTO document_types (code, name, subject_type, is_required, requires_expiry, description) VALUES
        ('VEHICLE_RC',          'Registration certificate (RC)', 'VEHICLE', true,  true,  'Vehicle registration certificate'),
        ('VEHICLE_PERMIT',      'Permit',                        'VEHICLE', true,  true,  'Vehicle permit'),
        ('VEHICLE_FITNESS',     'Fitness certificate',           'VEHICLE', true,  true,  'Vehicle fitness certificate'),
        ('VEHICLE_INSURANCE',   'Insurance',                     'VEHICLE', true,  true,  'Vehicle insurance policy'),
        ('VEHICLE_PHOTOGRAPH',  'Vehicle photographs',           'VEHICLE', false, false, 'Photographs of the vehicle'),
        ('DRIVING_LICENCE',     'Driving licence',               'CREW',    true,  true,  'Driver licence'),
        ('CREW_CREDENTIAL',     'Crew credential',               'CREW',    false, false, 'Other crew qualification or credential'),
        ('PARTNER_KYC',         'Partner KYC',                   'PARTNER', false, false, 'Know-your-customer documents of the partner'),
        ('OWNER_AGREEMENT',     'Owner agreement',               'PARTNER', false, false, 'Signed partner/owner agreement'),
        ('CITY_AUTHORIZATION',  'City authorization',            'PARTNER', false, true,  'Authorization to operate in the city')
    `);

    // --- Seed: permissions -----------------------------------------------------------
    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('fleet.read',                     'View the organisation''s partner profile, vehicles, crew and compliance documents'),
        ('fleet.manage',                   'Manage partner profile, vehicles, equipment and compliance documents; submit for review'),
        ('platform.fleet.read',            'Platform-wide: view any fleet partner''s data'),
        ('platform.compliance.review',     'Platform-wide: verify documents and approve, return, suspend or reinstate resources'),
        ('platform.compliance.configure',  'Platform-wide: configure document requirements and equipment checklists')
    `);
    const grants: Record<string, string[]> = {
      FLEET_OWNER: ['fleet.read', 'fleet.manage'],
      COMPLIANCE_QUALITY: [
        'platform.fleet.read',
        'platform.compliance.review',
        'platform.compliance.configure',
      ],
      SUPER_ADMIN: [
        'platform.fleet.read',
        'platform.compliance.review',
        'platform.compliance.configure',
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
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM permissions WHERE code IN ('fleet.read', 'fleet.manage', 'platform.fleet.read',
        'platform.compliance.review', 'platform.compliance.configure')`,
    );
    await queryRunner.query('DROP TABLE compliance_document_files');
    await queryRunner.query('DROP TABLE compliance_documents');
    await queryRunner.query('DROP TABLE crew_compliance');
    await queryRunner.query('DROP TABLE vehicle_equipment');
    await queryRunner.query('DROP TABLE vehicles');
    await queryRunner.query('DROP TABLE partner_profiles');
    await queryRunner.query('DROP TABLE service_category_equipment');
    await queryRunner.query('DROP TABLE equipment_items');
    await queryRunner.query('DROP TABLE document_types');
    await queryRunner.query('DROP TABLE service_categories');
  }
}
