import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Milestone 6: incidents, complaints, trip feedback and supervisor alerts.
 * See docs/milestones/MILESTONE_6_PLAN.md.
 *
 * - The incident timeline is append-only (reuses billing_block_modification()).
 * - Seeded alert templates are DRAFT English wording for client review
 *   (OQ-021/OQ-022) and contain no personal data or incident descriptions.
 */
const TEMPLATES: [event: string, channel: string, title: string | null, body: string][] = [
  [
    'INCIDENT_ALERT',
    'SMS',
    null,
    'Bellnova ALERT: {{severity}} incident {{reference}} ({{category}}). Open the command centre now.',
  ],
  [
    'INCIDENT_ALERT',
    'IN_APP',
    'Incident alert',
    '{{severity}} incident {{reference}} ({{category}}) needs acknowledgement.',
  ],
  [
    'INCIDENT_ESCALATED',
    'SMS',
    null,
    'Bellnova ESCALATION: {{severity}} incident {{reference}} is still unacknowledged (level {{level}}).',
  ],
  [
    'INCIDENT_ESCALATED',
    'IN_APP',
    'Incident escalated',
    '{{severity}} incident {{reference}} is still unacknowledged (escalation level {{level}}).',
  ],
  [
    'COMPLAINT_RECEIVED',
    'IN_APP',
    'New complaint',
    'Complaint {{reference}} was received for booking {{bookingReference}}.',
  ],
  [
    'LOW_RATING_ALERT',
    'IN_APP',
    'Low rating received',
    'Booking {{bookingReference}} was rated {{rating}} out of 5. Please review.',
  ],
];

export class CreateIncidentsComplaints1796169600000 implements MigrationInterface {
  name = 'CreateIncidentsComplaints1796169600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE incident_categories (
        code              varchar(30) PRIMARY KEY,
        name              varchar(80)  NOT NULL,
        description       text         NOT NULL,
        default_severity  varchar(10)  NOT NULL,
        is_active         boolean      NOT NULL DEFAULT true,
        sort_order        integer      NOT NULL DEFAULT 0,
        CONSTRAINT ck_incident_categories_severity CHECK (default_severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL'))
      )`);

    await queryRunner.query(`
      CREATE TABLE incidents (
        id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        reference                 varchar(12)  NOT NULL,
        source                    varchar(10)  NOT NULL,
        reported_by_user_id       uuid         NOT NULL REFERENCES users (id),
        organization_id           uuid REFERENCES organizations (id),
        booking_id                uuid REFERENCES bookings (id),
        vehicle_id                uuid REFERENCES vehicles (id),
        category_code             varchar(30)  NOT NULL REFERENCES incident_categories (code),
        severity                  varchar(10)  NOT NULL,
        status                    varchar(14)  NOT NULL DEFAULT 'OPEN',
        escalation_level          integer      NOT NULL DEFAULT 1,
        last_escalated_at         timestamptz,
        description               varchar(2000),
        people_involved           varchar(500),
        location                  geography(Point, 4326),
        acknowledged_by_user_id   uuid REFERENCES users (id),
        acknowledged_at           timestamptz,
        resolved_by_user_id       uuid REFERENCES users (id),
        resolved_at               timestamptz,
        resolution_note           varchar(1000),
        closed_by_user_id         uuid REFERENCES users (id),
        closed_at                 timestamptz,
        created_at                timestamptz  NOT NULL DEFAULT now(),
        updated_at                timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_incidents_reference UNIQUE (reference),
        CONSTRAINT ck_incidents_source CHECK (source IN ('CREW', 'COMMAND')),
        CONSTRAINT ck_incidents_severity CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
        CONSTRAINT ck_incidents_status CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'CLOSED')),
        CONSTRAINT ck_incidents_level CHECK (escalation_level BETWEEN 1 AND 3)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_incidents_status ON incidents (status, severity, created_at)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_incidents_organization ON incidents (organization_id, created_at DESC)`,
    );
    await queryRunner.query(`CREATE INDEX ix_incidents_booking ON incidents (booking_id)`);

    await queryRunner.query(`
      CREATE TABLE incident_events (
        id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        incident_id    uuid        NOT NULL REFERENCES incidents (id),
        event_type     varchar(30) NOT NULL,
        actor_user_id  uuid,
        note           varchar(1000),
        metadata       jsonb       NOT NULL DEFAULT '{}'::jsonb,
        occurred_at    timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_incident_events_incident ON incident_events (incident_id, id)`,
    );
    await queryRunner.query(`
      CREATE TRIGGER trg_incident_events_append_only BEFORE UPDATE OR DELETE ON incident_events
      FOR EACH ROW EXECUTE FUNCTION billing_block_modification()`);

    await queryRunner.query(`
      CREATE TABLE incident_attachments (
        id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        incident_id          uuid         NOT NULL REFERENCES incidents (id),
        storage_key          varchar(300) NOT NULL,
        content_type         varchar(60)  NOT NULL,
        size_bytes           integer      NOT NULL CHECK (size_bytes > 0),
        sha256               char(64)     NOT NULL,
        uploaded_by_user_id  uuid REFERENCES users (id),
        created_at           timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_incident_attachments_key UNIQUE (storage_key)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_incident_attachments_incident ON incident_attachments (incident_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE complaints (
        id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        reference                 varchar(12)  NOT NULL,
        booking_id                uuid         NOT NULL REFERENCES bookings (id),
        submitted_by_user_id      uuid         NOT NULL REFERENCES users (id),
        hospital_organization_id  uuid REFERENCES organizations (id),
        category                  varchar(20)  NOT NULL,
        description               varchar(2000) NOT NULL,
        status                    varchar(12)  NOT NULL DEFAULT 'OPEN',
        assigned_to_user_id       uuid REFERENCES users (id),
        resolution_note           varchar(1000),
        resolved_at               timestamptz,
        created_at                timestamptz  NOT NULL DEFAULT now(),
        updated_at                timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_complaints_reference UNIQUE (reference),
        CONSTRAINT ck_complaints_category CHECK (category IN ('SERVICE_DELAY', 'CREW_CONDUCT', 'BILLING', 'SAFETY', 'OTHER')),
        CONSTRAINT ck_complaints_status CHECK (status IN ('OPEN', 'IN_REVIEW', 'RESOLVED', 'CLOSED'))
      )`);
    await queryRunner.query(`CREATE INDEX ix_complaints_status ON complaints (status, created_at)`);
    await queryRunner.query(`CREATE INDEX ix_complaints_booking ON complaints (booking_id)`);

    await queryRunner.query(`
      CREATE TABLE trip_feedback (
        booking_id            uuid PRIMARY KEY REFERENCES bookings (id),
        submitted_by_user_id  uuid        NOT NULL REFERENCES users (id),
        rating                smallint    NOT NULL,
        comment               varchar(500),
        created_at            timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_trip_feedback_rating CHECK (rating BETWEEN 1 AND 5)
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_trip_feedback_rating ON trip_feedback (rating, created_at)`,
    );

    await queryRunner.query(`
      INSERT INTO incident_categories (code, name, description, default_severity, sort_order) VALUES
        ('BREAKDOWN',         'Vehicle breakdown',      'The ambulance has broken down',                        'HIGH',   10),
        ('ACCIDENT',          'Accident',               'Collision or road accident involving the ambulance',   'CRITICAL', 20),
        ('SAFETY_THREAT',     'Safety threat',          'Threat or violence against crew, patient or vehicle',  'CRITICAL', 30),
        ('CLINICAL_CONCERN',  'Clinical concern',       'A concern raised about the patient''s condition',      'HIGH',   40),
        ('LATE_ARRIVAL',      'Late arrival',           'The ambulance will be significantly late',             'MEDIUM', 50),
        ('EQUIPMENT_FAILURE', 'Equipment failure',      'Required equipment is missing or not working',         'MEDIUM', 60),
        ('CONDUCT',           'Conduct issue',          'A conduct or behaviour issue',                         'MEDIUM', 70),
        ('OTHER',             'Other',                  'Anything else that needs attention',                   'LOW',    90)
    `);

    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('platform.incidents.read',    'Platform-wide: view incidents and the escalation board'),
        ('platform.incidents.manage',  'Platform-wide: report on behalf of crews, acknowledge, update and resolve incidents'),
        ('platform.incidents.close',   'Platform-wide: close resolved incidents'),
        ('platform.complaints.read',   'Platform-wide: view complaints and feedback'),
        ('platform.complaints.manage', 'Platform-wide: claim, review and resolve complaints')
    `);
    const grants: Record<string, string[]> = {
      DISPATCHER: ['platform.incidents.read', 'platform.incidents.manage'],
      SHIFT_SUPERVISOR: [
        'platform.incidents.read',
        'platform.incidents.manage',
        'platform.incidents.close',
        'platform.complaints.read',
        'platform.complaints.manage',
      ],
      COMPLIANCE_QUALITY: [
        'platform.incidents.read',
        'platform.complaints.read',
        'platform.complaints.manage',
      ],
      SUPER_ADMIN: [
        'platform.incidents.read',
        'platform.incidents.manage',
        'platform.incidents.close',
        'platform.complaints.read',
        'platform.complaints.manage',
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

    for (const [event, channel, title, body] of TEMPLATES) {
      await queryRunner.query(
        `INSERT INTO notification_templates (event_code, channel, language, version, title, body, status, activated_at)
         VALUES ($1, $2, 'en', 1, $3, $4, 'ACTIVE', now())`,
        [event, channel, title, body],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM notifications WHERE event_code IN ('INCIDENT_ALERT', 'INCIDENT_ESCALATED', 'COMPLAINT_RECEIVED', 'LOW_RATING_ALERT')`,
    );
    await queryRunner.query(
      `DELETE FROM notification_templates WHERE event_code IN ('INCIDENT_ALERT', 'INCIDENT_ESCALATED', 'COMPLAINT_RECEIVED', 'LOW_RATING_ALERT')`,
    );
    await queryRunner.query(
      `DELETE FROM permissions WHERE code IN ('platform.incidents.read', 'platform.incidents.manage',
        'platform.incidents.close', 'platform.complaints.read', 'platform.complaints.manage')`,
    );
    await queryRunner.query('DROP TABLE trip_feedback');
    await queryRunner.query('DROP TABLE complaints');
    await queryRunner.query('DROP TABLE incident_attachments');
    await queryRunner.query('DROP TABLE incident_events');
    await queryRunner.query('DROP TABLE incidents');
    await queryRunner.query('DROP TABLE incident_categories');
  }
}
