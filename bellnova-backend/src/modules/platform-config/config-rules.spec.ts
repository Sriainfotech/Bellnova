import {
  checkDecision,
  FINANCE_SETTINGS,
  isFinanceSetting,
  subjectOf,
  validateProposal,
} from './config-rules';

const ZONE_ID = '3b241101-e2bb-4255-8caf-4136c566a962';

const problemsOf = (
  target: Parameters<typeof validateProposal>[0],
  action: 'CREATE' | 'UPDATE',
  payload: unknown,
) => {
  const result = validateProposal(target, action, payload);
  return result.ok ? [] : result.problems;
};

describe('validateProposal: zones', () => {
  it('accepts a new zone and tidies the name', () => {
    expect(validateProposal('ZONE', 'CREATE', { name: '  North   Hyderabad ' })).toEqual({
      ok: true,
      proposal: { target: 'ZONE', action: 'CREATE', payload: { name: 'North Hyderabad' } },
    });
  });

  it('refuses a missing, short or unknown field', () => {
    expect(problemsOf('ZONE', 'CREATE', {})).toContain('name is required');
    expect(problemsOf('ZONE', 'CREATE', { name: 'A' })).toEqual([
      expect.stringContaining('name must be 2 to 160'),
    ]);
    expect(problemsOf('ZONE', 'CREATE', { name: 'Zone', geometry: 'x' })).toEqual([
      'geometry is not a field of this change',
    ]);
  });

  it('refuses a payload that is not an object', () => {
    expect(problemsOf('ZONE', 'CREATE', 'North')).toEqual(['payload must be an object']);
    expect(problemsOf('ZONE', 'CREATE', [])).toEqual(['payload must be an object']);
  });

  it('updates the name and/or the status of a zone, never nothing', () => {
    expect(validateProposal('ZONE', 'UPDATE', { id: ZONE_ID, status: 'RETIRED' }).ok).toBe(true);
    expect(problemsOf('ZONE', 'UPDATE', { id: ZONE_ID })).toContain(
      'change at least one of name, status',
    );
    expect(problemsOf('ZONE', 'UPDATE', { id: 'zone-1', status: 'GONE' })).toEqual([
      'id must be the id of a zone',
      'status must be one of PUBLISHED, RETIRED',
    ]);
  });
});

describe('validateProposal: categories', () => {
  it('creates a category with a capital-letter key', () => {
    expect(
      validateProposal('CATEGORY', 'CREATE', { key: 'NEONATAL', name: 'Neonatal', sortOrder: 40 }),
    ).toEqual({
      ok: true,
      proposal: {
        target: 'CATEGORY',
        action: 'CREATE',
        payload: { key: 'NEONATAL', name: 'Neonatal', description: '', sortOrder: 40 },
      },
    });
    expect(problemsOf('CATEGORY', 'CREATE', { key: 'neonatal', name: 'Neonatal' })).toEqual([
      expect.stringContaining('key must be 2 to 40 capital letters'),
    ]);
  });

  it('updates only the fields sent', () => {
    expect(validateProposal('CATEGORY', 'UPDATE', { key: 'BLS', isActive: false })).toEqual({
      ok: true,
      proposal: { target: 'CATEGORY', action: 'UPDATE', payload: { key: 'BLS', isActive: false } },
    });
    expect(problemsOf('CATEGORY', 'UPDATE', { key: 'BLS' })).toEqual([
      'change at least one of name, description, isActive, sortOrder',
    ]);
    expect(problemsOf('CATEGORY', 'UPDATE', { key: 'BLS', isActive: 'no' })).toContain(
      'isActive must be true or false',
    );
  });
});

describe('validateProposal: settings', () => {
  it('changes a known setting', () => {
    expect(
      validateProposal('SETTING', 'UPDATE', { key: 'OFFER_RESPONSE_TIMEOUT_SECONDS', value: 45 }),
    ).toEqual({
      ok: true,
      proposal: {
        target: 'SETTING',
        action: 'UPDATE',
        payload: { key: 'OFFER_RESPONSE_TIMEOUT_SECONDS', value: 45 },
      },
    });
  });

  it('refuses unknown keys and creating settings', () => {
    expect(problemsOf('SETTING', 'UPDATE', { key: 'FARE_PER_KM', value: 1 })).toEqual([
      'key must be one of OFFER_RESPONSE_TIMEOUT_SECONDS, DISPATCH_RANKING_WEIGHTS, CANCELLATION_FEE_RULE',
    ]);
    expect(problemsOf('SETTING', 'CREATE', { key: 'X', value: 1 })).toEqual([
      'settings are a fixed list: they can be changed, not created',
    ]);
  });

  it('tells Finance settings from the rest', () => {
    expect(FINANCE_SETTINGS).toEqual(['CANCELLATION_FEE_RULE']);
    expect(isFinanceSetting('CANCELLATION_FEE_RULE')).toBe(true);
    expect(isFinanceSetting('OFFER_RESPONSE_TIMEOUT_SECONDS')).toBe(false);
    expect(isFinanceSetting(undefined)).toBe(false);
  });

  it('accepts a cancellation rule and fills the parts it leaves out with zero', () => {
    expect(
      validateProposal('SETTING', 'UPDATE', {
        key: 'CANCELLATION_FEE_RULE',
        value: { percentOfEstimateBp: 2500 },
      }),
    ).toEqual({
      ok: true,
      proposal: {
        target: 'SETTING',
        action: 'UPDATE',
        payload: {
          key: 'CANCELLATION_FEE_RULE',
          value: { percentOfEstimateBp: 2500, fixedPaise: 0, taxPercent: 0 },
        },
      },
    });
  });

  it('refuses a cancellation rule that charges nothing, is out of range or has stray parts', () => {
    const key = 'CANCELLATION_FEE_RULE';
    expect(problemsOf('SETTING', 'UPDATE', { key, value: {} })).toEqual([
      expect.stringContaining('charges nothing'),
    ]);
    expect(problemsOf('SETTING', 'UPDATE', { key, value: { fixedPaise: -1 } })).toEqual([
      expect.stringContaining('out of range'),
    ]);
    expect(problemsOf('SETTING', 'UPDATE', { key, value: { fixedPaise: 100, perKm: 5 } })).toEqual([
      expect.stringContaining('perKm is not part of the cancellation rule'),
    ]);
    expect(problemsOf('SETTING', 'UPDATE', { key, value: 5 })).toEqual([
      expect.stringContaining('not in the expected shape'),
    ]);
  });

  it('keeps the timeout a whole number of seconds within the sanity bounds', () => {
    for (const value of [0, -5, 1.5, 3601, '30', null]) {
      expect(
        problemsOf('SETTING', 'UPDATE', { key: 'OFFER_RESPONSE_TIMEOUT_SECONDS', value }),
      ).toEqual([expect.stringContaining('whole number of seconds')]);
    }
  });

  it('accepts named, non-negative weights only', () => {
    expect(
      validateProposal('SETTING', 'UPDATE', {
        key: 'DISPATCH_RANKING_WEIGHTS',
        value: { proximity: 2, rating: 1 },
      }).ok,
    ).toBe(true);
    expect(
      problemsOf('SETTING', 'UPDATE', { key: 'DISPATCH_RANKING_WEIGHTS', value: {} }),
    ).toHaveLength(1);
    expect(
      problemsOf('SETTING', 'UPDATE', { key: 'DISPATCH_RANKING_WEIGHTS', value: { Proximity: 1 } }),
    ).toHaveLength(1);
    expect(
      problemsOf('SETTING', 'UPDATE', {
        key: 'DISPATCH_RANKING_WEIGHTS',
        value: { proximity: -1 },
      }),
    ).toEqual(['weight "proximity" must be a number that is not negative']);
    expect(
      problemsOf('SETTING', 'UPDATE', { key: 'DISPATCH_RANKING_WEIGHTS', value: 3 }),
    ).toHaveLength(1);
  });
});

describe('subjectOf', () => {
  it('names what a request is about', () => {
    expect(subjectOf({ target: 'ZONE', payload: { name: 'North' } })).toBe('North');
    expect(
      subjectOf({ target: 'SETTING', payload: { key: 'DISPATCH_RANKING_WEIGHTS', value: 1 } }),
    ).toBe('DISPATCH_RANKING_WEIGHTS');
  });
});

describe('checkDecision (maker-checker, D-14)', () => {
  const facts = {
    status: 'PENDING_APPROVAL' as const,
    proposedBy: 'maker',
    decidedBy: 'checker',
    makerCheckerEnabled: true,
  };

  it('lets a different person decide', () => {
    expect(checkDecision(facts)).toBeNull();
  });

  it('refuses the proposer when maker-checker is on', () => {
    expect(checkDecision({ ...facts, decidedBy: 'maker' })).toBe('SAME_PERSON');
  });

  it('lets the proposer decide when maker-checker is off (local development)', () => {
    expect(checkDecision({ ...facts, decidedBy: 'maker', makerCheckerEnabled: false })).toBeNull();
  });

  it('refuses a request that was already decided, whoever asks', () => {
    expect(checkDecision({ ...facts, status: 'APPROVED' })).toBe('ALREADY_DECIDED');
    expect(checkDecision({ ...facts, status: 'REJECTED', makerCheckerEnabled: false })).toBe(
      'ALREADY_DECIDED',
    );
  });
});
