import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { BookingStatus } from './booking-rules';

/** GeoJSON point: coordinates are [longitude, latitude] (WGS 84). */
export interface GeoPoint {
  type: 'Point';
  coordinates: [number, number];
}

const point = { type: 'geography', spatialFeatureType: 'Point', srid: 4326 } as const;

@Entity({ name: 'cancellation_reasons' })
export class CancellationReason {
  @PrimaryColumn({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 120 }) label!: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ name: 'sort_order', type: 'integer', default: 0 }) sortOrder!: number;
}

@Entity({ name: 'bookings' })
export class Booking {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'varchar', length: 12 }) reference!: string;
  @Column({ type: 'varchar', length: 16 }) channel!: 'PATIENT' | 'HOSPITAL';
  @Column({ name: 'requested_by_user_id', type: 'uuid' }) requestedByUserId!: string;
  @Column({ name: 'hospital_organization_id', type: 'uuid', nullable: true })
  hospitalOrganizationId!: string | null;
  @Column({ name: 'hospital_reference', type: 'varchar', length: 64, nullable: true })
  hospitalReference!: string | null;
  @Column({ name: 'service_category_code', type: 'varchar', length: 40 })
  serviceCategoryCode!: string;
  @Column({ name: 'pickup_location', ...point }) pickupLocation!: GeoPoint;
  @Column({ name: 'pickup_address', type: 'varchar', length: 300 }) pickupAddress!: string;
  @Column({ name: 'pickup_landmark', type: 'varchar', length: 200, nullable: true })
  pickupLandmark!: string | null;
  @Column({ name: 'destination_location', ...point }) destinationLocation!: GeoPoint;
  @Column({ name: 'destination_address', type: 'varchar', length: 300 })
  destinationAddress!: string;
  @Column({ type: 'varchar', length: 20, default: 'CREATED' }) status!: BookingStatus;
  @Column({ name: 'status_reason', type: 'varchar', length: 500, nullable: true })
  statusReason!: string | null;
  @Column({ name: 'cancellation_reason_code', type: 'varchar', length: 40, nullable: true })
  cancellationReasonCode!: string | null;
  @Column({ name: 'search_exhausted_at', type: 'timestamptz', nullable: true })
  searchExhaustedAt!: Date | null;
  @Column({ name: 'assigned_vehicle_id', type: 'uuid', nullable: true })
  assignedVehicleId!: string | null;
  @Column({ name: 'assigned_driver_membership_id', type: 'uuid', nullable: true })
  assignedDriverMembershipId!: string | null;
  @Column({ name: 'assigned_organization_id', type: 'uuid', nullable: true })
  assignedOrganizationId!: string | null;
  @Column({ name: 'idempotency_key', type: 'varchar', length: 128 }) idempotencyKey!: string;
  @Column({ name: 'request_hash', type: 'char', length: 64 }) requestHash!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'booking_patient_details' })
export class BookingPatientDetails {
  @PrimaryColumn({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'patient_name', type: 'varchar', length: 120, nullable: true })
  patientName!: string | null;
  @Column({ name: 'contact_phone', type: 'varchar', length: 16 }) contactPhone!: string;
  @Column({ name: 'mobility_needs', type: 'varchar', length: 300, nullable: true })
  mobilityNeeds!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
}

@Entity({ name: 'booking_status_history' })
export class BookingStatusHistory {
  @PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' }) id!: string;
  @Column({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'from_status', type: 'varchar', length: 20, nullable: true })
  fromStatus!: BookingStatus | null;
  @Column({ name: 'to_status', type: 'varchar', length: 20 }) toStatus!: BookingStatus;
  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true }) actorUserId!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) reason!: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) metadata!: Record<string, unknown>;
  @Column({ name: 'occurred_at', type: 'timestamptz' }) occurredAt!: Date;
}

export type AvailabilityStatus = 'ONLINE' | 'BUSY' | 'OFFLINE';

@Entity({ name: 'vehicle_availability' })
export class VehicleAvailability {
  @PrimaryColumn({ name: 'vehicle_id', type: 'uuid' }) vehicleId!: string;
  @Column({ name: 'organization_id', type: 'uuid' }) organizationId!: string;
  @Column({ name: 'driver_membership_id', type: 'uuid' }) driverMembershipId!: string;
  @Column({ type: 'varchar', length: 16 }) status!: AvailabilityStatus;
  @Column({ name: 'last_location', ...point, nullable: true }) lastLocation!: GeoPoint | null;
  @Column({ name: 'last_location_at', type: 'timestamptz', nullable: true })
  lastLocationAt!: Date | null;
  @Column({ name: 'last_accuracy_m', type: 'integer', nullable: true })
  lastAccuracyM!: number | null;
  @Column({ name: 'battery_percent', type: 'smallint', nullable: true })
  batteryPercent!: number | null;
  @Column({ name: 'network_type', type: 'varchar', length: 16, nullable: true })
  networkType!: string | null;
  @Column({ name: 'shift_started_at', type: 'timestamptz' }) shiftStartedAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

export type OfferStatus = 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'WITHDRAWN';

@Entity({ name: 'dispatch_offers' })
export class DispatchOffer {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'vehicle_id', type: 'uuid' }) vehicleId!: string;
  @Column({ name: 'driver_membership_id', type: 'uuid' }) driverMembershipId!: string;
  @Column({ name: 'organization_id', type: 'uuid' }) organizationId!: string;
  @Column({ type: 'integer', nullable: true }) rank!: number | null;
  @Column({ name: 'distance_m', type: 'integer', nullable: true }) distanceM!: number | null;
  @Column({ type: 'varchar', length: 16, default: 'OFFERED' }) status!: OfferStatus;
  @Column({ name: 'is_override', type: 'boolean', default: false }) isOverride!: boolean;
  @Column({ name: 'override_reason', type: 'varchar', length: 500, nullable: true })
  overrideReason!: string | null;
  @Column({ name: 'offered_by_user_id', type: 'uuid', nullable: true })
  offeredByUserId!: string | null;
  @CreateDateColumn({ name: 'offered_at', type: 'timestamptz' }) offeredAt!: Date;
  @Column({ name: 'expires_at', type: 'timestamptz' }) expiresAt!: Date;
  @Column({ name: 'responded_at', type: 'timestamptz', nullable: true }) respondedAt!: Date | null;
  @Column({ name: 'decline_reason', type: 'varchar', length: 300, nullable: true })
  declineReason!: string | null;
}

@Entity({ name: 'trip_locations' })
export class TripLocation {
  @PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' }) id!: string;
  @Column({ name: 'booking_id', type: 'uuid' }) bookingId!: string;
  @Column({ name: 'vehicle_id', type: 'uuid' }) vehicleId!: string;
  @Column({ ...point }) location!: GeoPoint;
  @Column({ name: 'accuracy_m', type: 'integer', nullable: true }) accuracyM!: number | null;
  @Column({ name: 'recorded_at', type: 'timestamptz' }) recordedAt!: Date;
  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' }) receivedAt!: Date;
}

export const DISPATCH_ENTITIES = [
  CancellationReason,
  Booking,
  BookingPatientDetails,
  BookingStatusHistory,
  VehicleAvailability,
  DispatchOffer,
  TripLocation,
];

export const toPoint = (lat: number, lng: number): GeoPoint => ({
  type: 'Point',
  coordinates: [lng, lat],
});

export const fromPoint = (p: GeoPoint): { lat: number; lng: number } => ({
  lat: p.coordinates[1],
  lng: p.coordinates[0],
});
