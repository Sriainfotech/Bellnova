import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { patientLabel, type BookingStatus } from '../dispatch/booking-rules';
import { addDays, todayIn } from '../fleet/compliance-rules';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from './notifications.service';
import { formatRupees, type NotificationEvent } from './templates';

interface HistoryRow {
  id: string;
  booking_id: string;
  from_status: BookingStatus | null;
  to_status: BookingStatus;
  metadata: Record<string, unknown>;
  occurred_at: Date;
  reference: string;
  requested_by_user_id: string;
  service_category_code: string;
  registration_number: string | null;
  assigned_driver_user_id: string | null;
}

interface PendingEmit {
  emit: () => void;
}

/** Serialises processing across application instances. */
const PROCESS_LOCK_KEY = 7_420_055;
const REMINDER_INTERVAL_MS = 60 * 60 * 1000;

const STATUS_EVENTS: Partial<Record<BookingStatus, NotificationEvent>> = {
  ACCEPTED: 'AMBULANCE_ASSIGNED',
  ARRIVED: 'AMBULANCE_ARRIVED',
  ON_TRIP: 'TRIP_STARTED',
  COMPLETED: 'TRIP_COMPLETED',
  CANCELLED: 'BOOKING_CANCELLED',
  FAILED: 'BOOKING_NOT_FULFILLED',
};

/**
 * Turns durable events into notifications and real-time messages.
 *
 * Sources are the append-only `booking_status_history` and `audit_logs`
 * tables, read with stored cursors. Notifications are created in the SAME
 * transaction that advances the cursor, and each has a unique dedupe key, so
 * every event produces its messages exactly once — even across restarts.
 * Delivery and real-time emits happen after commit.
 */
@Injectable()
export class EventProcessorService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(EventProcessorService.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private lastReminderScan = 0;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  onApplicationBootstrap(): void {
    const interval = this.config.get('NOTIFICATIONS_PROCESS_INTERVAL_MS', { infer: true });
    if (interval <= 0) return;
    this.timer = setInterval(() => {
      this.processOnce({}).catch((error: unknown) =>
        this.logger.error(
          `Event processing failed: ${error instanceof Error ? error.message : 'unknown'}`,
        ),
      );
    }, interval);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async processOnce(options: { includeReminders?: boolean }): Promise<{ created: number }> {
    if (this.running) return { created: 0 };
    this.running = true;
    try {
      const emits: PendingEmit[] = [];
      const created = await this.dataSource.transaction(async (tx) => {
        const [{ locked }] = await tx.query<{ locked: boolean }[]>(
          'SELECT pg_try_advisory_xact_lock($1) AS locked',
          [PROCESS_LOCK_KEY],
        );
        if (!locked) return [];
        const ids = [...(await this.processHistory(tx, emits)), ...(await this.processAudit(tx))];
        const scanDue = Date.now() - this.lastReminderScan > REMINDER_INTERVAL_MS;
        if (options.includeReminders || scanDue) {
          ids.push(...(await this.expiryReminders(tx)));
          this.lastReminderScan = Date.now();
        }
        return ids;
      });
      for (const e of emits) e.emit();
      await this.notifications.deliver(created);
      // Retry earlier failures.
      await this.notifications.deliver();
      return { created: created.length };
    } finally {
      this.running = false;
    }
  }

  // --- Booking status history ----------------------------------------------------------

  private async processHistory(tx: EntityManager, emits: PendingEmit[]): Promise<string[]> {
    const cursor = await this.cursor(tx, 'booking_status_history');
    const rows = await tx.query<HistoryRow[]>(
      `SELECT h.id, h.booking_id, h.from_status, h.to_status, h.metadata, h.occurred_at,
              b.reference, b.requested_by_user_id, b.service_category_code,
              v.registration_number, m.user_id AS assigned_driver_user_id
         FROM booking_status_history h
         JOIN bookings b ON b.id = h.booking_id
         LEFT JOIN vehicles v ON v.id = b.assigned_vehicle_id
         LEFT JOIN organization_memberships m ON m.id = b.assigned_driver_membership_id
        WHERE h.id > $1
        ORDER BY h.id
        LIMIT 500`,
      [cursor],
    );
    if (rows.length === 0) return [];

    const timeoutSeconds = String(
      this.config.get('DISPATCH_OFFER_TIMEOUT_SECONDS', { infer: true }),
    );
    const emergencyNumbers = this.config
      .get('PUBLIC_EMERGENCY_NUMBERS', { infer: true })
      .split(',')
      .join(' / ');
    const created: string[] = [];

    for (const row of rows) {
      const base = {
        reference: row.reference,
        emergencyNumbers,
        vehicleRegistration: row.registration_number ?? '',
      };
      const sourceKey = `history:${row.id}`;
      const status = {
        bookingId: row.booking_id,
        reference: row.reference,
        status: row.to_status,
        displayStatus: patientLabel(row.to_status),
        at: new Date(row.occurred_at).toISOString(),
      };
      emits.push({
        emit: () => {
          this.realtime.toBooking(row.booking_id, 'booking.status', status);
          this.realtime.toDispatch('booking.status', status);
        },
      });

      if (row.to_status === 'SEARCHING' && row.from_status === 'VALIDATED') {
        created.push(
          ...(await this.notifications.create(tx, {
            event: 'BOOKING_CONFIRMED',
            recipientUserIds: [row.requested_by_user_id],
            variables: base,
            bookingId: row.booking_id,
            sourceKey,
          })),
        );
      }

      const offerId = typeof row.metadata.offerId === 'string' ? row.metadata.offerId : null;
      if (
        offerId &&
        (row.to_status === 'OFFERED' ||
          (row.to_status === 'SEARCHING' && row.from_status === 'OFFERED'))
      ) {
        const [offer] = await tx.query<
          { driver_membership_id: string; user_id: string; expires_at: Date }[]
        >(
          `SELECT o.driver_membership_id, m.user_id, o.expires_at FROM dispatch_offers o
             JOIN organization_memberships m ON m.id = o.driver_membership_id WHERE o.id = $1`,
          [offerId],
        );
        if (offer && row.to_status === 'OFFERED') {
          created.push(
            ...(await this.notifications.create(tx, {
              event: 'OFFER_RECEIVED',
              recipientUserIds: [offer.user_id],
              variables: {
                reference: row.reference,
                serviceCategory: row.service_category_code,
                timeoutSeconds,
              },
              bookingId: row.booking_id,
              sourceKey,
            })),
          );
          emits.push({
            emit: () =>
              this.realtime.toDriver(offer.driver_membership_id, 'offer.new', {
                offerId,
                bookingReference: row.reference,
                serviceCategory: row.service_category_code,
                expiresAt: new Date(offer.expires_at).toISOString(),
              }),
          });
        } else if (offer) {
          emits.push({
            emit: () =>
              this.realtime.toDriver(offer.driver_membership_id, 'offer.closed', { offerId }),
          });
        }
      }

      const event = STATUS_EVENTS[row.to_status];
      if (event) {
        const recipients = [row.requested_by_user_id];
        if (event === 'BOOKING_CANCELLED' && row.assigned_driver_user_id) {
          recipients.push(row.assigned_driver_user_id);
        }
        created.push(
          ...(await this.notifications.create(tx, {
            event,
            recipientUserIds: recipients,
            variables: base,
            bookingId: row.booking_id,
            sourceKey,
          })),
        );
      }
    }
    await this.advance(tx, 'booking_status_history', rows[rows.length - 1].id);
    return created;
  }

  // --- Audit log (money events) ---------------------------------------------------------------

  private async processAudit(tx: EntityManager): Promise<string[]> {
    const cursor = await this.cursor(tx, 'audit_logs');
    const rows = await tx.query<
      { sequence: string; action: string; entity_id: string; metadata: Record<string, unknown> }[]
    >(
      `SELECT sequence, action, entity_id, metadata FROM audit_logs
        WHERE sequence > $1 ORDER BY sequence LIMIT 1000`,
      [cursor],
    );
    if (rows.length === 0) return [];
    const created: string[] = [];
    for (const row of rows) {
      let bookingId: string | null = null;
      let event: NotificationEvent | null = null;
      const variables: Record<string, string> = {};
      if (row.action === 'invoice.issued' && typeof row.metadata.bookingId === 'string') {
        bookingId = row.metadata.bookingId;
        event = 'INVOICE_ISSUED';
        variables.invoiceNumber =
          typeof row.metadata.invoiceNumber === 'string' ? row.metadata.invoiceNumber : '';
        variables.amount = formatRupees(Number(row.metadata.totalPaise ?? 0));
      } else if (row.action === 'payment.recorded' || row.action === 'payment.captured') {
        bookingId = row.entity_id;
        event = 'PAYMENT_RECEIVED';
        variables.amount = formatRupees(Number(row.metadata.amountPaise ?? 0));
      }
      if (row.action === 'membership.created' && typeof row.metadata.memberUserId === 'string') {
        // Staff invite (P1-D6): tell the person they were added; no personal data in the text.
        const [org] = await tx.query<{ name: string }[]>(
          'SELECT o.name FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id WHERE m.id = $1',
          [row.entity_id],
        );
        if (org) {
          created.push(
            ...(await this.notifications.create(tx, {
              event: 'STAFF_INVITED',
              recipientUserIds: [row.metadata.memberUserId],
              variables: { organizationName: org.name },
              bookingId: null,
              sourceKey: `audit:${row.sequence}`,
            })),
          );
        }
        continue;
      }
      const staffEvent = this.staffAlert(row);
      if (staffEvent) {
        created.push(
          ...(await this.notifications.create(tx, {
            event: staffEvent.event,
            recipientUserIds: await this.supervisors(tx),
            variables: staffEvent.variables,
            bookingId: staffEvent.bookingId,
            sourceKey: `audit:${row.sequence}`,
          })),
        );
        continue;
      }
      if (!event || !bookingId) continue;
      const [booking] = await tx.query<{ reference: string; requested_by_user_id: string }[]>(
        'SELECT reference, requested_by_user_id FROM bookings WHERE id = $1',
        [bookingId],
      );
      if (!booking) continue;
      created.push(
        ...(await this.notifications.create(tx, {
          event,
          recipientUserIds: [booking.requested_by_user_id],
          variables: { ...variables, reference: booking.reference },
          bookingId,
          sourceKey: `audit:${row.sequence}`,
        })),
      );
    }
    await this.advance(tx, 'audit_logs', rows[rows.length - 1].sequence);
    return created;
  }

  // --- Supervisor alerts (Milestone 6) ---------------------------------------------------------

  /** Maps an audit record to a supervisor alert; variables never contain personal data. */
  private staffAlert(row: {
    action: string;
    entity_id: string;
    metadata: Record<string, unknown>;
  }): {
    event: NotificationEvent;
    variables: Record<string, string>;
    bookingId: string | null;
  } | null {
    const m = row.metadata;
    const text = (v: unknown): string =>
      typeof v === 'string' || typeof v === 'number' ? String(v) : '';
    const alerting = (s: unknown) => s === 'HIGH' || s === 'CRITICAL';
    if (row.action === 'incident.reported' && alerting(m.severity)) {
      return {
        event: 'INCIDENT_ALERT',
        variables: {
          reference: text(m.reference),
          severity: text(m.severity),
          category: text(m.category),
        },
        bookingId: null,
      };
    }
    if (
      row.action === 'incident.severity_changed' &&
      alerting(m.severity) &&
      !alerting(m.previousSeverity)
    ) {
      return {
        event: 'INCIDENT_ALERT',
        variables: { reference: text(m.reference), severity: text(m.severity), category: '' },
        bookingId: null,
      };
    }
    if (row.action === 'incident.escalated') {
      return {
        event: 'INCIDENT_ESCALATED',
        variables: {
          reference: text(m.reference),
          severity: text(m.severity),
          level: text(m.level),
        },
        bookingId: null,
      };
    }
    if (row.action === 'complaint.created') {
      return {
        event: 'COMPLAINT_RECEIVED',
        variables: { reference: text(m.reference), bookingReference: text(m.bookingReference) },
        bookingId: null,
      };
    }
    if (row.action === 'feedback.low_rating') {
      return {
        event: 'LOW_RATING_ALERT',
        variables: { bookingReference: text(m.bookingReference), rating: text(m.rating) },
        bookingId: row.entity_id,
      };
    }
    return null;
  }

  /** Every active Shift Supervisor of the Bellnova operations organisation. */
  private async supervisors(tx: EntityManager): Promise<string[]> {
    const rows = await tx.query<{ user_id: string }[]>(
      `SELECT DISTINCT m.user_id FROM organization_memberships m
         JOIN organizations o ON o.id = m.organization_id AND o.type = 'PLATFORM' AND o.status = 'ACTIVE'
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id AND r.code = 'SHIFT_SUPERVISOR'
        WHERE m.status = 'ACTIVE'`,
    );
    return rows.map((r) => r.user_id);
  }

  // --- Compliance expiry reminders --------------------------------------------------------------

  private async expiryReminders(tx: EntityManager): Promise<string[]> {
    const today = todayIn(this.config.get('COMPLIANCE_TIMEZONE', { infer: true }));
    const days = this.config
      .get('NOTIFICATIONS_EXPIRY_REMINDER_DAYS', { infer: true })
      .split(',')
      .map(Number);
    const created: string[] = [];
    for (const d of days) {
      const docs = await tx.query<
        {
          id: string;
          organization_id: string;
          subject_type: string;
          type_name: string;
          registration_number: string | null;
          expiry_date: string;
        }[]
      >(
        `SELECT d.id, d.organization_id, d.subject_type, t.name AS type_name, v.registration_number,
                to_char(d.expiry_date, 'YYYY-MM-DD') AS expiry_date
           FROM compliance_documents d
           JOIN document_types t ON t.code = d.document_type_code
           LEFT JOIN vehicles v ON d.subject_type = 'VEHICLE' AND v.id = d.subject_id
          WHERE d.verification_status = 'VERIFIED' AND d.expiry_date = $1::date`,
        [addDays(today, d)],
      );
      for (const doc of docs) {
        const owners = await tx.query<{ user_id: string }[]>(
          `SELECT m.user_id FROM organization_memberships m
             JOIN membership_roles mr ON mr.membership_id = m.id
             JOIN roles r ON r.id = mr.role_id AND r.code = 'FLEET_OWNER'
            WHERE m.organization_id = $1 AND m.status = 'ACTIVE'`,
          [doc.organization_id],
        );
        const subjectLabel =
          doc.subject_type === 'VEHICLE'
            ? `vehicle ${doc.registration_number ?? ''}`.trim()
            : doc.subject_type === 'CREW'
              ? 'a crew member'
              : 'your company';
        created.push(
          ...(await this.notifications.create(tx, {
            event: 'DOCUMENT_EXPIRING',
            recipientUserIds: owners.map((o) => o.user_id),
            variables: {
              documentType: doc.type_name,
              subjectLabel,
              expiryDate: doc.expiry_date,
              daysRemaining: String(d),
            },
            bookingId: null,
            sourceKey: `document:${doc.id}:${d}`,
          })),
        );
      }
    }
    return created;
  }

  // --- cursors ----------------------------------------------------------------------------------

  private async cursor(tx: EntityManager, name: string): Promise<string> {
    const [row] = await tx.query<{ last_id: string }[]>(
      'SELECT last_id::text AS last_id FROM event_cursors WHERE name = $1 FOR UPDATE',
      [name],
    );
    return row.last_id;
  }

  private async advance(tx: EntityManager, name: string, lastId: string): Promise<void> {
    await tx.query('UPDATE event_cursors SET last_id = $2, updated_at = now() WHERE name = $1', [
      name,
      lastId,
    ]);
  }
}
