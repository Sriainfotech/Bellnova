import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin / Finance Console, Phase 2: partner onboarding and compliance core.
 *  - partner_profiles: review-started marker (not a status) and onboarding source (D-08, D-11).
 *  - compliance_status gains REJECTED on partners, vehicles and crew (D-08).
 *  - document_types.is_sensitive (D-10) and new catalogue entries for the organisation and crew
 *    documents the prototype reviews. They start as NOT required (P2-D1): Compliance makes them required
 *    on A-07, so existing partners, vehicles and crew are not suddenly blocked.
 *  - compliance_policy_versions: immutable snapshots of the requirements.
 *  - document_reveals: audited, time-limited unmasking of sensitive documents.
 *  - Permission platform.documents.reveal for SUPER_ADMIN and COMPLIANCE_QUALITY.
 * No fare, tax, fee or time value is created here. down() returns REJECTED records to DRAFT and removes the
 * documents of the new types, so the whole history can be reverted even with data in place.
 */
export class ExtendComplianceForConsole1796400000000 implements MigrationInterface {
  name = 'ExtendComplianceForConsole1796400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE partner_profiles
        ADD COLUMN review_started_at timestamptz,
        ADD COLUMN review_started_by_user_id uuid REFERENCES users (id),
        ADD COLUMN onboarding_source varchar(16) NOT NULL DEFAULT 'FLEET_PORTAL',
        ADD CONSTRAINT ck_partner_profiles_source CHECK (onboarding_source IN ('FLEET_PORTAL', 'ADMIN'))`);

    const statuses = `('DRAFT', 'PENDING', 'APPROVED', 'SUSPENDED', 'EXPIRED', 'REJECTED')`;
    for (const [table, constraint] of [
      ['partner_profiles', 'ck_partner_profiles_status'],
      ['vehicles', 'ck_vehicles_status'],
      ['crew_compliance', 'ck_crew_compliance_status'],
    ]) {
      await queryRunner.query(`ALTER TABLE ${table} DROP CONSTRAINT ${constraint}`);
      await queryRunner.query(
        `ALTER TABLE ${table} ADD CONSTRAINT ${constraint} CHECK (compliance_status IN ${statuses})`,
      );
    }

    await queryRunner.query(
      `ALTER TABLE document_types ADD COLUMN is_sensitive boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(`
      INSERT INTO document_types (code, name, subject_type, is_required, requires_expiry, is_sensitive, description) VALUES
        ('PARTNER_INCORPORATION', 'Certificate of incorporation', 'PARTNER', false, false, false, 'Certificate of incorporation of the fleet partner'),
        ('PARTNER_GST',           'GST registration',             'PARTNER', false, false, false, 'GST registration certificate'),
        ('PARTNER_BANK_PROOF',    'Bank account proof',           'PARTNER', false, false, false, 'Cancelled cheque or bank statement header'),
        ('PARTNER_OWNER_ID',      'Owner ID proof',               'PARTNER', false, false, true,  'Identity document of the owner'),
        ('GOVERNMENT_ID',         'Government ID',                'CREW',    false, false, true,  'Government identity document of the crew member'),
        ('POLICE_VERIFICATION',   'Police verification',          'CREW',    false, true,  true,  'Police verification certificate'),
        ('BASIC_LIFE_SUPPORT',    'Basic life support training',  'CREW',    false, true,  false, 'Basic life support training certificate')`);

    await queryRunner.query(`
      CREATE TABLE compliance_policy_versions (
        version              integer     PRIMARY KEY,
        snapshot             jsonb       NOT NULL,
        reason               varchar(500) NOT NULL,
        published_by_user_id uuid        REFERENCES users (id),
        published_at         timestamptz NOT NULL DEFAULT now()
      )`);

    await queryRunner.query(`
      CREATE TABLE document_reveals (
        id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        document_id uuid        NOT NULL REFERENCES compliance_documents (id) ON DELETE CASCADE,
        user_id     uuid        NOT NULL REFERENCES users (id),
        reason      varchar(500) NOT NULL,
        expires_at  timestamptz NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_document_reveals_lookup ON document_reveals (document_id, user_id, expires_at)`,
    );

    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('platform.documents.reveal', 'Platform-wide: unmask a sensitive document number and file for a short, audited window')`);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_code)
      SELECT r.id, 'platform.documents.reveal' FROM roles r
       WHERE r.code IN ('SUPER_ADMIN', 'COMPLIANCE_QUALITY')`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // REJECTED cannot exist before this migration: those records go back to DRAFT (their reason stays in
    // status_reason) so the partner can correct and submit again.
    for (const table of ['partner_profiles', 'vehicles', 'crew_compliance']) {
      await queryRunner.query(
        `UPDATE ${table} SET compliance_status = 'DRAFT' WHERE compliance_status = 'REJECTED'`,
      );
    }
    await queryRunner.query(`DELETE FROM permissions WHERE code = 'platform.documents.reveal'`);
    await queryRunner.query('DROP TABLE document_reveals');
    await queryRunner.query('DROP TABLE compliance_policy_versions');
    // Evidence rows go first (no cascade); the stored objects stay in the bucket.
    await queryRunner.query(`
      DELETE FROM compliance_document_files WHERE document_id IN (
        SELECT id FROM compliance_documents WHERE document_type_code IN (
          'PARTNER_INCORPORATION','PARTNER_GST','PARTNER_BANK_PROOF','PARTNER_OWNER_ID',
          'GOVERNMENT_ID','POLICE_VERIFICATION','BASIC_LIFE_SUPPORT'))`);
    await queryRunner.query(`
      DELETE FROM compliance_documents WHERE document_type_code IN (
        'PARTNER_INCORPORATION','PARTNER_GST','PARTNER_BANK_PROOF','PARTNER_OWNER_ID',
        'GOVERNMENT_ID','POLICE_VERIFICATION','BASIC_LIFE_SUPPORT')`);
    await queryRunner.query(`
      DELETE FROM document_types WHERE code IN (
        'PARTNER_INCORPORATION','PARTNER_GST','PARTNER_BANK_PROOF','PARTNER_OWNER_ID',
        'GOVERNMENT_ID','POLICE_VERIFICATION','BASIC_LIFE_SUPPORT')`);
    await queryRunner.query('ALTER TABLE document_types DROP COLUMN is_sensitive');
    const statuses = `('DRAFT', 'PENDING', 'APPROVED', 'SUSPENDED', 'EXPIRED')`;
    for (const [table, constraint] of [
      ['partner_profiles', 'ck_partner_profiles_status'],
      ['vehicles', 'ck_vehicles_status'],
      ['crew_compliance', 'ck_crew_compliance_status'],
    ]) {
      await queryRunner.query(`ALTER TABLE ${table} DROP CONSTRAINT ${constraint}`);
      await queryRunner.query(
        `ALTER TABLE ${table} ADD CONSTRAINT ${constraint} CHECK (compliance_status IN ${statuses})`,
      );
    }
    await queryRunner.query(`
      ALTER TABLE partner_profiles
        DROP CONSTRAINT ck_partner_profiles_source,
        DROP COLUMN onboarding_source,
        DROP COLUMN review_started_by_user_id,
        DROP COLUMN review_started_at`);
  }
}
