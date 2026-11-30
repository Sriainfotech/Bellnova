/**
 * Compliance rules as pure functions (no I/O), so they can be reviewed and
 * unit-tested in isolation. See docs/milestones/MILESTONE_2_PLAN.md §3.
 * Rules marked (OQ-018) are engineering defaults pending client confirmation.
 */
import type { ComplianceStatus, VerificationStatus } from './fleet.entities';

/** Calendar date (YYYY-MM-DD) of `now` in the given IANA time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Adds whole days to an ISO date (YYYY-MM-DD). */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export interface DocumentFacts {
  documentTypeCode: string;
  verificationStatus: VerificationStatus;
  /** YYYY-MM-DD or null when the document does not expire. */
  expiryDate: string | null;
}

/** A document is unexpired through the end of its expiry date. */
export const isUnexpired = (doc: DocumentFacts, today: string): boolean =>
  doc.expiryDate === null || doc.expiryDate >= today;

/** Counts towards approval / dispatch eligibility. */
export const isValidForApproval = (doc: DocumentFacts, today: string): boolean =>
  doc.verificationStatus === 'VERIFIED' && isUnexpired(doc, today);

/** Counts towards submission (verified or still awaiting review). */
export const isValidForSubmission = (doc: DocumentFacts, today: string): boolean =>
  doc.verificationStatus !== 'REJECTED' && isUnexpired(doc, today);

/**
 * Returns the required document types that are NOT covered.
 * Any one qualifying document per type is enough, so renewing a document early
 * (a new pending document next to a still-valid verified one) never breaks
 * coverage.
 */
export function missingDocumentTypes(
  requiredTypes: readonly string[],
  documents: readonly DocumentFacts[],
  today: string,
  stage: 'submission' | 'approval',
): string[] {
  const qualifies = stage === 'approval' ? isValidForApproval : isValidForSubmission;
  return requiredTypes.filter(
    (type) => !documents.some((d) => d.documentTypeCode === type && qualifies(d, today)),
  );
}

/** Required equipment items not recorded as present. */
export function missingEquipment(
  requiredItemIds: readonly string[],
  recorded: readonly { equipmentItemId: string; isPresent: boolean }[],
): string[] {
  const present = new Set(recorded.filter((r) => r.isPresent).map((r) => r.equipmentItemId));
  return requiredItemIds.filter((id) => !present.has(id));
}

export type ReviewDecision = 'APPROVE' | 'RETURN' | 'SUSPEND' | 'REINSTATE';
export type WorkflowAction = 'SUBMIT' | ReviewDecision | 'EXPIRE';

/** Allowed state transitions (DRD §4.1 states; transition rules OQ-018). */
const TRANSITIONS: Record<WorkflowAction, { from: ComplianceStatus[]; to: ComplianceStatus }> = {
  SUBMIT: { from: ['DRAFT', 'EXPIRED'], to: 'PENDING' },
  APPROVE: { from: ['PENDING'], to: 'APPROVED' },
  RETURN: { from: ['PENDING'], to: 'DRAFT' },
  SUSPEND: { from: ['PENDING', 'APPROVED', 'EXPIRED'], to: 'SUSPENDED' },
  REINSTATE: { from: ['SUSPENDED'], to: 'PENDING' },
  EXPIRE: { from: ['APPROVED'], to: 'EXPIRED' },
};

/** Returns the target status, or null when the action is not allowed from `current`. */
export function nextStatus(
  current: ComplianceStatus,
  action: WorkflowAction,
): ComplianceStatus | null {
  const rule = TRANSITIONS[action];
  return rule.from.includes(current) ? rule.to : null;
}

export const REASON_REQUIRED: ReadonlySet<WorkflowAction> = new Set([
  'RETURN',
  'SUSPEND',
  'REINSTATE',
]);

/** Normalises an Indian-style registration number: upper case, letters and digits only. */
export function normaliseRegistration(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
