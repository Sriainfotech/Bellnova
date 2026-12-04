import { parseCancellationRule } from '../billing/finance-rules';

/**
 * Rules for platform configuration change requests (Phase 3, D-13, D-14). Pure functions: no database here.
 *
 * Zones, service categories and platform settings change only through a change request: someone proposes it with a
 * reason and a sign-off reference, someone approves or rejects it with a reason, and approval applies it.
 * With MAKER_CHECKER_ENABLED the approver must be a different person from the proposer.
 *
 * Settings are a fixed list of known keys. Their values are business decisions nobody has signed off yet
 * (OQ-020), so they start empty and flagged PLACEHOLDER; the bounds below only stop obvious typing mistakes and are
 * not business values.
 */
export const CONFIG_TARGETS = ['ZONE', 'CATEGORY', 'SETTING'] as const;
export const CONFIG_ACTIONS = ['CREATE', 'UPDATE'] as const;
export const ZONE_STATUSES = ['PUBLISHED', 'RETIRED'] as const;

export type ConfigTarget = (typeof CONFIG_TARGETS)[number];
export type ConfigAction = (typeof CONFIG_ACTIONS)[number];
export type ZoneStatus = (typeof ZONE_STATUSES)[number];

export const KNOWN_SETTINGS = [
  'OFFER_RESPONSE_TIMEOUT_SECONDS',
  'DISPATCH_RANKING_WEIGHTS',
  'CANCELLATION_FEE_RULE',
] as const;
export type SettingKey = (typeof KNOWN_SETTINGS)[number];

/**
 * Settings Finance owns (Phase 4, P4-D4): proposing one needs platform.finance.manage and deciding it
 * platform.finance.approve, instead of the platform.config permissions that cover everything else.
 */
export const FINANCE_SETTINGS: readonly SettingKey[] = ['CANCELLATION_FEE_RULE'];

export const isFinanceSetting = (key: unknown): boolean =>
  typeof key === 'string' && (FINANCE_SETTINGS as readonly string[]).includes(key);

export type SettingValue = number | Record<string, number>;

export type Proposal =
  | { target: 'ZONE'; action: 'CREATE'; payload: { name: string } }
  | {
      target: 'ZONE';
      action: 'UPDATE';
      payload: { id: string; name?: string; status?: ZoneStatus };
    }
  | {
      target: 'CATEGORY';
      action: 'CREATE';
      payload: { key: string; name: string; description: string; sortOrder: number };
    }
  | {
      target: 'CATEGORY';
      action: 'UPDATE';
      payload: {
        key: string;
        name?: string;
        description?: string;
        isActive?: boolean;
        sortOrder?: number;
      };
    }
  | { target: 'SETTING'; action: 'UPDATE'; payload: { key: SettingKey; value: SettingValue } };

export type ProposalCheck = { ok: true; proposal: Proposal } | { ok: false; problems: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORY_KEY = /^[A-Z][A-Z0-9_]{1,39}$/;
const WEIGHT_NAME = /^[a-z][A-Za-z0-9_]{0,39}$/;

/** Sanity bounds only (not business values). */
export const SETTING_LIMITS = {
  timeoutSeconds: { min: 1, max: 3600 },
  weights: { max: 20 },
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const tidy = (value: string): string => value.trim().replace(/\s+/g, ' ');

function text(
  payload: Record<string, unknown>,
  field: string,
  limits: { min: number; max: number },
  problems: string[],
): string | undefined {
  const value = payload[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    problems.push(`${field} must be text`);
    return undefined;
  }
  const cleaned = tidy(value);
  if (cleaned.length < limits.min || cleaned.length > limits.max) {
    problems.push(`${field} must be ${limits.min} to ${limits.max} characters`);
    return undefined;
  }
  return cleaned;
}

function unknownFields(
  payload: Record<string, unknown>,
  allowed: string[],
  problems: string[],
): void {
  for (const field of Object.keys(payload)) {
    if (!allowed.includes(field)) problems.push(`${field} is not a field of this change`);
  }
}

function settingValue(
  key: SettingKey,
  value: unknown,
  problems: string[],
): SettingValue | undefined {
  if (key === 'OFFER_RESPONSE_TIMEOUT_SECONDS') {
    const { min, max } = SETTING_LIMITS.timeoutSeconds;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      problems.push(`value must be a whole number of seconds from ${min} to ${max}`);
      return undefined;
    }
    return value;
  }
  if (key === 'CANCELLATION_FEE_RULE') {
    // The rule's own checker says what is wrong, in words (percentOfEstimateBp, fixedPaise, taxPercent).
    const allowed = ['percentOfEstimateBp', 'fixedPaise', 'taxPercent'];
    if (isRecord(value)) {
      const extra = Object.keys(value).filter((name) => !allowed.includes(name));
      if (extra.length > 0) {
        problems.push(
          `${extra[0].slice(0, 40)} is not part of the cancellation rule (${allowed.join(', ')})`,
        );
        return undefined;
      }
    }
    const rule = parseCancellationRule(value);
    if ('error' in rule) {
      problems.push(rule.error);
      return undefined;
    }
    return rule as unknown as Record<string, number>;
  }
  if (!isRecord(value) || Object.keys(value).length === 0) {
    problems.push('value must be a set of named weights, for example {"proximity": 1}');
    return undefined;
  }
  const entries = Object.entries(value);
  if (entries.length > SETTING_LIMITS.weights.max) {
    problems.push(`at most ${SETTING_LIMITS.weights.max} weights`);
    return undefined;
  }
  const weights: Record<string, number> = {};
  for (const [name, weight] of entries) {
    if (!WEIGHT_NAME.test(name)) {
      problems.push(
        `weight name "${name.slice(0, 40)}" must start with a lower-case letter (letters, digits, _)`,
      );
    } else if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) {
      problems.push(`weight "${name}" must be a number that is not negative`);
    } else {
      weights[name] = weight;
    }
  }
  return problems.length === 0 ? weights : undefined;
}

/** Checks the shape of a proposal and tidies it. Whether it can be applied to today's data is checked later. */
export function validateProposal(
  target: ConfigTarget,
  action: ConfigAction,
  raw: unknown,
): ProposalCheck {
  if (!isRecord(raw)) return { ok: false, problems: ['payload must be an object'] };
  const problems: string[] = [];

  if (target === 'ZONE' && action === 'CREATE') {
    unknownFields(raw, ['name'], problems);
    const name = required(raw, 'name', { min: 2, max: 160 }, problems);
    return done(problems, { target, action, payload: { name: name ?? '' } });
  }

  if (target === 'ZONE' && action === 'UPDATE') {
    unknownFields(raw, ['id', 'name', 'status'], problems);
    const id = raw.id;
    if (typeof id !== 'string' || !UUID.test(id)) problems.push('id must be the id of a zone');
    const name = text(raw, 'name', { min: 2, max: 160 }, problems);
    const status = raw.status;
    if (status !== undefined && !(ZONE_STATUSES as readonly unknown[]).includes(status)) {
      problems.push(`status must be one of ${ZONE_STATUSES.join(', ')}`);
    }
    if (name === undefined && status === undefined)
      problems.push('change at least one of name, status');
    return done(problems, {
      target,
      action,
      payload: {
        id: typeof id === 'string' ? id : '',
        ...(name !== undefined && { name }),
        ...(status !== undefined && { status: status as ZoneStatus }),
      },
    });
  }

  if (target === 'CATEGORY' && action === 'CREATE') {
    unknownFields(raw, ['key', 'name', 'description', 'sortOrder'], problems);
    const key = raw.key;
    if (typeof key !== 'string' || !CATEGORY_KEY.test(key)) {
      problems.push('key must be 2 to 40 capital letters, digits or _ and start with a letter');
    }
    const name = required(raw, 'name', { min: 2, max: 80 }, problems);
    const description = text(raw, 'description', { min: 0, max: 500 }, problems) ?? '';
    const sortOrder = raw.sortOrder ?? 0;
    if (
      typeof sortOrder !== 'number' ||
      !Number.isInteger(sortOrder) ||
      sortOrder < 0 ||
      sortOrder > 10_000
    ) {
      problems.push('sortOrder must be a whole number from 0 to 10000');
    }
    return done(problems, {
      target,
      action,
      payload: {
        key: typeof key === 'string' ? key : '',
        name: name ?? '',
        description,
        sortOrder: typeof sortOrder === 'number' ? sortOrder : 0,
      },
    });
  }

  if (target === 'CATEGORY' && action === 'UPDATE') {
    unknownFields(raw, ['key', 'name', 'description', 'isActive', 'sortOrder'], problems);
    const key = raw.key;
    if (typeof key !== 'string' || !CATEGORY_KEY.test(key))
      problems.push('key must be the key of a service category');
    const name = text(raw, 'name', { min: 2, max: 80 }, problems);
    const description = text(raw, 'description', { min: 0, max: 500 }, problems);
    const { isActive, sortOrder } = raw;
    if (isActive !== undefined && typeof isActive !== 'boolean')
      problems.push('isActive must be true or false');
    if (
      sortOrder !== undefined &&
      (typeof sortOrder !== 'number' ||
        !Number.isInteger(sortOrder) ||
        sortOrder < 0 ||
        sortOrder > 10_000)
    ) {
      problems.push('sortOrder must be a whole number from 0 to 10000');
    }
    if ([name, description, isActive, sortOrder].every((v) => v === undefined)) {
      problems.push('change at least one of name, description, isActive, sortOrder');
    }
    return done(problems, {
      target,
      action,
      payload: {
        key: typeof key === 'string' ? key : '',
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
        ...(typeof isActive === 'boolean' && { isActive }),
        ...(typeof sortOrder === 'number' && { sortOrder }),
      },
    });
  }

  if (target === 'SETTING' && action === 'UPDATE') {
    unknownFields(raw, ['key', 'value'], problems);
    const key = raw.key;
    if (typeof key !== 'string' || !(KNOWN_SETTINGS as readonly string[]).includes(key)) {
      problems.push(`key must be one of ${KNOWN_SETTINGS.join(', ')}`);
      return { ok: false, problems };
    }
    const value = settingValue(key as SettingKey, raw.value, problems);
    return done(problems, {
      target,
      action,
      payload: { key: key as SettingKey, value: value ?? 0 },
    });
  }

  return {
    ok: false,
    problems: [
      target === 'SETTING'
        ? 'settings are a fixed list: they can be changed, not created'
        : `${action} is not available for ${target}`,
    ],
  };
}

function required(
  payload: Record<string, unknown>,
  field: string,
  limits: { min: number; max: number },
  problems: string[],
): string | undefined {
  if (payload[field] === undefined) {
    problems.push(`${field} is required`);
    return undefined;
  }
  return text(payload, field, limits, problems);
}

function done(problems: string[], proposal: Proposal): ProposalCheck {
  return problems.length > 0 ? { ok: false, problems } : { ok: true, proposal };
}

/** A short label for lists and audit rows: which zone, category or setting a request is about. */
export function subjectOf(proposal: Pick<Proposal, 'target' | 'payload'>): string {
  const payload = proposal.payload as Record<string, unknown>;
  const label = payload.name ?? payload.key ?? payload.id;
  return typeof label === 'string' ? label : '';
}

export type DecisionProblem = 'ALREADY_DECIDED' | 'SAME_PERSON';

export interface DecisionFacts {
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  proposedBy: string;
  decidedBy: string;
  makerCheckerEnabled: boolean;
}

/** Why a decision is refused, or null. With maker-checker on, nobody decides their own proposal (D-14). */
export function checkDecision(facts: DecisionFacts): DecisionProblem | null {
  if (facts.status !== 'PENDING_APPROVAL') return 'ALREADY_DECIDED';
  if (facts.makerCheckerEnabled && facts.proposedBy === facts.decidedBy) return 'SAME_PERSON';
  return null;
}
