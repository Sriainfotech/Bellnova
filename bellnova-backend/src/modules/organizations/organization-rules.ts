/**
 * The one place that decides how an organisation's status may change (Phase 3, D-12).
 *
 *   SETUP_PENDING --activate--> ACTIVE      (a hospital needs at least one active portal admin)
 *   ACTIVE        --suspend---> SUSPENDED   (reason required)
 *   SUSPENDED     --activate--> ACTIVE      (reason required; hospital needs an active portal admin)
 *   SETUP_PENDING --suspend---> SUSPENDED
 *
 * Nobody moves back to SETUP_PENDING: it is only the state a console-created hospital starts in.
 * The platform organisation itself can never be suspended.
 */
export type OrganizationStatusValue = 'ACTIVE' | 'SUSPENDED' | 'SETUP_PENDING';
export type OrganizationTypeValue = 'PLATFORM' | 'HOSPITAL' | 'FLEET_PARTNER';
export type RequestedStatus = 'ACTIVE' | 'SUSPENDED';

export type StatusChangeProblem = 'PLATFORM_ORGANIZATION' | 'NO_CHANGE' | 'ACTIVE_ADMIN_REQUIRED';

export interface StatusChangeFacts {
  type: OrganizationTypeValue;
  current: OrganizationStatusValue;
  requested: RequestedStatus;
  activeHospitalAdmins: number;
}

export const STATUS_CHANGE_MESSAGES: Record<StatusChangeProblem, string> = {
  PLATFORM_ORGANIZATION: 'The Bellnova platform organisation cannot be activated or suspended',
  NO_CHANGE: 'The organisation already has this status',
  ACTIVE_ADMIN_REQUIRED: 'Add at least one active hospital admin before activating this hospital',
};

/** Returns why the change is refused, or null when it is allowed. */
export function checkStatusChange(facts: StatusChangeFacts): StatusChangeProblem | null {
  if (facts.type === 'PLATFORM') return 'PLATFORM_ORGANIZATION';
  if (facts.current === facts.requested) return 'NO_CHANGE';
  if (facts.requested === 'ACTIVE' && facts.type === 'HOSPITAL' && facts.activeHospitalAdmins < 1) {
    return 'ACTIVE_ADMIN_REQUIRED';
  }
  return null;
}

/** A department name as stored and compared: trimmed, inner whitespace collapsed. */
export function normaliseDepartmentName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}
