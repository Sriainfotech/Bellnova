import {
  acknowledgementDeadlineMinutes,
  alertsSupervisors,
  canTransitionComplaint,
  canTransitionIncident,
  generateReference,
  incidentPriority,
  isEscalationDue,
  SEVERITIES,
  severityRank,
} from './incident-rules';

const MINUTES = { critical: 5, high: 15 };
const T0 = new Date('2026-12-01T10:00:00Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

describe('severity', () => {
  it('orders LOW < MEDIUM < HIGH < CRITICAL', () => {
    expect([...SEVERITIES].sort((a, b) => severityRank(a) - severityRank(b))).toEqual([
      'LOW',
      'MEDIUM',
      'HIGH',
      'CRITICAL',
    ]);
  });

  it('alerts supervisors only for HIGH and CRITICAL', () => {
    expect(SEVERITIES.filter(alertsSupervisors)).toEqual(['HIGH', 'CRITICAL']);
  });

  it('prioritises critical incidents above everything else on the board', () => {
    expect(incidentPriority('CRITICAL')).toBeGreaterThan(incidentPriority('HIGH'));
    expect(incidentPriority('HIGH')).toBeGreaterThan(incidentPriority('MEDIUM'));
  });
});

describe('incident lifecycle', () => {
  it.each([
    ['OPEN', 'ACKNOWLEDGED'],
    ['ACKNOWLEDGED', 'INVESTIGATING'],
    ['ACKNOWLEDGED', 'RESOLVED'],
    ['INVESTIGATING', 'RESOLVED'],
    ['RESOLVED', 'CLOSED'],
    ['RESOLVED', 'INVESTIGATING'],
  ] as const)('allows %s -> %s', (from, to) => {
    expect(canTransitionIncident(from, to)).toBe(true);
  });

  it.each([
    ['OPEN', 'RESOLVED'], // must be acknowledged first
    ['OPEN', 'CLOSED'],
    ['INVESTIGATING', 'CLOSED'],
    ['CLOSED', 'OPEN'],
    ['CLOSED', 'INVESTIGATING'],
  ] as const)('refuses %s -> %s', (from, to) => {
    expect(canTransitionIncident(from, to)).toBe(false);
  });
});

describe('automatic escalation', () => {
  const incident = (overrides: Partial<Parameters<typeof isEscalationDue>[0]> = {}) => ({
    severity: 'CRITICAL' as const,
    status: 'OPEN' as const,
    escalationLevel: 1,
    createdAt: T0,
    lastEscalatedAt: null,
    ...overrides,
  });

  it('uses the configured deadline per severity and never escalates LOW or MEDIUM', () => {
    expect(acknowledgementDeadlineMinutes('CRITICAL', MINUTES)).toBe(5);
    expect(acknowledgementDeadlineMinutes('HIGH', MINUTES)).toBe(15);
    expect(acknowledgementDeadlineMinutes('MEDIUM', MINUTES)).toBeNull();
    expect(isEscalationDue(incident({ severity: 'MEDIUM' }), at(600), MINUTES)).toBe(false);
  });

  it('is due exactly when the deadline has passed', () => {
    expect(isEscalationDue(incident(), at(4), MINUTES)).toBe(false);
    expect(isEscalationDue(incident(), at(5), MINUTES)).toBe(true);
    expect(isEscalationDue(incident({ severity: 'HIGH' }), at(14), MINUTES)).toBe(false);
    expect(isEscalationDue(incident({ severity: 'HIGH' }), at(15), MINUTES)).toBe(true);
  });

  it('waits a full deadline again after each escalation, up to level 3', () => {
    expect(
      isEscalationDue(incident({ escalationLevel: 2, lastEscalatedAt: at(5) }), at(9), MINUTES),
    ).toBe(false);
    expect(
      isEscalationDue(incident({ escalationLevel: 2, lastEscalatedAt: at(5) }), at(10), MINUTES),
    ).toBe(true);
    expect(
      isEscalationDue(incident({ escalationLevel: 3, lastEscalatedAt: at(10) }), at(600), MINUTES),
    ).toBe(false);
  });

  it('stops once the incident is acknowledged', () => {
    expect(isEscalationDue(incident({ status: 'ACKNOWLEDGED' }), at(600), MINUTES)).toBe(false);
  });
});

describe('complaint lifecycle', () => {
  it('moves OPEN -> IN_REVIEW -> RESOLVED -> CLOSED and allows reopening', () => {
    expect(canTransitionComplaint('OPEN', 'IN_REVIEW')).toBe(true);
    expect(canTransitionComplaint('IN_REVIEW', 'RESOLVED')).toBe(true);
    expect(canTransitionComplaint('RESOLVED', 'CLOSED')).toBe(true);
    expect(canTransitionComplaint('RESOLVED', 'IN_REVIEW')).toBe(true);
    expect(canTransitionComplaint('CLOSED', 'OPEN')).toBe(false);
    expect(canTransitionComplaint('OPEN', 'CLOSED')).toBe(false);
  });
});

describe('generateReference', () => {
  it('produces a prefix plus 8 unambiguous characters', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateReference('IN')).toMatch(/^IN[0-9A-HJKMNP-TV-Z]{8}$/);
      expect(generateReference('CP')).toMatch(/^CP[0-9A-HJKMNP-TV-Z]{8}$/);
    }
  });
});
