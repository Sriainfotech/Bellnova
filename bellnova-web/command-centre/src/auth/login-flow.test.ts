import { describe, expect, it } from 'vitest';
import {
  initialLoginState,
  loginReducer,
  normalisePhoneInput,
  PHONE_HINT_PATTERN,
} from './login-flow';

describe('login flow', () => {
  it('goes phone -> code -> done', () => {
    const code = loginReducer(initialLoginState, {
      type: 'code_sent',
      phone: '+919999900001',
      resendAfterSeconds: 30,
      now: 1000,
    });
    expect(code).toEqual({ step: 'code', phone: '+919999900001', resendAvailableAt: 31_000 });
    expect(
      loginReducer(code, {
        type: 'verified',
        phone: '+919999900001',
        outcome: { status: 'authenticated', accessToken: 't', expiresInSeconds: 300 },
      }),
    ).toEqual({ step: 'done' });
  });

  it('goes to the second-factor step when the backend asks for one (ADR-004)', () => {
    const state = loginReducer(
      { step: 'code', phone: '+919999900001', resendAvailableAt: 0 },
      {
        type: 'verified',
        phone: '+919999900001',
        outcome: {
          status: 'second_factor_required',
          challengeId: 'c1',
          enrolmentRequired: false,
          enrolmentReason: null,
        },
      },
    );
    expect(state).toEqual({ step: 'second_factor', phone: '+919999900001', challengeId: 'c1' });
  });

  it('lets the user go back to change the number', () => {
    expect(
      loginReducer({ step: 'code', phone: '+1', resendAvailableAt: 0 }, { type: 'change_number' }),
    ).toEqual(initialLoginState);
  });

  it('cleans and checks phone input', () => {
    expect(normalisePhoneInput('+91 (99999) 00-001')).toBe('+919999900001');
    expect(PHONE_HINT_PATTERN.test('+919999900001')).toBe(true);
    expect(PHONE_HINT_PATTERN.test('9999900001')).toBe(false);
  });
});
