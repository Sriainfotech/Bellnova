import { describe, expect, it } from 'vitest';
import {
  initialLoginState,
  loginReducer,
  normalisePhoneInput,
  PHONE_HINT_PATTERN,
} from './login-flow';

const code = { step: 'code', phone: '+919999900001', resendAvailableAt: 0 } as const;

describe('login flow', () => {
  it('goes phone -> code -> done', () => {
    const next = loginReducer(initialLoginState, {
      type: 'code_sent',
      phone: '+919999900001',
      resendAfterSeconds: 30,
      now: 1000,
    });
    expect(next).toEqual({ step: 'code', phone: '+919999900001', resendAvailableAt: 31_000 });
    expect(
      loginReducer(next, {
        type: 'verified',
        phone: '+919999900001',
        outcome: { status: 'authenticated', accessToken: 't', expiresInSeconds: 300 },
      }),
    ).toEqual({ step: 'done' });
  });

  it('asks for the authenticator code when two-step is already set up', () => {
    expect(
      loginReducer(code, {
        type: 'verified',
        phone: code.phone,
        outcome: {
          status: 'second_factor_required',
          challengeId: 'c1',
          enrolmentRequired: false,
          enrolmentReason: null,
        },
      }),
    ).toEqual({ step: 'second_factor', phone: code.phone, challengeId: 'c1' });
  });

  it('goes to enrolment, with the reason, when two-step must be set up', () => {
    expect(
      loginReducer(code, {
        type: 'verified',
        phone: code.phone,
        outcome: {
          status: 'second_factor_required',
          challengeId: 'c2',
          enrolmentRequired: true,
          enrolmentReason: 'RECOVERY',
        },
      }),
    ).toEqual({ step: 'enrol', phone: code.phone, challengeId: 'c2', reason: 'RECOVERY' });
  });

  it('lets the user go back to change the number', () => {
    expect(loginReducer(code, { type: 'change_number' })).toEqual(initialLoginState);
  });

  it('cleans and checks phone input', () => {
    expect(normalisePhoneInput('+91 (99999) 00-001')).toBe('+919999900001');
    expect(PHONE_HINT_PATTERN.test('+919999900001')).toBe(true);
    expect(PHONE_HINT_PATTERN.test('9999900001')).toBe(false);
  });
});
