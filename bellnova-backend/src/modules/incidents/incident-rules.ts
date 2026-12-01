/**
 * Incident and complaint rules as pure functions.
 * See docs/milestones/MILESTONE_6_PLAN.md. Defaults pending OQ-022.
 */
import { randomInt } from 'node:crypto';

export const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const severityRank = (severity: Severity): number => SEVERITIES.indexOf(severity);

/** HIGH and CRITICAL incidents alert supervisors immediately. */
export const alertsSupervisors = (severity: Severity): boolean =>
  severityRank(severity) >= severityRank('HIGH');

export type IncidentStatus = 'OPEN' | 'ACKNOWLEDGED' | 'INVESTIGATING' | 'RESOLVED' | 'CLOSED';

const TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  OPEN: ['ACKNOWLEDGED'],
  ACKNOWLEDGED: ['INVESTIGATING', 'RESOLVED'],
  INVESTIGATING: ['RESOLVED'],
  // A resolved incident may be reopened for further investigation.
  RESOLVED: ['CLOSED', 'INVESTIGATING'],
  CLOSED: [],
};

export const canTransitionIncident = (from: IncidentStatus, to: IncidentStatus): boolean =>
  TRANSITIONS[from].includes(to);

export const MAX_ESCALATION_LEVEL = 3;

/** Minutes an unacknowledged incident may wait before it escalates; null = never escalates. */
export function acknowledgementDeadlineMinutes(
  severity: Severity,
  minutes: { critical: number; high: number },
): number | null {
  if (severity === 'CRITICAL') return minutes.critical;
  if (severity === 'HIGH') return minutes.high;
  return null;
}

/** Whether an OPEN incident is due for (another) escalation. */
export function isEscalationDue(
  incident: {
    severity: Severity;
    status: IncidentStatus;
    escalationLevel: number;
    createdAt: Date;
    lastEscalatedAt: Date | null;
  },
  now: Date,
  minutes: { critical: number; high: number },
): boolean {
  if (incident.status !== 'OPEN' || incident.escalationLevel >= MAX_ESCALATION_LEVEL) return false;
  const deadline = acknowledgementDeadlineMinutes(incident.severity, minutes);
  if (deadline === null) return false;
  const since = incident.lastEscalatedAt ?? incident.createdAt;
  return now.getTime() - since.getTime() >= deadline * 60_000;
}

export type ComplaintStatus = 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'CLOSED';

const COMPLAINT_TRANSITIONS: Record<ComplaintStatus, readonly ComplaintStatus[]> = {
  OPEN: ['IN_REVIEW', 'RESOLVED'],
  IN_REVIEW: ['RESOLVED'],
  RESOLVED: ['CLOSED', 'IN_REVIEW'],
  CLOSED: [],
};

export const canTransitionComplaint = (from: ComplaintStatus, to: ComplaintStatus): boolean =>
  COMPLAINT_TRANSITIONS[from].includes(to);

/** Priority on the escalation board; higher is more urgent. */
export const BOARD_PRIORITY = {
  INCIDENT_CRITICAL: 100,
  INCIDENT_HIGH: 80,
  NO_AMBULANCE: 75,
  FAILED_BOOKING: 70,
  LATE_ARRIVAL: 60,
  INCIDENT_MEDIUM: 50,
  COMPLAINT: 40,
  LOW_RATING: 30,
  INCIDENT_LOW: 20,
} as const;

export const incidentPriority = (severity: Severity): number =>
  BOARD_PRIORITY[`INCIDENT_${severity}` as const];

/** Crockford base32 without ambiguous characters (no I, L, O, U). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Human-friendly reference such as "IN7K3QX9MD" (prefix + 8 characters). */
export function generateReference(prefix: 'IN' | 'CP'): string {
  let suffix = '';
  for (let i = 0; i < 8; i += 1) suffix += ALPHABET[randomInt(0, ALPHABET.length)];
  return `${prefix}${suffix}`;
}
