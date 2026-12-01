import createClient from 'openapi-fetch';
import { captureMessage } from '@/observability/error-tracker';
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
/** Server failures are reported (path and reference only: never query strings, bodies or tokens). */
function reportServerError(request: Request, response: Response): void {
  if (response.status < 500) return;
  captureMessage(`Backend answered ${response.status}`, {
    method: request.method,
    path: new URL(request.url).pathname,
    status: response.status,
    correlationId: response.headers.get('x-correlation-id') ?? undefined,
  });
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
    retry.headers.set('authorization', `Bearer ${fresh}`);
    return baseFetch(retry);
  };

  return createClient<paths>({ baseUrl: baseUrl ?? API_BASE_URL, fetch: authFetch });
}

export type ApiClient = ReturnType<typeof createApiClient>;
