import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { ComplaintStatus, IncidentStatus, Severity } from './incident-rules';

const point = { type: 'geography', spatialFeatureType: 'Point', srid: 4326 } as const;

export interface GeoPoint {
  type: 'Point';
  coordinates: [number, number];
}

@Entity({ name: 'incident_categories' })
export class IncidentCategory {
  @PrimaryColumn({ type: 'varchar', length: 30 }) code!: string;
  @Column({ type: 'varchar', length: 80 }) name!: string;
  @Column({ type: 'text' }) description!: string;
  @Column({ name: 'default_severity', type: 'varchar', length: 10 }) defaultSeverity!: Severity;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ name: 'sort_order', type: 'integer', default: 0 }) sortOrder!: number;
}

@Entity({ name: 'incidents' })
export class Incident {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'varchar', length: 12 }) reference!: string;
  @Column({ type: 'varchar', length: 10 }) source!: 'CREW' | 'COMMAND';
  @Column({ name: 'reported_by_user_id', type: 'uuid' }) reportedByUserId!: string;
  @Column({ name: 'organization_id', type: 'uuid', nullable: true }) organizationId!: string | null;
  @Column({ name: 'booking_id', type: 'uuid', nullable: true }) bookingId!: string | null;
  @Column({ name: 'vehicle_id', type: 'uuid', nullable: true }) vehicleId!: string | null;
  @Column({ name: 'category_code', type: 'varchar', length: 30 }) categoryCode!: string;
  @Column({ type: 'varchar', length: 10 }) severity!: Severity;
  @Column({ type: 'varchar', length: 14, default: 'OPEN' }) status!: IncidentStatus;
  @Column({ name: 'escalation_level', type: 'integer', default: 1 }) escalationLevel!: number;
  @Column({ name: 'last_escalated_at', type: 'timestamptz', nullable: true })
  lastEscalatedAt!: Date | null;
  @Column({ type: 'varchar', length: 2000, nullable: true }) description!: string | null;
  @Column({ name: 'people_involved', type: 'varchar', length: 500, nullable: true })
  peopleInvolved!: string | null;
  @Column({ ...point, nullable: true }) location!: GeoPoint | null;
  @Column({ name: 'acknowledged_by_user_id', type: 'uuid', nullable: true })
  acknowledgedByUserId!: string | null;
  @Column({ name: 'acknowledged_at', type: 'timestamptz', nullable: true })
  acknowledgedAt!: Date | null;
  @Column({ name: 'resolved_by_user_id', type: 'uuid', nullable: true }) resolvedByUserId!:
    string | null;
  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true }) resolvedAt!: Date | null;
  @Column({ name: 'resolution_note', type: 'varchar', length: 1000, nullable: true })
  resolutionNote!: string | null;
  @Column({ name: 'closed_by_user_id', type: 'uuid', nullable: true }) closedByUserId!:
    string | null;
  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true }) closedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'incident_events' })
export class IncidentEvent {
  @PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' }) id!: string;
  @Column({ name: 'incident_id', type: 'uuid' }) incidentId!: string;
  @Column({ name: 'event_type', type: 'varchar', length: 30 }) eventType!: string;
  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true }) actorUserId!: string | null;
  @Column({ type: 'varchar', length: 1000, nullable: true }) note!: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) metadata!: Record<string, unknown>;
  @Column({ name: 'occurred_at', type: 'timestamptz' }) occurredAt!: Date;
}

@Entity({ name: 'incident_attachments' })
export class IncidentAttachment {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'incident_id', type: 'uuid' }) incidentId!: string;
  @Column({ name: 'storage_key', type: 'varchar', length: 300 }) storageKey!: string;
  @Column({ name: 'content_type', type: 'varchar', length: 60 }) contentType!: string;
  @Column({ name: 'size_bytes', type: 'integer' }) sizeBytes!: number;
  @Column({ type: 'char', length: 64 }) sha256!: string;
  @Column({ name: 'uploaded_by_user_id', type: 'uuid', nullable: true }) uploadedByUserId!:
    string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export type ComplaintCategory = 'SERVICE_DELAY' | 'CREW_CONDUCT' | 'BILLING' | 'SAFETY' | 'OTHER';
export const COMPLAINT_CATEGORIES: ComplaintCategory[] = [
  'SERVICE_DELAY',
  'CREW_CONDUCT',
  'BILLING',
  'SAFETY',
  'OTHER',
];

@Entity({ name: 'complaints' })
export class Complaint {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'varchar', length: 12 }) reference!: string;
  @Column({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'submitted_by_user_id', type: 'uuid' }) submittedByUserId!: string;
  @Column({ name: 'hospital_organization_id', type: 'uuid', nullable: true })
  hospitalOrganizationId!: string | null;
  @Column({ type: 'varchar', length: 20 }) category!: ComplaintCategory;
  @Column({ type: 'varchar', length: 2000 }) description!: string;
  @Column({ type: 'varchar', length: 12, default: 'OPEN' }) status!: ComplaintStatus;
  @Column({ name: 'assigned_to_user_id', type: 'uuid', nullable: true }) assignedToUserId!:
    string | null;
  @Column({ name: 'resolution_note', type: 'varchar', length: 1000, nullable: true })
  resolutionNote!: string | null;
  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true }) resolvedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'trip_feedback' })
export class TripFeedback {
  @PrimaryColumn({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'submitted_by_user_id', type: 'uuid' }) submittedByUserId!: string;
  @Column({ type: 'smallint' }) rating!: number;
  @Column({ type: 'varchar', length: 500, nullable: true }) comment!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export const INCIDENT_ENTITIES = [
  IncidentCategory,
  Incident,
  IncidentEvent,
  IncidentAttachment,
  Complaint,
  TripFeedback,
];

export const toPoint = (lat: number, lng: number): GeoPoint => ({
  type: 'Point',
  coordinates: [lng, lat],
});
