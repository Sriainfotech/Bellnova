/**
 * Booking state machine and related rules as pure functions.
 * Decision M3-D1 (FTS §4 twelve states, DRD §3.3 patient labels).
 * See docs/milestones/MILESTONE_3_PLAN.md §2.
 */
import { randomInt } from 'node:crypto';

export const BOOKING_STATUSES = [
  'CREATED',
  'VALIDATED',
  'SEARCHING',
  'OFFERED',
  'ACCEPTED',
  'EN_ROUTE',
  'ARRIVED',
  'ON_TRIP',
  'AT_DESTINATION',
  'COMPLETED',
  'CANCELLED',
  'FAILED',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

const TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  CREATED: ['VALIDATED', 'CANCELLED', 'FAILED'],
  VALIDATED: ['SEARCHING', 'CANCELLED', 'FAILED'],
  SEARCHING: ['OFFERED', 'CANCELLED', 'FAILED'],
  // Back to SEARCHING on decline, timeout or withdrawal.
  OFFERED: ['ACCEPTED', 'SEARCHING', 'CANCELLED', 'FAILED'],
  // Back to SEARCHING on reassignment (dispatcher, with reason).
  ACCEPTED: ['EN_ROUTE', 'SEARCHING', 'CANCELLED'],
  EN_ROUTE: ['ARRIVED', 'SEARCHING', 'CANCELLED'],
  ARRIVED: ['ON_TRIP', 'SEARCHING', 'CANCELLED'],
  // Once the patient is on board the trip can only complete or fail (operational failure).
  ON_TRIP: ['AT_DESTINATION', 'FAILED'],
  AT_DESTINATION: ['COMPLETED', 'FAILED'],
  COMPLETED: [],
  CANCELLED: [],
  FAILED: [],
};

export const canTransition = (from: BookingStatus, to: BookingStatus): boolean =>
  TRANSITIONS[from].includes(to);

export const isTerminal = (status: BookingStatus): boolean => TRANSITIONS[status].length === 0;

/** Statuses a crew member moves the trip through, in order. */
export const CREW_STATUS_SEQUENCE: readonly BookingStatus[] = [
  'ACCEPTED',
  'EN_ROUTE',
  'ARRIVED',
  'ON_TRIP',
  'AT_DESTINATION',
  'COMPLETED',
];

/** The single next status the crew may set, or null. */
export function nextCrewStatus(current: BookingStatus): BookingStatus | null {
  const i = CREW_STATUS_SEQUENCE.indexOf(current);
  return i >= 0 && i < CREW_STATUS_SEQUENCE.length - 1 ? CREW_STATUS_SEQUENCE[i + 1] : null;
}

/** Requesters (patient / hospital) may cancel until the patient is on board (OQ-019 #4). */
const REQUESTER_CANCELLABLE: readonly BookingStatus[] = [
  'CREATED',
  'VALIDATED',
  'SEARCHING',
  'OFFERED',
  'ACCEPTED',
  'EN_ROUTE',
  'ARRIVED',
];
export const requesterCanCancel = (status: BookingStatus): boolean =>
  REQUESTER_CANCELLABLE.includes(status);

/** States in which a vehicle is assigned and its location is shared with the requester (DRD §13). */
const TRACKING_STATES: readonly BookingStatus[] = [
  'ACCEPTED',
  'EN_ROUTE',
  'ARRIVED',
  'ON_TRIP',
  'AT_DESTINATION',
];
export const isTrackingActive = (status: BookingStatus): boolean =>
  TRACKING_STATES.includes(status);

/** States in which a dispatcher may reassign the booking to another vehicle. */
export const REASSIGNABLE: readonly BookingStatus[] = [
  'OFFERED',
  'ACCEPTED',
  'EN_ROUTE',
  'ARRIVED',
];

export type PatientLabel =
  | 'REQUESTED'
  | 'SEARCHING'
  | 'ASSIGNED'
  | 'EN_ROUTE'
  | 'ARRIVED'
  | 'ON_TRIP'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NOT_FULFILLED';

/** DRD §3.3 patient-facing progress labels. */
export function patientLabel(status: BookingStatus): PatientLabel {
  switch (status) {
    case 'CREATED':
    case 'VALIDATED':
      return 'REQUESTED';
    case 'SEARCHING':
    case 'OFFERED':
      return 'SEARCHING';
    case 'ACCEPTED':
      return 'ASSIGNED';
    case 'EN_ROUTE':
      return 'EN_ROUTE';
    case 'ARRIVED':
      return 'ARRIVED';
    case 'ON_TRIP':
    case 'AT_DESTINATION':
      return 'ON_TRIP';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'FAILED':
      return 'NOT_FULFILLED';
  }
}

/** Crockford base32 without ambiguous characters (no I, L, O, U). */
const REFERENCE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Human-friendly booking reference, e.g. "BN7K3QX9MD". */
export function generateBookingReference(): string {
  let suffix = '';
  for (let i = 0; i < 8; i += 1)
    suffix += REFERENCE_ALPHABET[randomInt(0, REFERENCE_ALPHABET.length)];
  return `BN${suffix}`;
}
