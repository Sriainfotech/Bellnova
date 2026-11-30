import {
  BOOKING_STATUSES,
  canTransition,
  generateBookingReference,
  isTerminal,
  isTrackingActive,
  nextCrewStatus,
  patientLabel,
  requesterCanCancel,
} from './booking-rules';

describe('booking state machine (M3-D1)', () => {
  it('follows the FTS happy path end to end', () => {
    const path = [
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
    ] as const;
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(canTransition(path[i], path[i + 1])).toBe(true);
    }
  });

  it.each([
    ['OFFERED', 'SEARCHING'], // decline / timeout
    ['EN_ROUTE', 'SEARCHING'], // reassignment
    ['SEARCHING', 'FAILED'], // no suitable vehicle
    ['ON_TRIP', 'FAILED'], // operational failure
    ['ARRIVED', 'CANCELLED'],
  ] as const)('allows %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  it.each([
    ['CREATED', 'ACCEPTED'], // no skipping dispatch
    ['SEARCHING', 'ACCEPTED'], // acceptance requires an offer
    ['ON_TRIP', 'CANCELLED'], // patient on board
    ['ON_TRIP', 'SEARCHING'], // no reassignment mid-trip
    ['ARRIVED', 'COMPLETED'],
    ['COMPLETED', 'CANCELLED'],
    ['CANCELLED', 'SEARCHING'],
    ['FAILED', 'SEARCHING'],
  ] as const)('refuses %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });

  it('treats COMPLETED, CANCELLED and FAILED (and only those) as terminal', () => {
    expect(BOOKING_STATUSES.filter(isTerminal)).toEqual(['COMPLETED', 'CANCELLED', 'FAILED']);
  });
});

describe('nextCrewStatus', () => {
  it('moves one step at a time', () => {
    expect(nextCrewStatus('ACCEPTED')).toBe('EN_ROUTE');
    expect(nextCrewStatus('ON_TRIP')).toBe('AT_DESTINATION');
    expect(nextCrewStatus('AT_DESTINATION')).toBe('COMPLETED');
  });

  it('gives crews nothing to do outside an active trip', () => {
    expect(nextCrewStatus('SEARCHING')).toBeNull();
    expect(nextCrewStatus('COMPLETED')).toBeNull();
    expect(nextCrewStatus('CANCELLED')).toBeNull();
  });
});

describe('requester cancellation and tracking (OQ-019 defaults)', () => {
  it('allows cancellation until arrival, not once the patient is on board', () => {
    expect(requesterCanCancel('ARRIVED')).toBe(true);
    expect(requesterCanCancel('ON_TRIP')).toBe(false);
    expect(requesterCanCancel('COMPLETED')).toBe(false);
  });

  it('shares location only while a vehicle is assigned and the trip is active', () => {
    expect(isTrackingActive('SEARCHING')).toBe(false);
    expect(isTrackingActive('ACCEPTED')).toBe(true);
    expect(isTrackingActive('AT_DESTINATION')).toBe(true);
    expect(isTrackingActive('COMPLETED')).toBe(false);
  });
});

describe('patientLabel (DRD §3.3)', () => {
  it.each([
    ['CREATED', 'REQUESTED'],
    ['OFFERED', 'SEARCHING'],
    ['ACCEPTED', 'ASSIGNED'],
    ['AT_DESTINATION', 'ON_TRIP'],
    ['FAILED', 'NOT_FULFILLED'],
  ] as const)('%s is shown as %s', (status, label) => {
    expect(patientLabel(status)).toBe(label);
  });
});

describe('generateBookingReference', () => {
  it('produces BN + 8 unambiguous characters', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateBookingReference()).toMatch(/^BN[0-9A-HJKMNP-TV-Z]{8}$/);
    }
  });
});
