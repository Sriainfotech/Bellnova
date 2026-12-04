import type { Tone } from '@bellnova/ui';

/**
 * Plain-language wording for the codes the backend returns. Presentation only: which decisions,
 * reasons and statuses exist is decided by the backend.
 */

export const STAGE_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  CORRECTIONS: 'Corrections requested',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  SUSPENDED: 'Suspended',
  EXPIRED: 'Expired',
  PENDING: 'Waiting for review',
};

export const stageTone = (stage: string): Tone =>
  stage === 'APPROVED'
    ? 'success'
    : stage === 'REJECTED' || stage === 'SUSPENDED' || stage === 'EXPIRED'
      ? 'danger'
      : stage === 'CORRECTIONS'
        ? 'warning'
        : stage === 'SUBMITTED' || stage === 'UNDER_REVIEW' || stage === 'PENDING'
          ? 'info'
          : 'neutral';

export const ELIGIBILITY_LABEL: Record<string, string> = {
  ELIGIBLE: 'Eligible',
  PENDING_REVIEW: 'Pending review',
  INELIGIBLE: 'Ineligible',
  BLOCKED: 'Blocked',
};

export const eligibilityTone = (status: string): Tone =>
  status === 'ELIGIBLE'
    ? 'success'
    : status === 'PENDING_REVIEW'
      ? 'info'
      : status === 'BLOCKED'
        ? 'danger'
        : 'warning';

export const DECISION_LABEL: Record<string, string> = {
  APPROVE: 'Approve',
  RETURN: 'Ask for corrections',
  REJECT: 'Reject',
  SUSPEND: 'Suspend',
  REINSTATE: 'Reinstate',
};

export const SUBJECT_LABEL: Record<string, string> = {
  PARTNER: 'Partner organisation',
  VEHICLE: 'Vehicle',
  CREW: 'Crew member',
};

export const DOCUMENT_LABEL: Record<string, string> = {
  PARTNER_INCORPORATION: 'Certificate of incorporation',
  PARTNER_GST: 'GST registration',
  PARTNER_BANK_PROOF: 'Bank account proof',
  PARTNER_OWNER_ID: 'Owner ID proof',
  PARTNER_KYC: 'Partner KYC',
  OWNER_AGREEMENT: 'Owner agreement',
  VEHICLE_RC: 'Registration certificate (RC)',
  VEHICLE_INSURANCE: 'Insurance',
  VEHICLE_PERMIT: 'Permit',
  VEHICLE_FITNESS: 'Fitness certificate',
  VEHICLE_PHOTOGRAPH: 'Vehicle photographs',
  DRIVING_LICENCE: 'Driving licence',
  GOVERNMENT_ID: 'Government ID',
  POLICE_VERIFICATION: 'Police verification',
  BASIC_LIFE_SUPPORT: 'Basic life support training',
  CREW_CREDENTIAL: 'Crew credential',
};

export const documentLabel = (code: string): string =>
  DOCUMENT_LABEL[code] ??
  code
    .toLowerCase()
    .split('_')
    .map((w, i) => (i === 0 ? w[0]?.toUpperCase() + w.slice(1) : w))
    .join(' ');

export const SERVICE_CATEGORY_LABEL: Record<string, string> = {
  PATIENT_TRANSPORT: 'Patient transport',
  BLS: 'BLS',
  ALS: 'ALS',
};

export const categoryLabel = (code: string): string => SERVICE_CATEGORY_LABEL[code] ?? code;

/** Why a vehicle is not eligible, in words. Never mentions availability. */
export function reasonLabel(reason: {
  code: string;
  subject: string;
  documentTypeCode?: string;
  equipmentName?: string;
}): string {
  const doc = reason.documentTypeCode ? documentLabel(reason.documentTypeCode) : 'Document';
  switch (reason.code) {
    case 'PARTNER_PROFILE_MISSING':
      return 'The partner has not created its profile yet';
    case 'PARTNER_ORGANISATION_SUSPENDED':
      return 'The partner organisation is suspended';
    case 'PARTNER_NOT_APPROVED':
      return 'The partner organisation is not approved';
    case 'VEHICLE_NOT_APPROVED':
      return 'The vehicle is not approved yet';
    case 'VEHICLE_BLOCKED':
      return 'The vehicle is blocked (suspended)';
    case 'CREW_NOT_APPROVED':
      return 'The crew member is not approved';
    case 'DOCUMENT_MISSING':
      return `${doc}: not uploaded`;
    case 'DOCUMENT_PENDING_REVIEW':
      return `${doc}: waiting for review`;
    case 'DOCUMENT_REJECTED':
      return `${doc}: rejected, a new one is needed`;
    case 'DOCUMENT_EXPIRED':
      return `${doc}: expired, a renewal is needed`;
    case 'EQUIPMENT_MISSING':
      return reason.equipmentName
        ? `Required equipment is not recorded as present: ${reason.equipmentName}`
        : 'Required equipment is not recorded as present';
    default:
      return reason.code;
  }
}

export const formatDate = (value: string | null | undefined): string =>
  value ? new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—';

export const formatDateTime = (value: string | null | undefined): string =>
  value
    ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : '—';

export const HISTORY_LABEL: Record<string, string> = {
  'compliance.submitted': 'Submitted for review',
  'compliance.review_started': 'Review started',
  'compliance.approve': 'Approved',
  'compliance.return': 'Corrections requested',
  'compliance.reject': 'Rejected',
  'compliance.suspend': 'Suspended',
  'compliance.reinstate': 'Reinstated',
  'compliance.eligibility_changed': 'Eligibility changed',
  'compliance.demo_reset': 'Demo data reset',
};

/** "PARTNER_GST: submitted document is not verified" becomes "GST registration: submitted document is not verified". */
export function blockerLabel(text: string): string {
  const match = /^([A-Z][A-Z_]+): (.*)$/.exec(text);
  return match ? `${documentLabel(match[1] as string)}: ${match[2]}` : text;
}
