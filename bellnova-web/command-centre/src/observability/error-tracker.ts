/**
 * Error tracking behind an adapter. No provider is chosen yet (OQ-023), so the only adapter is a
 * development stand-in that logs to the console and keeps the latest reports in memory; the environment
 * banner labels it. A real adapter (Sentry, a self-hosted collector, ...) implements `ErrorTracker` and
 * is installed with `setErrorTracker`; nothing else in the app changes.
 *
 * PRIVACY BY ALLOWLIST. A report can contain ONLY these fields, and nothing else can be added by a
 * caller (extra properties are dropped at runtime):
 *
 *   errorType   the error class name (for example "TypeError", "ApiError")
 *   route       the route NAME, e.g. "/dispatch/:id" (no query string, no hash, ids replaced)
 *   requestId   the backend correlation id
 *   statusCode  the HTTP status
 *   stackFrames function name, file name (no origin, no query), line and column
 *
 * Error messages, URLs with query strings, page state, request or response bodies and every other free
 * text are NEVER sent: errors in this product can carry patient references, addresses and phone numbers,
 * and a blocklist cannot recognise all of them.
 */

export type StackFrame = { fn: string; file: string; line: number; col: number };

export type ErrorReport = {
  errorType: string;
  route?: string;
  requestId?: string;
  statusCode?: number;
  stackFrames: StackFrame[];
};

/** What a caller may provide. Anything else is ignored. */
export type ErrorContext = { route?: string; requestId?: string; statusCode?: number };

export interface ErrorTracker {
  readonly name: string;
  /** True for development stand-ins, which are labelled in the UI. */
  readonly isStandIn: boolean;
  capture(report: ErrorReport): void;
}

const MAX_FRAMES = 30;
const ERROR_TYPE = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;
const REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;
const SEGMENT_ID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+|[A-Z]{1,4}-[A-Z0-9]{3,})$/i;
const FRAME = /^\s*at\s+(?:(.*?)\s+\()?(.*?):(\d+):(\d+)\)?\s*$/;
const FIREFOX_FRAME = /^(.*?)@(.*?):(\d+):(\d+)$/;

/** "/dispatch/3f2b…?ref=BN-1#x" -> "/dispatch/:id". Query strings and hashes are dropped. */
export function routeName(urlOrPath: string): string {
  let path = urlOrPath;
  try {
    path = new URL(urlOrPath, 'http://placeholder.invalid').pathname;
  } catch {
    path = urlOrPath.split(/[?#]/)[0] ?? '';
  }
  const segments = path
    .split('/')
    .map((s) =>
      s === '' ? s : SEGMENT_ID.test(s) ? ':id' : /^[a-z0-9-]{1,40}$/.test(s) ? s : ':x',
    );
  return segments.join('/') || '/';
}

function fileName(location: string): string {
  const withoutQuery = location.split(/[?#]/)[0] ?? '';
  return withoutQuery.split(/[\\/]/).pop() ?? '';
}

/** Keeps only function name, file name, line and column; the message line is discarded. */
export function parseStackFrames(stack: string | undefined): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const line of stack.split('\n')) {
    const match = FRAME.exec(line) ?? FIREFOX_FRAME.exec(line);
    if (!match) continue;
    const [, fn, location, row, col] = match;
    frames.push({
      fn: /^[\w$.<>\s[\]]{0,80}$/.test(fn ?? '')
        ? (fn ?? '').trim() || '<anonymous>'
        : '<redacted>',
      file: fileName(location ?? ''),
      line: Number(row),
      col: Number(col),
    });
    if (frames.length >= MAX_FRAMES) break;
  }
  return frames;
}

export function buildReport(error: unknown, context: ErrorContext = {}): ErrorReport {
  const rawType = error instanceof Error ? error.name : 'NonError';
  const report: ErrorReport = {
    errorType: ERROR_TYPE.test(rawType) ? rawType : 'Error',
    stackFrames: error instanceof Error ? parseStackFrames(error.stack) : [],
  };
  if (typeof context.route === 'string') report.route = routeName(context.route);
  if (typeof context.requestId === 'string' && REQUEST_ID.test(context.requestId)) {
    report.requestId = context.requestId;
  }
  if (Number.isInteger(context.statusCode)) report.statusCode = context.statusCode;
  return report;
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

/** The current page's route name (never the query string or hash). */
function currentRoute(): string | undefined {
  return typeof window === 'undefined' ? undefined : routeName(window.location.pathname);
}

/** Reports an error. Only the allowlisted fields are built from it; the message is never read. */
export function captureException(error: unknown, context: ErrorContext = {}): void {
  current.capture(buildReport(error, { route: currentRoute(), ...context }));
}

/** Reports a backend failure by its status and request id only. */
export function captureBackendFailure(context: {
  statusCode: number;
  requestId?: string;
  route?: string;
}): void {
  current.capture(
    buildReport(Object.assign(new Error(), { name: 'BackendError' }), {
      route: currentRoute(),
      ...context,
    }),
  );
}
