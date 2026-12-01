import createClient from 'openapi-fetch';
import { captureBackendFailure } from '@/observability/error-tracker';
import type { paths } from './schema';
import type { TokenStore } from '@/auth/token-store';

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';

type Options = {
  baseUrl?: string;
  tokens: TokenStore;
  /** Called when the session cannot be renewed (the user must sign in again). */
  onSessionEnded: () => void;
  fetchImpl?: (request: Request) => Promise<Response>;
};

/**
 * The only way the app talks to the backend. Request and response types come from the generated
 * `schema.d.ts` (OpenAPI contract), never from hand-written interfaces.
 *
 * Behaviour:
 *  - attaches the bearer token;
 *  - on 401, renews the session once and retries the request;
 *  - on 403, returns the response untouched so the screen can show "not permitted" (the backend
 *    is the authority, the UI never retries or works around it).
 */
/** Server failures are reported (status, request id and route name only; see error-tracker.ts). */
function reportServerError(request: Request, response: Response): void {
  if (response.status < 500) return;
  captureBackendFailure({
    statusCode: response.status,
    requestId: response.headers.get('x-correlation-id') ?? undefined,
    route: new URL(request.url).pathname,
  });
}

/** Returned instead of silently repeating a state change that has no Idempotency-Key. */
export const SESSION_RENEWED = 'SESSION_RENEWED';

function sessionRenewedResponse(): Response {
  return new Response(
    JSON.stringify({
      statusCode: 401,
      error: SESSION_RENEWED,
      message: 'Your session was renewed. Please repeat the action.',
    }),
    { status: 401, headers: { 'content-type': 'application/json' } },
  );
}

export function createApiClient({ baseUrl, tokens, onSessionEnded, fetchImpl }: Options) {
  const baseFetch = fetchImpl ?? ((request: Request) => fetch(request));

  const authFetch = async (request: Request): Promise<Response> => {
    const retry = request.clone();
    const token = await tokens.get();
    if (token) request.headers.set('authorization', `Bearer ${token}`);

    const response = await baseFetch(request);
    reportServerError(request, response);
    if (response.status !== 401 || !token) return response;

    const fresh = await tokens.refresh(token);
    if (!fresh) {
      onSessionEnded();
      return response;
    }
    // A 401 means the request was not processed, so repeating it is safe IF it is a read or it carries an
    // Idempotency-Key. A state change WITHOUT a key is never repeated automatically: the session is
    // renewed, and the caller is told to repeat the action by hand.
    const safeToRepeat =
      request.method === 'GET' || request.method === 'HEAD' || retry.headers.has('idempotency-key');
    if (!safeToRepeat) return sessionRenewedResponse();
    retry.headers.set('authorization', `Bearer ${fresh}`);
    return baseFetch(retry);
  };

  return createClient<paths>({ baseUrl: baseUrl ?? API_BASE_URL, fetch: authFetch });
}

export type ApiClient = ReturnType<typeof createApiClient>;
