/**
 * The sign-in steps as a small state machine, shared by every Bellnova web app.
 *
 *   phone → code → (second_factor | enrol)? → done
 *
 * After a correct one-time code the backend may ask for a second factor (ADR-004): either a code from
 * the person's authenticator app (`second_factor`), or first-time set-up of that authenticator
 * (`enrol`, with the reason shown on AU-08, AU-09 or AU-05).
 */

export type EnrolmentReason = 'FIRST_TIME' | 'ADMIN_RESET' | 'RECOVERY';

export type LoginState =
  | { step: 'phone' }
  | { step: 'code'; phone: string; resendAvailableAt: number }
  | { step: 'second_factor'; phone: string; challengeId: string }
  | { step: 'enrol'; phone: string; challengeId: string; reason: EnrolmentReason }
  | { step: 'done' };

export type VerifyOutcome =
  | { status: 'authenticated'; accessToken: string; expiresInSeconds: number }
  | {
      status: 'second_factor_required';
      challengeId: string;
      enrolmentRequired: boolean;
      enrolmentReason: EnrolmentReason | null;
    };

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
    case 'verified': {
      const { outcome } = event;
      if (outcome.status === 'second_factor_required') {
        return outcome.enrolmentRequired
          ? {
              step: 'enrol',
              phone: event.phone,
              challengeId: outcome.challengeId,
              reason: outcome.enrolmentReason ?? 'FIRST_TIME',
            }
          : { step: 'second_factor', phone: event.phone, challengeId: outcome.challengeId };
      }
      return { step: 'done' };
    }
    case 'change_number':
      return initialLoginState;
  }
}

/** Light input check so obvious typos are caught early; the backend validates for real. */
export const PHONE_HINT_PATTERN = /^\+[1-9]\d{7,14}$/;

export function normalisePhoneInput(raw: string): string {
  return raw.replace(/[\s()-]/g, '');
}
