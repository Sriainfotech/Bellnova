import { segmentsFor, type SegmentInput } from './queue-segments';

const NOW = new Date('2026-12-01T10:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const booking = (overrides: Partial<SegmentInput> = {}): SegmentInput => ({
  channel: 'PATIENT',
  status: 'SEARCHING',
  searchExhaustedAt: null,
  acceptedAt: null,
  ...overrides,
});

describe('segmentsFor', () => {
  it('puts a patient request in EMERGENCY and a hospital booking in HOSPITAL', () => {
    expect(segmentsFor(booking(), NOW, 30)).toEqual(['EMERGENCY']);
    expect(segmentsFor(booking({ channel: 'HOSPITAL' }), NOW, 30)).toEqual(['HOSPITAL']);
  });

  it('never reports SCHEDULED: scheduled bookings are not built', () => {
    for (const channel of ['PATIENT', 'HOSPITAL'] as const) {
      expect(segmentsFor(booking({ channel }), NOW, 30)).not.toContain('SCHEDULED');
    }
  });

  it('flags UNFULFILLED only while still searching with no eligible ambulance', () => {
    expect(segmentsFor(booking({ searchExhaustedAt: minutesAgo(2) }), NOW, 30)).toContain(
      'UNFULFILLED',
    );
    expect(
      segmentsFor(booking({ status: 'ACCEPTED', searchExhaustedAt: minutesAgo(2) }), NOW, 30),
    ).not.toContain('UNFULFILLED');
  });

  it('flags DELAYED once accepted or en route longer than the threshold', () => {
    const accepted = (status: string, mins: number) =>
      segmentsFor(booking({ status, acceptedAt: minutesAgo(mins) }), NOW, 30);
    expect(accepted('ACCEPTED', 31)).toContain('DELAYED');
    expect(accepted('EN_ROUTE', 30)).toContain('DELAYED'); // exactly at the threshold counts
    expect(accepted('ACCEPTED', 29)).not.toContain('DELAYED');
  });

  it('does not flag DELAYED after arrival or before acceptance', () => {
    expect(
      segmentsFor(booking({ status: 'ARRIVED', acceptedAt: minutesAgo(90) }), NOW, 30),
    ).not.toContain('DELAYED');
    expect(segmentsFor(booking({ status: 'OFFERED' }), NOW, 30)).not.toContain('DELAYED');
  });

  it('a booking can sit in several segments', () => {
    expect(
      segmentsFor(
        booking({ channel: 'HOSPITAL', status: 'EN_ROUTE', acceptedAt: minutesAgo(45) }),
        NOW,
        30,
      ),
    ).toEqual(['HOSPITAL', 'DELAYED']);
  });
});
