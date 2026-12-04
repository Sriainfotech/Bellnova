// The sign-in state machine is shared by every Bellnova web app (ADR-012).
export {
  initialLoginState,
  loginReducer,
  normalisePhoneInput,
  PHONE_HINT_PATTERN,
  type EnrolmentReason,
  type LoginEvent,
  type LoginState,
  type VerifyOutcome,
} from '@bellnova/web-session';
