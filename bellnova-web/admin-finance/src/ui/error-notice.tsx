import { Notice } from '@bellnova/ui';
import { isApiError } from '@/api/errors';

/**
 * Explains a failed call in plain words. The backend's message is shown as it is (it never contains
 * personal data); a correlation id is offered for support when there is one.
 */
export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  if (isApiError(error)) {
    if (error.isForbidden) {
      return (
        <Notice kind="warning" role="alert">
          <strong>Not permitted.</strong> Your role does not include this action.
        </Notice>
      );
    }
    return (
      <Notice kind="error" role="alert">
        {error.message}
        {error.details.length > 0 ? ` (${error.details.join('; ')})` : ''}
        {error.correlationId ? (
          <>
            {' '}
            <small>Reference: {error.correlationId}</small>
          </>
        ) : null}
      </Notice>
    );
  }
  return (
    <Notice kind="error" role="alert">
      Something went wrong. Check your connection and try again.
    </Notice>
  );
}
