import { ApiProperty } from '@nestjs/swagger';
import { BOOKING_STATUSES } from '../booking-rules';
import { QUEUE_SEGMENTS } from '../queue-segments';

/**
 * Response schemas of the Command Centre endpoints. They exist so that web and mobile clients are
 * generated from the contract (docs/api/openapi.json) instead of hand-writing response types, and so
 * backend e2e tests can validate real responses against them (test/openapi-contract.e2e-spec.ts).
 * Keep them in step with the objects the controllers return.
 */

const PATIENT_LABELS = [
  'REQUESTED',
  'SEARCHING',
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'ON_TRIP',
  'COMPLETED',
  'CANCELLED',
  'NOT_FULFILLED',
];

export class PlaceResponse {
  @ApiProperty() lat!: number;
  @ApiProperty() lng!: number;
  @ApiProperty() address!: string;
  @ApiProperty({ type: String, nullable: true }) landmark?: string | null;
}

export class DestinationResponse {
  @ApiProperty() lat!: number;
  @ApiProperty() lng!: number;
  @ApiProperty() address!: string;
}

export class BookingSummaryResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'BN8K3F2Q' }) reference!: string;
  @ApiProperty({ enum: ['PATIENT', 'HOSPITAL'] }) channel!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) hospitalOrganizationId!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) hospitalReference!: string | null;
  @ApiProperty({ enum: BOOKING_STATUSES }) status!: string;
  @ApiProperty({ enum: PATIENT_LABELS, description: 'Patient-facing progress label (DRD §3.3)' })
  displayStatus!: string;
  @ApiProperty({ type: String, nullable: true }) statusReason!: string | null;
  @ApiProperty({ type: String, nullable: true }) cancellationReasonCode!: string | null;
  @ApiProperty({ example: 'BLS' }) serviceCategory!: string;
  @ApiProperty({ type: PlaceResponse }) pickup!: PlaceResponse;
  @ApiProperty({ type: DestinationResponse }) destination!: DestinationResponse;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Set while no eligible ambulance has been found',
  })
  noEligibleAmbulanceSince!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

/**
 * Unaudited views (the queue and the live timeline) must carry NO free text: hospital references, status
 * reasons, landmarks, notes or decline reasons can contain patient details. Those stay in the audited
 * detail endpoint. This is the safe subset of the booking summary.
 */
export class SafePlaceResponse {
  @ApiProperty() lat!: number;
  @ApiProperty() lng!: number;
  @ApiProperty() address!: string;
}

export class BookingListSummaryResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'BN8K3F2Q' }) reference!: string;
  @ApiProperty({ enum: ['PATIENT', 'HOSPITAL'] }) channel!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) hospitalOrganizationId!:
    string | null;
  @ApiProperty({ enum: BOOKING_STATUSES }) status!: string;
  @ApiProperty({ enum: PATIENT_LABELS, description: 'Patient-facing progress label (DRD §3.3)' })
  displayStatus!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Coded reason, never free text' })
  cancellationReasonCode!: string | null;
  @ApiProperty({ example: 'BLS' }) serviceCategory!: string;
  @ApiProperty({ type: SafePlaceResponse }) pickup!: SafePlaceResponse;
  @ApiProperty({ type: DestinationResponse }) destination!: DestinationResponse;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  noEligibleAmbulanceSince!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class QueueItemResponse extends BookingListSummaryResponse {
  @ApiProperty({ description: 'Seconds since the booking was created' }) ageSeconds!: number;
  @ApiProperty({ description: 'True when no eligible ambulance was found (unfulfilled)' })
  needsAttention!: boolean;
  @ApiProperty({
    enum: QUEUE_SEGMENTS,
    isArray: true,
    description:
      'Queue segments decided by the backend (queue-segments.ts). A booking may be in several.',
  })
  segments!: string[];
}

export class PatientContactResponse {
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty() contactPhone!: string;
  @ApiProperty({ type: String, nullable: true }) mobilityNeeds!: string | null;
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
}

export class TimelineEntryResponse {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Previous status; null for the first entry',
  })
  from!: string | null;
  @ApiProperty({ enum: BOOKING_STATUSES }) to!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) actorUserId!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: 'object', additionalProperties: true }) metadata!: Record<string, unknown>;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class OfferResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) vehicleId!: string;
  @ApiProperty({ format: 'uuid' }) organizationId!: string;
  @ApiProperty() rank!: number;
  @ApiProperty({ type: Number, nullable: true }) distanceM!: number | null;
  @ApiProperty({ enum: ['OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN'] })
  status!: string;
  @ApiProperty() isOverride!: boolean;
  @ApiProperty({ type: String, nullable: true }) overrideReason!: string | null;
  @ApiProperty({ format: 'date-time' }) offeredAt!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) respondedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) declineReason!: string | null;
}

export class SafeTimelineEntryResponse {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Previous status; null for the first entry',
  })
  from!: string | null;
  @ApiProperty({ enum: BOOKING_STATUSES }) to!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) actorUserId!: string | null;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class SafeOfferResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) vehicleId!: string;
  @ApiProperty({ format: 'uuid' }) organizationId!: string;
  @ApiProperty({ type: Number, nullable: true }) rank!: number | null;
  @ApiProperty({ type: Number, nullable: true }) distanceM!: number | null;
  @ApiProperty({ enum: ['OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN'] })
  status!: string;
  @ApiProperty() isOverride!: boolean;
  @ApiProperty({ format: 'date-time' }) offeredAt!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) respondedAt!: string | null;
}

export class BookingTimelineResponse extends BookingListSummaryResponse {
  @ApiProperty({
    format: 'date-time',
    description: 'Server time when this view was produced (clients judge freshness from it)',
  })
  generatedAt!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) assignedVehicleId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) assignedOrganizationId!:
    string | null;
  @ApiProperty({ type: [SafeTimelineEntryResponse] }) timeline!: SafeTimelineEntryResponse[];
  @ApiProperty({ type: [SafeOfferResponse] }) offers!: SafeOfferResponse[];
}

export class DispatchBookingDetailResponse extends BookingSummaryResponse {
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) assignedVehicleId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) assignedOrganizationId!:
    string | null;
  @ApiProperty({ type: PatientContactResponse }) patient!: PatientContactResponse;
  @ApiProperty({ type: [TimelineEntryResponse] }) timeline!: TimelineEntryResponse[];
  @ApiProperty({ type: [OfferResponse] }) offers!: OfferResponse[];
  @ApiProperty({ description: 'Masked contact number' }) requesterContact!: string;
}

export class SegmentCountsResponse {
  @ApiProperty() EMERGENCY!: number;
  @ApiProperty({ description: 'Always 0: scheduled bookings are not built yet (OQ-011)' })
  SCHEDULED!: number;
  @ApiProperty() HOSPITAL!: number;
  @ApiProperty() UNFULFILLED!: number;
  @ApiProperty() DELAYED!: number;
}

export class VehicleCountsResponse {
  @ApiProperty({ description: 'On shift and available' }) online!: number;
  @ApiProperty({ description: 'On shift on a trip' }) busy!: number;
  @ApiProperty({ description: 'On shift but no recent location (DISPATCH_LOCATION_STALE_SECONDS)' })
  stale!: number;
}

export class OverviewKpisResponse {
  @ApiProperty({ description: 'Bookings not yet completed, cancelled or failed' })
  activeBookings!: number;
  @ApiProperty({ description: 'Created, validated, searching or offered' })
  awaitingAssignment!: number;
  @ApiProperty({ description: 'Accepted up to at destination' }) inProgress!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Age in seconds of the oldest booking still awaiting assignment',
  })
  oldestWaitingSeconds!: number | null;
  @ApiProperty() completedLast24h!: number;
  @ApiProperty() cancelledLast24h!: number;
  @ApiProperty() failedLast24h!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Median seconds from creation to first acceptance, for bookings accepted in the last 24 hours',
  })
  medianAssignmentSecondsLast24h!: number | null;
}

export class DispatchOverviewResponse {
  @ApiProperty({ format: 'date-time' }) generatedAt!: string;
  @ApiProperty({ type: OverviewKpisResponse }) kpis!: OverviewKpisResponse;
  @ApiProperty({ type: SegmentCountsResponse }) segments!: SegmentCountsResponse;
  @ApiProperty({ type: VehicleCountsResponse }) vehicles!: VehicleCountsResponse;
  @ApiProperty({ description: 'False until scheduled bookings are built (OQ-011)' })
  scheduledBookingsSupported!: boolean;
}

// ---- Real-time events (Socket.IO namespace /realtime). Documented here so clients can generate types.

export class BookingStatusEvent {
  @ApiProperty({ format: 'uuid' }) bookingId!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: BOOKING_STATUSES }) status!: string;
  @ApiProperty({ enum: PATIENT_LABELS }) displayStatus!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class VehiclePositionEvent {
  @ApiProperty({ format: 'uuid' }) vehicleId!: string;
  @ApiProperty({ format: 'uuid' }) organizationId!: string;
  @ApiProperty() availability!: string;
  @ApiProperty() lat!: number;
  @ApiProperty() lng!: number;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class IncidentAlertEvent {
  @ApiProperty({ format: 'uuid' }) incidentId!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] }) severity!: string;
  @ApiProperty() category!: string;
  @ApiProperty() level!: number;
  @ApiProperty({ enum: ['reported', 'escalated', 'severity_raised'] }) kind!: string;
}

// ---- Dispatch console (Milestone 7c) -------------------------------------------------------------
// Nullable values are plain nullable numbers/strings (never a nullable OBJECT): OpenAPI 3.0 cannot say
// "object or null" in a way every validator agrees on.

export class CandidateResponse {
  @ApiProperty({ format: 'uuid' }) vehicleId!: string;
  @ApiProperty() registrationNumber!: string;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({ format: 'uuid' }) organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ enum: ['ONLINE', 'BUSY'] }) availability!: string;
  @ApiProperty({ type: Number, nullable: true, description: 'Last reported latitude' })
  latitude!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Last reported longitude' })
  longitude!: number | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) lastLocationAt!:
    string | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Age of the last location, seconds' })
  gpsAgeSeconds!: number | null;
  @ApiProperty({ description: 'True when the last location is older than the backend limit' })
  gpsStale!: boolean;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Ranking breakdown: straight-line distance from the pickup, metres',
  })
  distanceM!: number | null;
  @ApiProperty({ description: 'True when the backend would dispatch this ambulance' })
  eligible!: boolean;
  @ApiProperty({ type: Number, nullable: true, description: 'Position among eligible ambulances' })
  rank!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Ranking breakdown: how many eligible ambulances are ranked ahead of this one (null when not ranked)',
  })
  eligibleAhead!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Ranking breakdown: metres farther than the best-ranked ambulance (null when not ranked)',
  })
  metresBehindBest!: number | null;
  @ApiProperty({
    type: [String],
    description: 'Every reason the backend excluded this ambulance; empty when it is eligible',
  })
  exclusionReasons!: string[];
}

export class CandidateBookingResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: BOOKING_STATUSES }) status!: string;
  @ApiProperty({ enum: PATIENT_LABELS }) displayStatus!: string;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({ type: SafePlaceResponse }) pickup!: SafePlaceResponse;
}

export class CandidateReportResponse {
  @ApiProperty({ format: 'date-time', description: 'Server time of this report' })
  generatedAt!: string;
  @ApiProperty({ type: CandidateBookingResponse }) booking!: CandidateBookingResponse;
  @ApiProperty({ description: "The backend's ranking rule, in words" }) rankingRule!: string;
  @ApiProperty() searchRadiusKm!: number;
  @ApiProperty() locationStaleSeconds!: number;
  @ApiProperty({
    enum: ['OFFER', 'OVERRIDE', 'REASSIGN'],
    isArray: true,
    description:
      "Actions the booking's CURRENT state allows (permissions are checked separately by the server)",
  })
  availableActions!: string[];
  @ApiProperty({
    type: [CandidateResponse],
    description: 'Ranked first, then excluded nearest first',
  })
  candidates!: CandidateResponse[];
}

export class OfferActionResponse {
  @ApiProperty({ description: 'True when an ambulance was offered the booking' }) offered!: boolean;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) offerId!: string | null;
}

export class OverrideActionResponse {
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({ format: 'uuid' }) vehicleId!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
}

export class LiveVehicleResponse {
  @ApiProperty({ format: 'uuid' }) vehicleId!: string;
  @ApiProperty() registrationNumber!: string;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({ format: 'uuid' }) organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ enum: ['ONLINE', 'BUSY'] }) availability!: string;
  @ApiProperty({ type: Number, nullable: true }) latitude!: number | null;
  @ApiProperty({ type: Number, nullable: true }) longitude!: number | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) lastLocationAt!:
    string | null;
  @ApiProperty() stale!: boolean;
  @ApiProperty({ type: Number, nullable: true }) batteryPercent!: number | null;
  @ApiProperty({ type: String, nullable: true }) networkType!: string | null;
}
