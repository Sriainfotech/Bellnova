import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { DataSource, EntityManager } from 'typeorm';
import { DomainEvents } from '../../common/events/domain-events';
import type { AppConfigService } from '../../config/config.helpers';
import { detectAllowedFileType } from '../../storage/file-type';
import { StorageService } from '../../storage/storage.service';
import { AuditService } from '../audit/audit.service';
import {
  alertsSupervisors,
  BOARD_PRIORITY,
  canTransitionIncident,
  generateReference,
  incidentPriority,
  type IncidentStatus,
  isEscalationDue,
  MAX_ESCALATION_LEVEL,
  type Severity,
} from './incident-rules';
import {
  Incident,
  IncidentAttachment,
  IncidentCategory,
  IncidentEvent,
  toPoint,
} from './incidents.entities';

export interface NewIncident {
  category: string;
  severity: Severity;
  description?: string;
  peopleInvolved?: string;
  bookingId?: string;
  vehicleId?: string;
  location?: { lat: number; lng: number };
}

const MAX_ATTACHMENTS = 10;

interface BoardOrdering {
  priority: number;
  since: string;
  unacknowledged?: boolean;
}

/**
 * Board order: highest priority first; within a priority, incidents nobody has
 * acknowledged yet come before acknowledged ones; then the oldest first.
 */
export function compareBoardItems(a: BoardOrdering, b: BoardOrdering): number {
  return (
    b.priority - a.priority ||
    Number(b.unacknowledged === true) - Number(a.unacknowledged === true) ||
    a.since.localeCompare(b.since)
  );
}

type Alert = {
  incidentId: string;
  reference: string;
  severity: Severity;
  category: string;
  level: number;
  kind: 'reported' | 'escalated' | 'severity_raised';
};

/**
 * Incidents (FTS §10): reporting, lifecycle, evidence attachments, automatic
 * escalation and the escalation board (DRD §6.1). Rules: incident-rules.ts and
 * docs/milestones/MILESTONE_6_PLAN.md. Defaults pending OQ-022.
 */
@Injectable()
export class IncidentsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(IncidentsService.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly events: DomainEvents,
    private readonly storage: StorageService,
  ) {}

  onApplicationBootstrap(): void {
    const seconds = this.config.get('INCIDENT_ESCALATION_CHECK_SECONDS', { infer: true });
    if (seconds <= 0) return;
    this.timer = setInterval(() => {
      this.escalateOverdue().catch((error: unknown) =>
        this.logger.error(
          `Incident escalation failed: ${error instanceof Error ? error.message : 'unknown'}`,
        ),
      );
    }, seconds * 1000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private get ackMinutes() {
    return {
      critical: this.config.get('INCIDENT_ACK_MINUTES_CRITICAL', { infer: true }),
      high: this.config.get('INCIDENT_ACK_MINUTES_HIGH', { infer: true }),
    };
  }

  categories() {
    return this.dataSource
      .getRepository(IncidentCategory)
      .find({ where: { isActive: true }, order: { sortOrder: 'ASC' } });
  }

  // ---------------------------------------------------------------------------
  // Reporting
  // ---------------------------------------------------------------------------

  /** One-step report by the crew: vehicle from the active shift, booking only if it is theirs. */
  async reportByCrew(
    organizationId: string,
    driverMembershipId: string,
    userId: string,
    input: NewIncident,
  ): Promise<Incident> {
    const [shift] = await this.dataSource.query<{ vehicle_id: string }[]>(
      `SELECT vehicle_id FROM vehicle_availability WHERE driver_membership_id = $1 AND status <> 'OFFLINE'`,
      [driverMembershipId],
    );
    if (input.bookingId) {
      const [own] = await this.dataSource.query<unknown[]>(
        'SELECT 1 FROM bookings WHERE id = $1 AND assigned_driver_membership_id = $2',
        [input.bookingId, driverMembershipId],
      );
      if (!own) throw new NotFoundException('Booking not found');
    }
    return this.create({
      source: 'CREW',
      reporterUserId: userId,
      organizationId,
      vehicleId: shift?.vehicle_id ?? null,
      input,
    });
  }

  /** Command staff report on behalf of a crew or for any booking or vehicle. */
  async reportByCommand(userId: string, input: NewIncident): Promise<Incident> {
    let organizationId: string | null = null;
    if (input.vehicleId) {
      const [vehicle] = await this.dataSource.query<{ organization_id: string }[]>(
        'SELECT organization_id FROM vehicles WHERE id = $1',
        [input.vehicleId],
      );
      if (!vehicle) throw new NotFoundException('Vehicle not found');
      organizationId = vehicle.organization_id;
    }
    if (input.bookingId) {
      const [booking] = await this.dataSource.query<
        { assigned_organization_id: string | null; assigned_vehicle_id: string | null }[]
      >('SELECT assigned_organization_id, assigned_vehicle_id FROM bookings WHERE id = $1', [
        input.bookingId,
      ]);
      if (!booking) throw new NotFoundException('Booking not found');
      organizationId ??= booking.assigned_organization_id;
      input = { ...input, vehicleId: input.vehicleId ?? booking.assigned_vehicle_id ?? undefined };
    }
    return this.create({
      source: 'COMMAND',
      reporterUserId: userId,
      organizationId,
      vehicleId: input.vehicleId ?? null,
      input,
    });
  }

  private async create(p: {
    source: 'CREW' | 'COMMAND';
    reporterUserId: string;
    organizationId: string | null;
    vehicleId: string | null;
    input: NewIncident;
  }): Promise<Incident> {
    const category = await this.dataSource
      .getRepository(IncidentCategory)
      .findOne({ where: { code: p.input.category, isActive: true } });
    if (!category) throw new BadRequestException(`Unknown incident category: ${p.input.category}`);

    const alerts: Alert[] = [];
    const incident = await this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(Incident);
      let reference = generateReference('IN');
      while (await repo.exists({ where: { reference } })) reference = generateReference('IN');

      const saved = await repo.save(
        repo.create({
          reference,
          source: p.source,
          reportedByUserId: p.reporterUserId,
          organizationId: p.organizationId,
          bookingId: p.input.bookingId ?? null,
          vehicleId: p.vehicleId,
          categoryCode: category.code,
          severity: p.input.severity,
          status: 'OPEN',
          escalationLevel: 1,
          description: p.input.description?.trim() || null,
          peopleInvolved: p.input.peopleInvolved?.trim() || null,
          location: p.input.location ? toPoint(p.input.location.lat, p.input.location.lng) : null,
        }),
      );
      await this.event(tx, saved.id, 'REPORTED', p.reporterUserId, null, {
        severity: saved.severity,
        category: category.code,
        source: p.source,
      });
      await this.audit.record(
        {
          action: 'incident.reported',
          entityType: 'incident',
          entityId: saved.id,
          organizationId: saved.organizationId,
          actorUserId: p.reporterUserId,
          // No description or names: only classification (privacy).
          metadata: {
            reference,
            severity: saved.severity,
            category: category.code,
            source: p.source,
          },
        },
        tx,
      );
      if (alertsSupervisors(saved.severity)) {
        alerts.push({
          incidentId: saved.id,
          reference,
          severity: saved.severity,
          category: category.code,
          level: 1,
          kind: 'reported',
        });
      }
      return saved;
    });
    await this.publish(alerts);
    return incident;
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  async acknowledge(id: string, actorUserId: string): Promise<Incident> {
    return this.mutate(id, async (tx, incident) => {
      this.assertTransition(incident, 'ACKNOWLEDGED');
      incident.status = 'ACKNOWLEDGED';
      incident.acknowledgedByUserId = actorUserId;
      incident.acknowledgedAt = new Date();
      await this.event(tx, id, 'ACKNOWLEDGED', actorUserId, null, {});
      await this.auditChange(tx, incident, 'incident.acknowledged', actorUserId, null);
    });
  }

  async addNote(id: string, actorUserId: string, note: string): Promise<Incident> {
    return this.mutate(id, async (tx, incident) => {
      if (incident.status === 'CLOSED')
        throw new ConflictException('A closed incident cannot be changed');
      await this.event(tx, id, 'NOTE', actorUserId, note.trim(), {});
    });
  }

  async changeSeverity(
    id: string,
    severity: Severity,
    reason: string,
    actorUserId: string,
  ): Promise<Incident> {
    const alerts: Alert[] = [];
    const incident = await this.mutate(id, async (tx, incident) => {
      if (incident.status === 'CLOSED')
        throw new ConflictException('A closed incident cannot be changed');
      const previous = incident.severity;
      if (previous === severity) throw new ConflictException(`Severity is already ${severity}`);
      incident.severity = severity;
      await this.event(tx, id, 'SEVERITY_CHANGED', actorUserId, reason.trim(), {
        previous,
        severity,
      });
      await this.audit.record(
        {
          action: 'incident.severity_changed',
          entityType: 'incident',
          entityId: id,
          organizationId: incident.organizationId,
          actorUserId,
          reason: reason.trim(),
          metadata: { reference: incident.reference, previousSeverity: previous, severity },
        },
        tx,
      );
      if (!alertsSupervisors(previous) && alertsSupervisors(severity)) {
        alerts.push({
          incidentId: id,
          reference: incident.reference,
          severity,
          category: incident.categoryCode,
          level: incident.escalationLevel,
          kind: 'severity_raised',
        });
      }
    });
    await this.publish(alerts);
    return incident;
  }

  async changeStatus(
    id: string,
    to: 'INVESTIGATING' | 'RESOLVED',
    note: string | undefined,
    actorUserId: string,
  ): Promise<Incident> {
    if (to === 'RESOLVED' && !note?.trim())
      throw new BadRequestException('A resolution note is required');
    return this.mutate(id, async (tx, incident) => {
      this.assertTransition(incident, to);
      incident.status = to;
      if (to === 'RESOLVED') {
        incident.resolvedByUserId = actorUserId;
        incident.resolvedAt = new Date();
        incident.resolutionNote = note?.trim() ?? null;
      }
      await this.event(
        tx,
        id,
        to === 'RESOLVED' ? 'RESOLVED' : 'INVESTIGATING',
        actorUserId,
        note?.trim() ?? null,
        {},
      );
      await this.auditChange(
        tx,
        incident,
        `incident.${to.toLowerCase()}`,
        actorUserId,
        note?.trim() ?? null,
      );
    });
  }

  async close(id: string, actorUserId: string): Promise<Incident> {
    return this.mutate(id, async (tx, incident) => {
      this.assertTransition(incident, 'CLOSED');
      incident.status = 'CLOSED';
      incident.closedByUserId = actorUserId;
      incident.closedAt = new Date();
      await this.event(tx, id, 'CLOSED', actorUserId, null, {});
      await this.auditChange(tx, incident, 'incident.closed', actorUserId, null);
    });
  }

  private assertTransition(incident: Incident, to: IncidentStatus): void {
    if (!canTransitionIncident(incident.status, to)) {
      throw new ConflictException(`Cannot move an incident from ${incident.status} to ${to}`);
    }
  }

  private async mutate(
    id: string,
    change: (tx: EntityManager, incident: Incident) => Promise<void>,
  ): Promise<Incident> {
    return this.dataSource.transaction(async (tx) => {
      const incident = await tx
        .getRepository(Incident)
        .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!incident) throw new NotFoundException('Incident not found');
      await change(tx, incident);
      await tx.getRepository(Incident).save(incident);
      return incident;
    });
  }

  private auditChange(
    tx: EntityManager,
    incident: Incident,
    action: string,
    actorUserId: string,
    reason: string | null,
  ) {
    return this.audit.record(
      {
        action,
        entityType: 'incident',
        entityId: incident.id,
        organizationId: incident.organizationId,
        actorUserId,
        reason,
        metadata: { reference: incident.reference, status: incident.status },
      },
      tx,
    );
  }

  private async event(
    tx: EntityManager,
    incidentId: string,
    eventType: string,
    actorUserId: string | null,
    note: string | null,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const repo = tx.getRepository(IncidentEvent);
    await repo.save(
      repo.create({ incidentId, eventType, actorUserId, note, metadata, occurredAt: new Date() }),
    );
  }

  // ---------------------------------------------------------------------------
  // Escalation
  // ---------------------------------------------------------------------------

  /** Raises the level of overdue unacknowledged incidents and alerts supervisors again. */
  async escalateOverdue(): Promise<{ escalated: { reference: string; level: number }[] }> {
    const alerts: Alert[] = [];
    const escalated = await this.dataSource.transaction(async (tx) => {
      const rows = await tx.query<{ id: string }[]>(
        `SELECT id FROM incidents
          WHERE status = 'OPEN' AND severity IN ('HIGH', 'CRITICAL') AND escalation_level < $1
          ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 100`,
        [MAX_ESCALATION_LEVEL],
      );
      const done: { reference: string; level: number }[] = [];
      for (const { id } of rows) {
        const incident = await tx.getRepository(Incident).findOneOrFail({ where: { id } });
        if (!isEscalationDue(incident, new Date(), this.ackMinutes)) continue;
        incident.escalationLevel += 1;
        incident.lastEscalatedAt = new Date();
        await tx.getRepository(Incident).save(incident);
        await this.event(tx, id, 'ESCALATED', null, null, { level: incident.escalationLevel });
        await this.audit.record(
          {
            action: 'incident.escalated',
            entityType: 'incident',
            entityId: id,
            organizationId: incident.organizationId,
            actorUserId: null,
            metadata: {
              reference: incident.reference,
              severity: incident.severity,
              level: incident.escalationLevel,
            },
          },
          tx,
        );
        alerts.push({
          incidentId: id,
          reference: incident.reference,
          severity: incident.severity,
          category: incident.categoryCode,
          level: incident.escalationLevel,
          kind: 'escalated',
        });
        done.push({ reference: incident.reference, level: incident.escalationLevel });
      }
      return done;
    });
    await this.publish(alerts);
    return { escalated };
  }

  private async publish(alerts: Alert[]): Promise<void> {
    for (const a of alerts) {
      await this.events.publish({ type: 'incident.alert', ...a, category: a.category });
    }
  }

  // ---------------------------------------------------------------------------
  // Evidence
  // ---------------------------------------------------------------------------

  async addAttachment(
    incidentId: string,
    buffer: Buffer | undefined,
    actorUserId: string,
    options: { onlyReporter: boolean },
  ): Promise<IncidentAttachment> {
    if (!buffer || buffer.length === 0) throw new BadRequestException('A file is required');
    const limitMb = this.config.get('STORAGE_MAX_UPLOAD_MB', { infer: true });
    if (buffer.length > limitMb * 1024 * 1024)
      throw new PayloadTooLargeException(`File exceeds the ${limitMb} MB limit`);
    const detected = detectAllowedFileType(buffer);
    if (!detected)
      throw new UnsupportedMediaTypeException('Only PDF, JPEG and PNG files are accepted');

    const incident = await this.dataSource
      .getRepository(Incident)
      .findOne({ where: { id: incidentId } });
    if (!incident) throw new NotFoundException('Incident not found');
    if (options.onlyReporter && incident.reportedByUserId !== actorUserId) {
      throw new NotFoundException('Incident not found');
    }
    if (incident.status === 'CLOSED')
      throw new ConflictException('A closed incident cannot be changed');
    const count = await this.dataSource
      .getRepository(IncidentAttachment)
      .count({ where: { incidentId } });
    if (count >= MAX_ATTACHMENTS)
      throw new ConflictException(`An incident can have at most ${MAX_ATTACHMENTS} attachments`);

    const fileId = randomUUID();
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    const storageKey = `incidents/${incidentId}/${fileId}.${detected.extension}`;
    await this.storage.putObject(storageKey, buffer, detected.contentType, sha256);

    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(IncidentAttachment);
      const file = await repo.save(
        repo.create({
          id: fileId,
          incidentId,
          storageKey,
          contentType: detected.contentType,
          sizeBytes: buffer.length,
          sha256,
          uploadedByUserId: actorUserId,
        }),
      );
      await this.event(tx, incidentId, 'ATTACHMENT_ADDED', actorUserId, null, {
        fileId,
        contentType: detected.contentType,
      });
      await this.audit.record(
        {
          action: 'incident.attachment_added',
          entityType: 'incident',
          entityId: incidentId,
          organizationId: incident.organizationId,
          actorUserId,
          metadata: {
            reference: incident.reference,
            fileId,
            contentType: detected.contentType,
            sizeBytes: buffer.length,
          },
        },
        tx,
      );
      return file;
    });
  }

  async openAttachment(
    incidentId: string,
    fileId: string,
    actorUserId: string,
  ): Promise<{ file: IncidentAttachment; stream: Readable }> {
    const file = await this.dataSource
      .getRepository(IncidentAttachment)
      .findOne({ where: { id: fileId, incidentId } });
    if (!file) throw new NotFoundException('File not found');
    const incident = await this.dataSource
      .getRepository(Incident)
      .findOneOrFail({ where: { id: incidentId } });
    await this.audit.record({
      action: 'incident.attachment_downloaded',
      entityType: 'incident',
      entityId: incidentId,
      organizationId: incident.organizationId,
      actorUserId,
      metadata: { reference: incident.reference, fileId },
    });
    return { file, stream: await this.storage.getObjectStream(file.storageKey) };
  }

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------

  async list(
    filter: { status?: IncidentStatus; severity?: Severity; organizationId?: string },
    limit: number,
  ) {
    const where: string[] = [];
    const params: unknown[] = [];
    for (const [column, value] of [
      ['i.status', filter.status],
      ['i.severity', filter.severity],
      ['i.organization_id', filter.organizationId],
    ] as const) {
      if (value) {
        params.push(value);
        where.push(`${column} = $${params.length}`);
      }
    }
    params.push(limit);
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT i.id, i.reference, i.source, i.organization_id, o.name AS organization_name, i.booking_id,
              b.reference AS booking_reference, i.vehicle_id, v.registration_number, i.category_code, i.severity,
              i.status, i.escalation_level, i.created_at, i.acknowledged_at, i.resolved_at
         FROM incidents i
         LEFT JOIN organizations o ON o.id = i.organization_id
         LEFT JOIN bookings b ON b.id = i.booking_id
         LEFT JOIN vehicles v ON v.id = i.vehicle_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY (i.status IN ('OPEN', 'ACKNOWLEDGED', 'INVESTIGATING')) DESC,
                 CASE i.severity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END DESC,
                 i.created_at DESC
        LIMIT $${params.length}`,
      params,
    );
    return rows.map((r) => this.listView(r));
  }

  private listView(r: Record<string, unknown>) {
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    return {
      id: r.id,
      reference: r.reference,
      source: r.source,
      organizationId: r.organization_id,
      organizationName: r.organization_name,
      bookingId: r.booking_id,
      bookingReference: r.booking_reference,
      vehicleId: r.vehicle_id,
      vehicleRegistration: r.registration_number,
      category: r.category_code,
      severity: r.severity,
      status: r.status,
      escalationLevel: r.escalation_level,
      createdAt: iso(r.created_at),
      acknowledgedAt: iso(r.acknowledged_at),
      resolvedAt: iso(r.resolved_at),
    };
  }

  /** Full detail with timeline, attachments and the linked trip evidence. */
  async detail(id: string) {
    const incident = await this.dataSource.getRepository(Incident).findOne({ where: { id } });
    if (!incident) throw new NotFoundException('Incident not found');
    const [timeline, attachments] = await Promise.all([
      this.dataSource
        .getRepository(IncidentEvent)
        .find({ where: { incidentId: id }, order: { id: 'ASC' } }),
      this.dataSource
        .getRepository(IncidentAttachment)
        .find({ where: { incidentId: id }, order: { createdAt: 'ASC' } }),
    ]);
    let trip: unknown = null;
    if (incident.bookingId) {
      const [history, [gps]] = await Promise.all([
        this.dataSource.query<{ to_status: string; occurred_at: Date }[]>(
          'SELECT to_status, occurred_at FROM booking_status_history WHERE booking_id = $1 ORDER BY id',
          [incident.bookingId],
        ),
        this.dataSource.query<{ n: string }[]>(
          'SELECT count(*)::text AS n FROM trip_locations WHERE booking_id = $1',
          [incident.bookingId],
        ),
      ]);
      trip = {
        bookingId: incident.bookingId,
        statusTimeline: history.map((h) => ({
          status: h.to_status,
          at: new Date(h.occurred_at).toISOString(),
        })),
        gpsFixCount: Number(gps.n),
      };
    }
    return {
      id: incident.id,
      reference: incident.reference,
      source: incident.source,
      organizationId: incident.organizationId,
      bookingId: incident.bookingId,
      vehicleId: incident.vehicleId,
      category: incident.categoryCode,
      severity: incident.severity,
      status: incident.status,
      escalationLevel: incident.escalationLevel,
      description: incident.description,
      peopleInvolved: incident.peopleInvolved,
      location: incident.location
        ? { lat: incident.location.coordinates[1], lng: incident.location.coordinates[0] }
        : null,
      reportedByUserId: incident.reportedByUserId,
      acknowledgedAt: incident.acknowledgedAt?.toISOString() ?? null,
      resolvedAt: incident.resolvedAt?.toISOString() ?? null,
      resolutionNote: incident.resolutionNote,
      closedAt: incident.closedAt?.toISOString() ?? null,
      createdAt: incident.createdAt.toISOString(),
      timeline: timeline.map((e) => ({
        type: e.eventType,
        actorUserId: e.actorUserId,
        note: e.note,
        metadata: e.metadata,
        at: e.occurredAt.toISOString(),
      })),
      attachments: attachments.map((a) => ({
        id: a.id,
        contentType: a.contentType,
        sizeBytes: a.sizeBytes,
        sha256: a.sha256,
        uploadedAt: a.createdAt.toISOString(),
      })),
      trip,
    };
  }

  // ---------------------------------------------------------------------------
  // Escalation board (DRD §6.1)
  // ---------------------------------------------------------------------------

  async board() {
    const lateMinutes = this.config.get('ESCALATION_LATE_ARRIVAL_MINUTES', { infer: true });
    const lowRating = this.config.get('FEEDBACK_LOW_RATING_THRESHOLD', { infer: true });
    const ack = this.ackMinutes;
    const iso = (v: unknown) => new Date(v as string).toISOString();

    const [incidents, noAmbulance, failed, late, complaints, ratings] = await Promise.all([
      this.dataSource.query<
        {
          id: string;
          reference: string;
          category_code: string;
          severity: Severity;
          status: IncidentStatus;
          escalation_level: number;
          created_at: Date;
        }[]
      >(
        `SELECT id, reference, category_code, severity, status, escalation_level, created_at FROM incidents
          WHERE status IN ('OPEN', 'ACKNOWLEDGED', 'INVESTIGATING') ORDER BY created_at LIMIT 200`,
      ),
      this.dataSource.query<{ id: string; reference: string; search_exhausted_at: Date }[]>(
        `SELECT id, reference, search_exhausted_at FROM bookings
          WHERE status = 'SEARCHING' AND search_exhausted_at IS NOT NULL ORDER BY search_exhausted_at LIMIT 100`,
      ),
      this.dataSource.query<
        { id: string; reference: string; status_reason: string | null; updated_at: Date }[]
      >(
        `SELECT id, reference, status_reason, updated_at FROM bookings
          WHERE status = 'FAILED' AND updated_at > now() - interval '24 hours' ORDER BY updated_at DESC LIMIT 100`,
      ),
      this.dataSource.query<{ id: string; reference: string; status: string; accepted_at: Date }[]>(
        `SELECT b.id, b.reference, b.status, h.at AS accepted_at FROM bookings b
           JOIN LATERAL (SELECT max(occurred_at) AS at FROM booking_status_history
                          WHERE booking_id = b.id AND to_status = 'ACCEPTED') h ON true
          WHERE b.status IN ('ACCEPTED', 'EN_ROUTE') AND h.at <= now() - make_interval(mins => $1)
          ORDER BY h.at LIMIT 100`,
        [lateMinutes],
      ),
      this.dataSource.query<
        { id: string; reference: string; category: string; status: string; created_at: Date }[]
      >(
        `SELECT id, reference, category, status, created_at FROM complaints
          WHERE status IN ('OPEN', 'IN_REVIEW') ORDER BY created_at LIMIT 100`,
      ),
      this.dataSource.query<
        { booking_id: string; reference: string; rating: number; created_at: Date }[]
      >(
        `SELECT f.booking_id, b.reference, f.rating, f.created_at FROM trip_feedback f
           JOIN bookings b ON b.id = f.booking_id
          WHERE f.rating <= $1 AND f.created_at > now() - interval '7 days' ORDER BY f.created_at DESC LIMIT 100`,
        [lowRating],
      ),
    ]);

    const items = [
      ...incidents.map((i) => ({
        type: 'INCIDENT' as const,
        priority: incidentPriority(i.severity),
        severity: i.severity,
        id: i.id,
        reference: i.reference,
        detail: `${i.category_code} (${i.status}, level ${i.escalation_level})`,
        unacknowledged: i.status === 'OPEN',
        overdue:
          i.status === 'OPEN' &&
          isEscalationDue(
            {
              severity: i.severity,
              status: i.status,
              escalationLevel: 1,
              createdAt: new Date(i.created_at),
              lastEscalatedAt: null,
            },
            new Date(),
            ack,
          ),
        since: iso(i.created_at),
      })),
      ...noAmbulance.map((b) => ({
        type: 'NO_AMBULANCE' as const,
        priority: BOARD_PRIORITY.NO_AMBULANCE,
        severity: 'HIGH',
        id: b.id,
        reference: b.reference,
        detail: 'No eligible ambulance available',
        since: iso(b.search_exhausted_at),
      })),
      ...failed.map((b) => ({
        type: 'FAILED_BOOKING' as const,
        priority: BOARD_PRIORITY.FAILED_BOOKING,
        severity: 'HIGH',
        id: b.id,
        reference: b.reference,
        detail: b.status_reason ?? 'Booking failed',
        since: iso(b.updated_at),
      })),
      ...late.map((b) => ({
        type: 'LATE_ARRIVAL' as const,
        priority: BOARD_PRIORITY.LATE_ARRIVAL,
        severity: 'MEDIUM',
        id: b.id,
        reference: b.reference,
        detail: `Assigned ambulance has not arrived (${b.status})`,
        since: iso(b.accepted_at),
      })),
      ...complaints.map((c) => ({
        type: 'COMPLAINT' as const,
        priority: BOARD_PRIORITY.COMPLAINT,
        severity: 'MEDIUM',
        id: c.id,
        reference: c.reference,
        detail: `${c.category} (${c.status})`,
        since: iso(c.created_at),
      })),
      ...ratings.map((r) => ({
        type: 'LOW_RATING' as const,
        priority: BOARD_PRIORITY.LOW_RATING,
        severity: 'LOW',
        id: r.booking_id,
        reference: r.reference,
        detail: `Rated ${r.rating} out of 5`,
        since: iso(r.created_at),
      })),
    ].sort(compareBoardItems);

    return {
      generatedAt: new Date().toISOString(),
      counts: this.counts(items.map((i) => i.type)),
      items,
    };
  }

  private counts(types: string[]): Record<string, number> {
    const result: Record<string, number> = {};
    for (const t of types) result[t] = (result[t] ?? 0) + 1;
    return result;
  }

  /** Incidents of a fleet partner's own vehicles (Fleet Portal, FTS §3.3). */
  forOrganization(organizationId: string, limit: number) {
    return this.list({ organizationId }, limit);
  }
}
