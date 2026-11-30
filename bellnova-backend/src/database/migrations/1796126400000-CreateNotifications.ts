import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Milestone 5: notification templates, outbox / communication log, device
 * tokens, event cursors, user language preference.
 * See docs/milestones/MILESTONE_5_PLAN.md.
 *
 * Seeded templates are DRAFT English wording for client review (OQ-021),
 * activated so the system works end to end. They deliberately contain no
 * patient names, phone numbers, addresses or clinical details.
 */
const TEMPLATES: [event: string, channel: string, title: string | null, body: string][] = [
  [
    'BOOKING_CONFIRMED',
    'SMS',
    null,
    'Bellnova: your ambulance request {{reference}} has been received. We are finding a suitable ambulance. In an emergency you can also call {{emergencyNumbers}}.',
  ],
  [
    'BOOKING_CONFIRMED',
    'IN_APP',
    'Request received',
    'Booking {{reference}} received. We are finding a suitable ambulance.',
  ],
  [
    'OFFER_RECEIVED',
    'PUSH',
    'New job offer',
    'New {{serviceCategory}} job offer. Open the app to respond within {{timeoutSeconds}} seconds.',
  ],
  [
    'OFFER_RECEIVED',
    'IN_APP',
    'New job offer',
    'New {{serviceCategory}} job offer for booking {{reference}}. Respond within {{timeoutSeconds}} seconds.',
  ],
  [
    'AMBULANCE_ASSIGNED',
    'SMS',
    null,
    'Bellnova: ambulance {{vehicleRegistration}} is assigned to booking {{reference}}. Track it in the app.',
  ],
  [
    'AMBULANCE_ASSIGNED',
    'PUSH',
    'Ambulance assigned',
    'Ambulance {{vehicleRegistration}} is on the way for booking {{reference}}.',
  ],
  [
    'AMBULANCE_ASSIGNED',
    'IN_APP',
    'Ambulance assigned',
    'Ambulance {{vehicleRegistration}} is assigned to booking {{reference}}.',
  ],
  [
    'AMBULANCE_ARRIVED',
    'SMS',
    null,
    'Bellnova: ambulance {{vehicleRegistration}} has arrived for booking {{reference}}.',
  ],
  [
    'AMBULANCE_ARRIVED',
    'PUSH',
    'Ambulance arrived',
    'Ambulance {{vehicleRegistration}} has arrived for booking {{reference}}.',
  ],
  [
    'AMBULANCE_ARRIVED',
    'IN_APP',
    'Ambulance arrived',
    'Ambulance {{vehicleRegistration}} has arrived for booking {{reference}}.',
  ],
  [
    'TRIP_STARTED',
    'IN_APP',
    'Trip started',
    'Booking {{reference}} is on its way to the destination.',
  ],
  [
    'TRIP_COMPLETED',
    'IN_APP',
    'Trip completed',
    'Booking {{reference}} is complete. Thank you for choosing Bellnova.',
  ],
  ['BOOKING_CANCELLED', 'SMS', null, 'Bellnova: booking {{reference}} has been cancelled.'],
  ['BOOKING_CANCELLED', 'IN_APP', 'Booking cancelled', 'Booking {{reference}} has been cancelled.'],
  [
    'BOOKING_NOT_FULFILLED',
    'SMS',
    null,
    'Bellnova: we could not assign an ambulance for booking {{reference}}. For emergency help please call {{emergencyNumbers}}.',
  ],
  [
    'BOOKING_NOT_FULFILLED',
    'IN_APP',
    'No ambulance assigned',
    'We could not assign an ambulance for booking {{reference}}. For emergency help please call {{emergencyNumbers}}.',
  ],
  [
    'INVOICE_ISSUED',
    'IN_APP',
    'Invoice issued',
    'Invoice {{invoiceNumber}} for booking {{reference}}: {{amount}}.',
  ],
  [
    'PAYMENT_RECEIVED',
    'IN_APP',
    'Payment received',
    'Payment of {{amount}} received for booking {{reference}}. Thank you.',
  ],
  [
    'DOCUMENT_EXPIRING',
    'SMS',
    null,
    'Bellnova: {{documentType}} for {{subjectLabel}} expires on {{expiryDate}} ({{daysRemaining}} days). Renew it to stay eligible for dispatch.',
  ],
  [
    'DOCUMENT_EXPIRING',
    'IN_APP',
    'Document expiring',
    '{{documentType}} for {{subjectLabel}} expires on {{expiryDate}} ({{daysRemaining}} days). Renew it to stay eligible for dispatch.',
  ],
];

export class CreateNotifications1796126400000 implements MigrationInterface {
  name = 'CreateNotifications1796126400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users ADD COLUMN preferred_language varchar(5) NOT NULL DEFAULT 'en'
        CONSTRAINT ck_users_language CHECK (preferred_language IN ('en', 'te', 'hi'))`);

    await queryRunner.query(`
      CREATE TABLE notification_templates (
        id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_code            varchar(40)  NOT NULL,
        channel               varchar(10)  NOT NULL,
        language              varchar(5)   NOT NULL,
        version               integer      NOT NULL,
        title                 varchar(120),
        body                  varchar(1000) NOT NULL,
        status                varchar(16)  NOT NULL DEFAULT 'DRAFT',
        created_by_user_id    uuid REFERENCES users (id),
        activated_by_user_id  uuid REFERENCES users (id),
        activated_at          timestamptz,
        created_at            timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_template_version UNIQUE (event_code, channel, language, version),
        CONSTRAINT ck_template_channel CHECK (channel IN ('SMS', 'PUSH', 'IN_APP')),
        CONSTRAINT ck_template_language CHECK (language IN ('en', 'te', 'hi')),
        CONSTRAINT ck_template_status CHECK (status IN ('DRAFT', 'ACTIVE', 'RETIRED'))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_template_active ON notification_templates (event_code, channel, language) WHERE status = 'ACTIVE'`,
    );

    await queryRunner.query(`
      CREATE TABLE notifications (
        id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_code           varchar(40)  NOT NULL,
        recipient_user_id    uuid         NOT NULL REFERENCES users (id),
        channel              varchar(10)  NOT NULL,
        language             varchar(5)   NOT NULL,
        template_id          uuid         NOT NULL REFERENCES notification_templates (id),
        title                varchar(120),
        body                 varchar(1000) NOT NULL,
        status               varchar(16)  NOT NULL DEFAULT 'QUEUED',
        attempts             integer      NOT NULL DEFAULT 0,
        last_error           varchar(300),
        provider             varchar(30),
        provider_message_id  varchar(100),
        booking_id           uuid REFERENCES bookings (id),
        dedupe_key           varchar(200) NOT NULL,
        read_at              timestamptz,
        created_at           timestamptz  NOT NULL DEFAULT now(),
        sent_at              timestamptz,
        CONSTRAINT uq_notifications_dedupe UNIQUE (dedupe_key),
        CONSTRAINT ck_notifications_status CHECK (status IN ('QUEUED', 'SENT', 'FAILED', 'SKIPPED'))
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_notifications_inbox ON notifications (recipient_user_id, created_at DESC) WHERE channel = 'IN_APP'`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_notifications_pending ON notifications (created_at) WHERE status IN ('QUEUED', 'FAILED')`,
    );
    await queryRunner.query(`CREATE INDEX ix_notifications_booking ON notifications (booking_id)`);

    await queryRunner.query(`
      CREATE TABLE device_tokens (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id       uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        platform      varchar(10) NOT NULL,
        token         varchar(512) NOT NULL,
        created_at    timestamptz NOT NULL DEFAULT now(),
        last_seen_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_device_tokens_token UNIQUE (token),
        CONSTRAINT ck_device_platform CHECK (platform IN ('ANDROID', 'IOS', 'WEB'))
      )`);
    await queryRunner.query(`CREATE INDEX ix_device_tokens_user ON device_tokens (user_id)`);

    // Cursors start at the current end of each source: no messages about the past.
    await queryRunner.query(`
      CREATE TABLE event_cursors (
        name        varchar(40) PRIMARY KEY,
        last_id     bigint      NOT NULL,
        updated_at  timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(`
      INSERT INTO event_cursors (name, last_id) VALUES
        ('booking_status_history', (SELECT COALESCE(max(id), 0) FROM booking_status_history)),
        ('audit_logs', (SELECT COALESCE(max(sequence), 0) FROM audit_logs))`);

    for (const [event, channel, title, body] of TEMPLATES) {
      await queryRunner.query(
        `INSERT INTO notification_templates (event_code, channel, language, version, title, body, status, activated_at)
         VALUES ($1, $2, 'en', 1, $3, $4, 'ACTIVE', now())`,
        [event, channel, title, body],
      );
    }

    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('platform.notifications.manage', 'Platform-wide: manage notification templates and inspect the communication log')`);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_code)
      SELECT r.id, 'platform.notifications.manage' FROM roles r WHERE r.code = 'SUPER_ADMIN'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM permissions WHERE code = 'platform.notifications.manage'`);
    await queryRunner.query('DROP TABLE event_cursors');
    await queryRunner.query('DROP TABLE device_tokens');
    await queryRunner.query('DROP TABLE notifications');
    await queryRunner.query('DROP TABLE notification_templates');
    await queryRunner.query('ALTER TABLE users DROP COLUMN preferred_language');
  }
}
