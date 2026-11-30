import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Milestone 3: bookings, dispatch offers, vehicle availability and trip
 * locations. See docs/milestones/MILESTONE_3_PLAN.md.
 *
 * Integrity rules enforced by the database (not only by code):
 *  - booking status limited to the 12 FTS states (decision M3-D1);
 *  - at most one OPEN offer per booking and per vehicle;
 *  - at most one non-offline shift per vehicle and per driver;
 *  - booking status history is append-only (trigger).
 */
export class CreateBookingDispatch1796040000000 implements MigrationInterface {
  name = 'CreateBookingDispatch1796040000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const bookingStatuses = `'CREATED','VALIDATED','SEARCHING','OFFERED','ACCEPTED','EN_ROUTE','ARRIVED','ON_TRIP','AT_DESTINATION','COMPLETED','CANCELLED','FAILED'`;

    await queryRunner.query(`
      CREATE TABLE cancellation_reasons (
        code         varchar(40) PRIMARY KEY,
        label        varchar(120) NOT NULL,
        is_active    boolean      NOT NULL DEFAULT true,
        sort_order   integer      NOT NULL DEFAULT 0
      )`);

    await queryRunner.query(`
      CREATE TABLE bookings (
        id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        reference                  varchar(12)  NOT NULL,
        channel                    varchar(16)  NOT NULL,
        requested_by_user_id       uuid         NOT NULL REFERENCES users (id),
        hospital_organization_id   uuid REFERENCES organizations (id),
        hospital_reference         varchar(64),
        service_category_code      varchar(40)  NOT NULL REFERENCES service_categories (code),
        pickup_location            geography(Point, 4326) NOT NULL,
        pickup_address             varchar(300) NOT NULL,
        pickup_landmark            varchar(200),
        destination_location       geography(Point, 4326) NOT NULL,
        destination_address        varchar(300) NOT NULL,
        status                     varchar(20)  NOT NULL DEFAULT 'CREATED',
        status_reason              varchar(500),
        cancellation_reason_code   varchar(40) REFERENCES cancellation_reasons (code),
        search_exhausted_at        timestamptz,
        assigned_vehicle_id        uuid REFERENCES vehicles (id),
        assigned_driver_membership_id uuid REFERENCES organization_memberships (id),
        assigned_organization_id   uuid REFERENCES organizations (id),
        idempotency_key            varchar(128) NOT NULL,
        request_hash               char(64)     NOT NULL,
        created_at                 timestamptz  NOT NULL DEFAULT now(),
        updated_at                 timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_bookings_reference UNIQUE (reference),
        CONSTRAINT uq_bookings_idempotency UNIQUE (requested_by_user_id, idempotency_key),
        CONSTRAINT ck_bookings_channel CHECK (channel IN ('PATIENT', 'HOSPITAL')),
        CONSTRAINT ck_bookings_hospital CHECK ((channel = 'HOSPITAL') = (hospital_organization_id IS NOT NULL)),
        CONSTRAINT ck_bookings_status CHECK (status IN (${bookingStatuses}))
      )`);
    await queryRunner.query(`CREATE INDEX ix_bookings_status ON bookings (status, created_at)`);
    await queryRunner.query(
      `CREATE INDEX ix_bookings_requester ON bookings (requested_by_user_id, created_at DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_bookings_hospital ON bookings (hospital_organization_id, created_at DESC)`,
    );
    await queryRunner.query(`CREATE INDEX ix_bookings_vehicle ON bookings (assigned_vehicle_id)`);

    // Sensitive patient details kept apart from operational booking data (FTS §14, DRD §10).
    await queryRunner.query(`
      CREATE TABLE booking_patient_details (
        booking_id      uuid PRIMARY KEY REFERENCES bookings (id),
        patient_name    varchar(120),
        contact_phone   varchar(16)  NOT NULL,
        mobility_needs  varchar(300),
        notes           varchar(500),
        CONSTRAINT ck_booking_patient_phone CHECK (contact_phone ~ '^\\+[1-9][0-9]{7,14}$')
      )`);

    await queryRunner.query(`
      CREATE TABLE booking_status_history (
        id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        booking_id      uuid        NOT NULL REFERENCES bookings (id),
        from_status     varchar(20),
        to_status       varchar(20) NOT NULL,
        actor_user_id   uuid,
        reason          varchar(500),
        metadata        jsonb       NOT NULL DEFAULT '{}'::jsonb,
        occurred_at     timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_booking_status_history_booking ON booking_status_history (booking_id, id)`,
    );
    await queryRunner.query(`
      CREATE FUNCTION booking_status_history_block_modification() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'booking_status_history is append-only: % is not permitted', TG_OP;
      END
      $$`);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_status_history_immutable
      BEFORE UPDATE OR DELETE ON booking_status_history
      FOR EACH ROW EXECUTE FUNCTION booking_status_history_block_modification()`);

    // --- Availability (one row per vehicle on shift) ------------------------------
    await queryRunner.query(`
      CREATE TABLE vehicle_availability (
        vehicle_id             uuid PRIMARY KEY REFERENCES vehicles (id),
        organization_id        uuid        NOT NULL REFERENCES organizations (id),
        driver_membership_id   uuid        NOT NULL REFERENCES organization_memberships (id),
        status                 varchar(16) NOT NULL,
        last_location          geography(Point, 4326),
        last_location_at       timestamptz,
        last_accuracy_m        integer,
        battery_percent        smallint,
        network_type           varchar(16),
        shift_started_at       timestamptz NOT NULL DEFAULT now(),
        updated_at             timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_vehicle_availability_status CHECK (status IN ('ONLINE', 'BUSY', 'OFFLINE')),
        CONSTRAINT ck_vehicle_availability_battery CHECK (battery_percent IS NULL OR battery_percent BETWEEN 0 AND 100)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_vehicle_availability_driver ON vehicle_availability (driver_membership_id) WHERE status <> 'OFFLINE'`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_vehicle_availability_location ON vehicle_availability USING gist (last_location) WHERE status = 'ONLINE'`,
    );

    // --- Offers ------------------------------------------------------------------------
    await queryRunner.query(`
      CREATE TABLE dispatch_offers (
        id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id             uuid        NOT NULL REFERENCES bookings (id),
        vehicle_id             uuid        NOT NULL REFERENCES vehicles (id),
        driver_membership_id   uuid        NOT NULL REFERENCES organization_memberships (id),
        organization_id        uuid        NOT NULL REFERENCES organizations (id),
        rank                   integer,
        distance_m             integer,
        status                 varchar(16) NOT NULL DEFAULT 'OFFERED',
        is_override            boolean     NOT NULL DEFAULT false,
        override_reason        varchar(500),
        offered_by_user_id     uuid,
        offered_at             timestamptz NOT NULL DEFAULT now(),
        expires_at             timestamptz NOT NULL,
        responded_at           timestamptz,
        decline_reason         varchar(300),
        CONSTRAINT ck_dispatch_offers_status CHECK (status IN ('OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN')),
        CONSTRAINT ck_dispatch_offers_override CHECK (NOT is_override OR override_reason IS NOT NULL)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_dispatch_offers_open_booking ON dispatch_offers (booking_id) WHERE status = 'OFFERED'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_dispatch_offers_open_vehicle ON dispatch_offers (vehicle_id) WHERE status = 'OFFERED'`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_dispatch_offers_booking ON dispatch_offers (booking_id, offered_at)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_dispatch_offers_expiry ON dispatch_offers (expires_at) WHERE status = 'OFFERED'`,
    );

    // --- Trip location history (only while assigned to a booking) ----------------------
    await queryRunner.query(`
      CREATE TABLE trip_locations (
        id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        booking_id    uuid        NOT NULL REFERENCES bookings (id),
        vehicle_id    uuid        NOT NULL REFERENCES vehicles (id),
        location      geography(Point, 4326) NOT NULL,
        accuracy_m    integer,
        recorded_at   timestamptz NOT NULL,
        received_at   timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX ix_trip_locations_booking ON trip_locations (booking_id, recorded_at)`,
    );

    // --- Seeds ---------------------------------------------------------------------------
    await queryRunner.query(`
      INSERT INTO cancellation_reasons (code, label, sort_order) VALUES
        ('PATIENT_REQUEST',          'Requested by patient or attendant', 10),
        ('ARRANGED_OTHER_TRANSPORT', 'Other transport arranged',          20),
        ('NO_LONGER_REQUIRED',       'Transport no longer required',      30),
        ('DUPLICATE',                'Duplicate booking',                 40),
        ('OTHER',                    'Other (see reason)',                90)
    `);

    await queryRunner.query(`
      INSERT INTO permissions (code, description) VALUES
        ('bookings.create',             'Create bookings for the organisation (hospital desk)'),
        ('bookings.read',               'View the organisation''s bookings and their trips'),
        ('driver.operate',              'Go on shift, report location and execute assigned trips'),
        ('platform.dispatch.read',      'Platform-wide: view the dispatch queue, live vehicles and bookings'),
        ('platform.dispatch.manage',    'Platform-wide: retry search, reassign, cancel or fail bookings'),
        ('platform.dispatch.override',  'Platform-wide: override automated ranking with a reason')
    `);
    const grants: Record<string, string[]> = {
      HOSPITAL_DESK_AGENT: ['bookings.create', 'bookings.read'],
      HOSPITAL_ADMIN: ['bookings.create', 'bookings.read'],
      DRIVER_EMT: ['driver.operate'],
      DISPATCHER: ['platform.dispatch.read', 'platform.dispatch.manage'],
      SHIFT_SUPERVISOR: [
        'platform.dispatch.read',
        'platform.dispatch.manage',
        'platform.dispatch.override',
      ],
      SUPER_ADMIN: [
        'platform.dispatch.read',
        'platform.dispatch.manage',
        'platform.dispatch.override',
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
      `DELETE FROM permissions WHERE code IN ('bookings.create', 'bookings.read', 'driver.operate',
        'platform.dispatch.read', 'platform.dispatch.manage', 'platform.dispatch.override')`,
    );
    await queryRunner.query('DROP TABLE trip_locations');
    await queryRunner.query('DROP TABLE dispatch_offers');
    await queryRunner.query('DROP TABLE vehicle_availability');
    await queryRunner.query('DROP TABLE booking_status_history');
    await queryRunner.query('DROP FUNCTION booking_status_history_block_modification()');
    await queryRunner.query('DROP TABLE booking_patient_details');
    await queryRunner.query('DROP TABLE bookings');
    await queryRunner.query('DROP TABLE cancellation_reasons');
  }
}
