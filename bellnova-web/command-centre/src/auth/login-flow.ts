/**
 * The sign-in steps as a small state machine.
 *
 * Today: phone number -> one-time code -> signed in. OQ-007 (second factor for privileged roles)
 * is undecided, so the machine already has a `second_factor` step. When the backend adds a
 * challenge it returns `{ status: 'second_factor_required', ... }` from the verify call and this
 * flow shows that step; nothing else in the app has to change.
 */

export type LoginState =
  | { step: 'phone' }
  | { step: 'code'; phone: string; resendAvailableAt: number }
  | { step: 'second_factor'; phone: string; challengeId: string; methods: string[] }
  | { step: 'done' };

export type VerifyOutcome =
  | { status: 'authenticated'; accessToken: string; expiresInSeconds: number }
  | { status: 'second_factor_required'; challengeId: string; methods: string[] };

export type LoginEvent =
  | { type: 'code_sent'; phone: string; resendAfterSeconds: number; now: number }
  | { type: 'verified'; outcome: VerifyOutcome; phone: string }
  | { type: 'change_number' };

export const initialLoginState: LoginState = { step: 'phone' };

export function loginReducer(state: LoginState, event: LoginEvent): LoginState {
  switch (event.type) {
    case 'code_sent':
      return {
        step: 'code',
        phone: event.phone,
        resendAvailableAt: event.now + event.resendAfterSeconds * 1000,
      };
    case 'verified':
      if (event.outcome.status === 'second_factor_required') {
        return {
          step: 'second_factor',
          phone: event.phone,
          challengeId: event.outcome.challengeId,
          methods: event.outcome.methods,
        };
      }
      return { step: 'done' };
    case 'change_number':
      return initialLoginState;
  }
}

/** Light input check so obvious typos are caught early; the backend validates for real. */
export const PHONE_HINT_PATTERN = /^\+[1-9]\d{7,14}$/;

export function normalisePhoneInput(raw: string): string {
  return raw.replace(/[\s()-]/g, '');
}
