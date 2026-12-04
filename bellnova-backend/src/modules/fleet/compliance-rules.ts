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

export type ReviewDecision = 'APPROVE' | 'RETURN' | 'REJECT' | 'SUSPEND' | 'REINSTATE';
export type WorkflowAction = 'SUBMIT' | ReviewDecision | 'EXPIRE';

/** Allowed state transitions (DRD §4.1 states; transition rules OQ-018). */
const TRANSITIONS: Record<WorkflowAction, { from: ComplianceStatus[]; to: ComplianceStatus }> = {
  SUBMIT: { from: ['DRAFT', 'EXPIRED'], to: 'PENDING' },
  APPROVE: { from: ['PENDING'], to: 'APPROVED' },
  RETURN: { from: ['PENDING'], to: 'DRAFT' },
  /** Terminal (D-08): a rejected organisation, vehicle or crew member is not reviewed again. */
  REJECT: { from: ['PENDING'], to: 'REJECTED' },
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
  'REJECT',
  'SUSPEND',
  'REINSTATE',
]);

/** Normalises an Indian-style registration number: upper case, letters and digits only. */
export function normaliseRegistration(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// -----------------------------------------------------------------------------------------------
// Eligibility (C-1). One rule set for dispatch (text reasons) and the console API (codes).
// Eligibility answers "may this vehicle ever be offered a booking?". It never says anything about
// availability (online status, assignment): that belongs to dispatch.
// -----------------------------------------------------------------------------------------------

export const ELIGIBILITY_STATUSES = [
  'ELIGIBLE',
  'PENDING_REVIEW',
  'INELIGIBLE',
  'BLOCKED',
] as const;
export type EligibilityStatus = (typeof ELIGIBILITY_STATUSES)[number];

export const REASON_CODES = [
  'PARTNER_PROFILE_MISSING',
  'PARTNER_ORGANISATION_SUSPENDED',
  'PARTNER_NOT_APPROVED',
  'VEHICLE_NOT_APPROVED',
  'VEHICLE_BLOCKED',
  'CREW_NOT_APPROVED',
  'DOCUMENT_MISSING',
  'DOCUMENT_PENDING_REVIEW',
  'DOCUMENT_REJECTED',
  'DOCUMENT_EXPIRED',
  'EQUIPMENT_MISSING',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];
export type SubjectKind = 'PARTNER' | 'VEHICLE' | 'CREW';

/** One reason a subject is not eligible. `status` and `equipmentName` only feed the readable text. */
export interface EligibilityFact {
  code: ReasonCode;
  subject: SubjectKind;
  documentTypeCode?: string;
  equipmentItemId?: string;
  equipmentName?: string;
  status?: ComplianceStatus;
}

/** Why a required document type is not covered, most informative first. */
export function documentProblem(
  type: string,
  documents: readonly DocumentFacts[],
  today: string,
): ReasonCode | null {
  const own = documents.filter((d) => d.documentTypeCode === type);
  if (own.some((d) => isValidForApproval(d, today))) return null;
  if (own.some((d) => d.verificationStatus === 'PENDING' && isUnexpired(d, today))) {
    return 'DOCUMENT_PENDING_REVIEW';
  }
  if (own.some((d) => d.verificationStatus !== 'REJECTED' && !isUnexpired(d, today))) {
    return 'DOCUMENT_EXPIRED';
  }
  if (own.some((d) => d.verificationStatus === 'REJECTED')) return 'DOCUMENT_REJECTED';
  return 'DOCUMENT_MISSING';
}

export function documentFacts(
  subject: SubjectKind,
  requiredTypes: readonly string[],
  documents: readonly DocumentFacts[],
  today: string,
): EligibilityFact[] {
  const facts: EligibilityFact[] = [];
  for (const type of requiredTypes) {
    const code = documentProblem(type, documents, today);
    if (code) facts.push({ code, subject, documentTypeCode: type });
  }
  return facts;
}

/** The sentence dispatch and the legacy `blockingReasons` field have always carried. */
export function reasonText(fact: EligibilityFact): string {
  switch (fact.code) {
    case 'PARTNER_PROFILE_MISSING':
      return 'Partner profile has not been created';
    case 'PARTNER_ORGANISATION_SUSPENDED':
      return 'Fleet partner organisation is suspended';
    case 'PARTNER_NOT_APPROVED':
      return `Partner status is ${fact.status}`;
    case 'VEHICLE_NOT_APPROVED':
    case 'VEHICLE_BLOCKED':
      return `Vehicle status is ${fact.status}`;
    case 'CREW_NOT_APPROVED':
      return `Crew status is ${fact.status}`;
    case 'EQUIPMENT_MISSING':
      return `Required equipment not recorded as present: ${fact.equipmentName}`;
    default:
      return `${fact.subject === 'PARTNER' ? 'Partner ' : ''}${fact.documentTypeCode}: no verified, unexpired document`;
  }
}

/**
 * BLOCKED: the vehicle itself is suspended. INELIGIBLE: something the partner has to fix (rejected or
 * expired document, partner suspended or rejected). PENDING_REVIEW: waiting on a reviewer or on first-time
 * setup. Otherwise ELIGIBLE.
 */
export function eligibilityStatusOf(
  vehicleStatus: ComplianceStatus,
  facts: readonly EligibilityFact[],
): EligibilityStatus {
  if (vehicleStatus === 'SUSPENDED') return 'BLOCKED';
  if (facts.length === 0) return 'ELIGIBLE';
  const needsPartnerAction = facts.some(
    (f) =>
      f.code === 'DOCUMENT_REJECTED' ||
      f.code === 'DOCUMENT_EXPIRED' ||
      f.code === 'PARTNER_ORGANISATION_SUSPENDED' ||
      (f.code === 'PARTNER_NOT_APPROVED' &&
        (f.status === 'SUSPENDED' || f.status === 'REJECTED' || f.status === 'EXPIRED')) ||
      (f.code === 'VEHICLE_NOT_APPROVED' && (f.status === 'REJECTED' || f.status === 'EXPIRED')),
  );
  return needsPartnerAction ? 'INELIGIBLE' : 'PENDING_REVIEW';
}

/**
 * Document types a partner or crew member has submitted that are not yet covered by a verified,
 * unexpired document. Approval waits until this list is empty ("every document verified", D-08).
 */
export function unresolvedSubmittedDocuments(
  documents: readonly DocumentFacts[],
  today: string,
): string[] {
  const types = new Set(documents.map((d) => d.documentTypeCode));
  const problems: string[] = [];
  for (const type of types) {
    if (documentProblem(type, documents, today)) problems.push(type);
  }
  return problems.sort();
}

export type ReviewStage = ComplianceStatus | 'CORRECTIONS' | 'SUBMITTED' | 'UNDER_REVIEW';

/**
 * The label a reviewer thinks in. SUBMITTED and UNDER_REVIEW are both PENDING (the second once a reviewer
 * has marked "review started", D-08); CORRECTIONS is a DRAFT that was returned with a reason.
 */
export function stageOf(
  status: ComplianceStatus,
  reviewStartedAt: Date | string | null,
  statusReason: string | null,
): ReviewStage {
  if (status === 'PENDING') return reviewStartedAt ? 'UNDER_REVIEW' : 'SUBMITTED';
  if (status === 'DRAFT' && statusReason) return 'CORRECTIONS';
  return status;
}
