import {
  EVENT_VARIABLES,
  formatRupees,
  render,
  SAMPLE_VARIABLES,
  validateTemplate,
} from './templates';

describe('validateTemplate', () => {
  it('accepts the variables allowed for the event', () => {
    expect(
      validateTemplate(
        'AMBULANCE_ASSIGNED',
        'SMS',
        'Ambulance {{vehicleRegistration}} for {{ reference }}',
        null,
      ),
    ).toEqual([]);
  });

  it('rejects variables the event does not provide (no accidental data exposure)', () => {
    expect(validateTemplate('AMBULANCE_ASSIGNED', 'SMS', 'Hello {{patientName}}', null)).toEqual([
      'Unknown variable {{patientName}} for AMBULANCE_ASSIGNED',
    ]);
  });

  it('rejects malformed placeholders, over-long SMS and title-less push/in-app', () => {
    expect(validateTemplate('TRIP_STARTED', 'SMS', 'Trip {{reference', null)).toContain(
      'Malformed {{placeholder}}',
    );
    expect(validateTemplate('TRIP_STARTED', 'SMS', 'x'.repeat(481), null)[0]).toMatch(/exceeds/);
    expect(validateTemplate('TRIP_STARTED', 'PUSH', 'Trip {{reference}}', null)).toEqual([
      'PUSH templates need a title',
    ]);
  });

  it('never offers personal or clinical variables for any event', () => {
    const all = Object.values(EVENT_VARIABLES).flat() as string[];
    for (const forbidden of [
      'patientName',
      'name',
      'phone',
      'contactPhone',
      'address',
      'notes',
      'mobilityNeeds',
    ]) {
      expect(all).not.toContain(forbidden);
    }
  });
});

describe('render', () => {
  it('substitutes values and collapses gaps left by missing ones', () => {
    expect(render('Booking {{reference}} {{missing}} done.', { reference: 'BN123' })).toBe(
      'Booking BN123 done.',
    );
  });
});

describe('formatRupees', () => {
  it('uses Indian grouping and two decimals', () => {
    expect(formatRupees(123456789)).toBe('₹12,34,567.89');
    expect(formatRupees(50000)).toBe('₹500.00');
  });
});

describe('SAMPLE_VARIABLES (template editor preview and test-send)', () => {
  it('has an example for every variable of every event', () => {
    for (const [event, variables] of Object.entries(EVENT_VARIABLES)) {
      for (const name of variables) {
        expect([event, name, SAMPLE_VARIABLES[name]]).toEqual([event, name, expect.any(String)]);
      }
    }
  });

  it('renders an email template with sample data and nothing left over', () => {
    expect(
      validateTemplate('DOCUMENT_EXPIRING', 'EMAIL', 'Renew {{documentType}}', 'Expiry'),
    ).toEqual([]);
    expect(render('Renew {{documentType}} by {{expiryDate}}', SAMPLE_VARIABLES)).toBe(
      'Renew Vehicle insurance by 2026-12-31',
    );
  });

  it('needs a subject (title) for an email template', () => {
    expect(validateTemplate('DOCUMENT_EXPIRING', 'EMAIL', 'Renew {{documentType}}', null)).toEqual([
      'EMAIL templates need a title',
    ]);
  });
});
