import { isApiError } from '@/api/errors';

/**
 * One place that turns a backend error into words for the screen. A 403 is an answer from the
 * server, not a bug: say that the action is not permitted and never retry it silently.
 */
export function describeError(
  error: unknown,
  options: { signingIn?: boolean } = {},
): {
  title: string;
  body: string;
  kind: 'error' | 'warning';
} {
  if (isApiError(error)) {
    if (error.isForbidden) {
      return {
        title: 'Not permitted',
        body: 'Your role does not allow this. If you think it should, ask a supervisor to check your access.',
        kind: 'warning',
      };
    }
    if (error.isUnauthorized && options.signingIn) {
      // While signing in, 401 means the code or number was not accepted, not that a session ended.
      return { title: 'Could not sign in', body: error.message, kind: 'error' };
    }
    if (error.isUnauthorized) {
      return {
        title: 'Signed out',
        body: 'Your session has ended. Please sign in again.',
        kind: 'warning',
      };
    }
    if (error.status === 429) {
      return {
        title: 'Too many requests',
        body: 'Please wait a moment and try again.',
        kind: 'warning',
      };
    }
    if (error.status >= 500) {
      return {
        title: 'Something went wrong on our side',
        body: 'Please try again. If it keeps happening, quote the reference below to support.',
        kind: 'error',
      };
    }
    return { title: 'Request not accepted', body: error.message, kind: 'error' };
  }
  return {
    title: 'Cannot reach the server',
    body: 'Check your connection and try again.',
    kind: 'error',
  };
}

export function ApiErrorPanel({ error, signingIn }: { error: unknown; signingIn?: boolean }) {
  const { title, body, kind } = describeError(error, { signingIn });
  const correlationId = isApiError(error) ? error.correlationId : undefined;
  return (
    <div className={`notice notice-${kind === 'error' ? 'error' : 'warning'}`} role="alert">
      <strong>{title}.</strong> {body}
      {correlationId ? (
        <div>
          <small>Reference: {correlationId}</small>
        </div>
      ) : null}
    </div>
  );
}
