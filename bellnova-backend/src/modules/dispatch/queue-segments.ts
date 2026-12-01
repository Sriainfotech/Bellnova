/**
 * Command Centre queue segments (Milestone 7b), as a pure function so the web app never has to decide
 * which bookings belong where. The definitions are ENGINEERING DEFAULTS pending the client (OQ-024):
 *
 * - HOSPITAL    booked by a hospital desk (channel HOSPITAL).
 * - EMERGENCY   requested directly by a patient or family (channel PATIENT), i.e. an immediate request.
 *               The platform has no separate emergency classification yet (OQ-015).
 * - SCHEDULED   always empty: scheduled bookings are not built (Phase 2, OQ-011).
 * - UNFULFILLED still searching and no eligible ambulance was found (same rule as the escalation board).
 * - DELAYED     accepted or en route for longer than ESCALATION_LATE_ARRIVAL_MINUTES since acceptance
 *               (same rule as the escalation board).
 *
 * A booking can be in several segments (for example HOSPITAL and DELAYED).
 */
export const QUEUE_SEGMENTS = [
  'EMERGENCY',
  'SCHEDULED',
  'HOSPITAL',
  'UNFULFILLED',
  'DELAYED',
] as const;
export type QueueSegment = (typeof QUEUE_SEGMENTS)[number];

export interface SegmentInput {
  channel: 'PATIENT' | 'HOSPITAL';
  status: string;
  searchExhaustedAt: Date | null;
  /** When the booking was last accepted by an ambulance partner, if ever. */
  acceptedAt: Date | null;
}

export function segmentsFor(booking: SegmentInput, now: Date, lateMinutes: number): QueueSegment[] {
  const segments: QueueSegment[] = [];
  segments.push(booking.channel === 'HOSPITAL' ? 'HOSPITAL' : 'EMERGENCY');
  if (booking.status === 'SEARCHING' && booking.searchExhaustedAt !== null) {
    segments.push('UNFULFILLED');
  }
  if (
    (booking.status === 'ACCEPTED' || booking.status === 'EN_ROUTE') &&
    booking.acceptedAt !== null &&
    booking.acceptedAt.getTime() <= now.getTime() - lateMinutes * 60_000
  ) {
    segments.push('DELAYED');
  }
  return segments;
}
