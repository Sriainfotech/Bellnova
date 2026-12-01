/**
 * Error tracking behind an adapter. No provider is chosen yet (OQ-023), so the only adapter is a
 * development stand-in that logs to the console and keeps the latest reports in memory; it is labelled
 * on screen by the environment banner. A real adapter (Sentry, a self-hosted collector, ...) implements
 * `ErrorTracker` and is installed with `setErrorTracker`; nothing else in the app changes.
 *
 * Privacy: reports must never carry phone numbers, tokens, codes or other personal data. Everything
 * goes through `scrub` before it reaches an adapter, so a real adapter cannot receive them by accident.
 */

export type ErrorContext = Record<string, string | number | boolean | null | undefined>;

export type ErrorReport = {
  kind: 'exception' | 'message';
  message: string;
  name?: string;
  stack?: string;
  context: ErrorContext;
};

export interface ErrorTracker {
  readonly name: string;
  /** True for development stand-ins, which are labelled in the UI. */
  readonly isStandIn: boolean;
  capture(report: ErrorReport): void;
}

const SENSITIVE_KEY =
  /phone|mobile|token|code|otp|secret|password|authorization|cookie|email|name/i;
const PHONE_LIKE = /\+?\d[\d\s().-]{7,}\d/g;
const JWT_LIKE = /\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g;

export function scrubText(text: string): string {
  return text.replace(JWT_LIKE, '[token]').replace(PHONE_LIKE, '[number]');
}

export function scrubContext(context: ErrorContext = {}): ErrorContext {
  const clean: ErrorContext = {};
  for (const [key, value] of Object.entries(context)) {
    if (SENSITIVE_KEY.test(key)) continue;
    clean[key] = typeof value === 'string' ? scrubText(value) : value;
  }
  return clean;
}

export function buildReport(
  input: { error?: unknown; message?: string },
  context?: ErrorContext,
): ErrorReport {
  if (input.error !== undefined) {
    const error = input.error;
    if (error instanceof Error) {
      return {
        kind: 'exception',
        name: error.name,
        message: scrubText(error.message),
        stack: error.stack ? scrubText(error.stack) : undefined,
        context: scrubContext(context),
      };
    }
    return { kind: 'exception', message: scrubText(String(error)), context: scrubContext(context) };
  }
  return {
    kind: 'message',
    message: scrubText(input.message ?? ''),
    context: scrubContext(context),
  };
}

/** Development stand-in: logs to the console and remembers the latest reports. */
export function createDevErrorTracker(
  log: (message: string, report: ErrorReport) => void = (message, report) =>
    console.warn(message, report),
) {
  const recent: ErrorReport[] = [];
  const tracker: ErrorTracker & { recent: readonly ErrorReport[] } = {
    name: 'development-stand-in',
    isStandIn: true,
    recent,
    capture(report) {
      recent.push(report);
      if (recent.length > 50) recent.shift();
      log('[dev error tracker] report not sent anywhere:', report);
    },
  };
  return tracker;
}

let current: ErrorTracker = createDevErrorTracker();

export function setErrorTracker(tracker: ErrorTracker): void {
  current = tracker;
}

export function getErrorTracker(): ErrorTracker {
  return current;
}

export function captureException(error: unknown, context?: ErrorContext): void {
  current.capture(buildReport({ error }, context));
}

export function captureMessage(message: string, context?: ErrorContext): void {
  current.capture(buildReport({ message }, context));
}
