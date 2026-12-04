/**
 * Tariff lifecycle as pure functions (no I/O), so the rules can be read and
 * unit-tested on their own. Phase 4, decisions P4-D1 to P4-D3.
 *
 *   DRAFT -> PENDING_SIGNOFF -> APPROVED -> ACTIVE -> RETIRED
 *
 * A plan can be retired from any state but RETIRED. No rule here knows a rate, a tax or a fee.
 */
import type { TariffStatus } from './billing.entities';

export const TARIFF_STATUSES: readonly TariffStatus[] = [
  'DRAFT',
  'PENDING_SIGNOFF',
  'APPROVED',
  'ACTIVE',
  'RETIRED',
];

export type TariffAction = 'EDIT' | 'SUBMIT' | 'SIGN_OFF' | 'PUBLISH' | 'RETIRE';

const ALLOWED: Record<TariffAction, readonly TariffStatus[]> = {
  EDIT: ['DRAFT'],
  SUBMIT: ['DRAFT'],
  SIGN_OFF: ['PENDING_SIGNOFF'],
  PUBLISH: ['APPROVED'],
  RETIRE: ['DRAFT', 'PENDING_SIGNOFF', 'APPROVED', 'ACTIVE'],
};

export const NEXT_STATUS: Record<Exclude<TariffAction, 'EDIT'>, TariffStatus> = {
  SUBMIT: 'PENDING_SIGNOFF',
  SIGN_OFF: 'APPROVED',
  PUBLISH: 'ACTIVE',
  RETIRE: 'RETIRED',
};

export const canApply = (action: TariffAction, status: TariffStatus): boolean =>
  ALLOWED[action].includes(status);

const SENTENCES: Record<TariffAction, string> = {
  EDIT: 'Only a draft can be edited; change an approved or published plan by making a new version',
  SUBMIT: 'Only a draft can be sent for sign-off',
  SIGN_OFF: 'Only a plan waiting for sign-off can be signed off',
  PUBLISH: 'Only an approved plan can be published',
  RETIRE: 'This plan is already retired',
};

/** The sentence the API gives when a step is not allowed from the current state (409). */
export const refusal = (action: TariffAction, status: TariffStatus): string | null =>
  canApply(action, status) ? null : `${SENTENCES[action]} (this plan is ${status}).`;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const isIsoDate = (value: string): boolean =>
  ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

export interface SignOffInput {
  reference: string;
  effectiveFrom: string;
}

/** Returns the problem with a sign-off, or null. A sign-off names who agreed and from when. */
export function signOffProblem(input: SignOffInput): string | null {
  if (!input.reference.trim())
    return 'A sign-off reference is required (who approved this, and where).';
  if (input.reference.trim().length > 200)
    return 'The sign-off reference is too long (200 characters at most).';
  if (!isIsoDate(input.effectiveFrom)) return 'The effective date must be a date like 2027-04-01.';
  return null;
}

export interface PublishFacts {
  status: TariffStatus;
  effectiveFrom: string | null;
  signoffReference: string | null;
  createdByUserId: string | null;
  publisherUserId: string;
  /** Calendar date today in the business time zone. */
  today: string;
  makerCheckerEnabled: boolean;
}

export interface PublishVerdict {
  /** 409 = the plan is not ready, 403 = the person may not publish it. */
  problem: { status: 403 | 409; message: string } | null;
  /** True when the same person made and published the plan and the rule is off. */
  selfDecided: boolean;
}

/**
 * Publishing needs an APPROVED plan whose effective date has come (P4-D2) and,
 * when maker-checker is on, a publisher who is not the person who made the plan (P4-D3).
 */
export function publishVerdict(f: PublishFacts): PublishVerdict {
  const refused = refusal('PUBLISH', f.status);
  if (refused) return { problem: { status: 409, message: refused }, selfDecided: false };
  if (!f.signoffReference || !f.effectiveFrom) {
    return {
      problem: { status: 409, message: 'This plan has no sign-off reference or effective date.' },
      selfDecided: false,
    };
  }
  if (f.effectiveFrom > f.today) {
    return {
      problem: {
        status: 409,
        message: `This plan takes effect on ${f.effectiveFrom}; it can be published on or after that date.`,
      },
      selfDecided: false,
    };
  }
  const sameAsMaker = f.createdByUserId !== null && f.createdByUserId === f.publisherUserId;
  if (sameAsMaker && f.makerCheckerEnabled) {
    return {
      problem: {
        status: 403,
        message: 'A second finance user must publish this plan; the person who made it cannot.',
      },
      selfDecided: false,
    };
  }
  return { problem: null, selfDecided: sameAsMaker };
}

/** Plans of one version share a label (P4-D1). Returns the version a plan belongs to. */
export const versionOf = (plan: { versionLabel: string | null; id: string }): string =>
  plan.versionLabel ?? `plan:${plan.id}`;

/**
 * The overall state of a version, from its plans. A version is "mixed" while
 * the screen is still applying a step plan by plan.
 */
export function versionStatus(statuses: readonly TariffStatus[]): TariffStatus | 'MIXED' {
  const distinct = [...new Set(statuses)];
  if (distinct.length === 1) return distinct[0];
  return 'MIXED';
}
