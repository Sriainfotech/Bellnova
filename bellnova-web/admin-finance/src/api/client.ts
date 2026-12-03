import createClient from 'openapi-fetch';
import type { TokenStore } from '@bellnova/web-session';
import type { paths } from './schema';

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';

type Options = {
  baseUrl?: string;
  tokens: TokenStore;
  /** Called when the session cannot be renewed (the user must sign in again). */
  onSessionEnded: () => void;
  fetchImpl?: (request: Request) => Promise<Response>;
};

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

/**
 * The only way the app talks to the backend. Request and response types come from the generated
 * `schema.d.ts` (OpenAPI contract), never from hand-written interfaces.
 *
 *  - attaches the bearer token;
 *  - on 401, renews the session once and retries reads (and writes that carry an Idempotency-Key);
 *  - on 403, returns the response untouched so the screen can show "not permitted": the backend is
 *    the authority and the UI never works around it.
 */
export function createApiClient({ baseUrl, tokens, onSessionEnded, fetchImpl }: Options) {
  const baseFetch = fetchImpl ?? ((request: Request) => fetch(request));

  const authFetch = async (request: Request): Promise<Response> => {
    const retry = request.clone();
    const token = await tokens.get();
    if (token) request.headers.set('authorization', `Bearer ${token}`);

    const response = await baseFetch(request);
    if (response.status !== 401 || !token) return response;

    const fresh = await tokens.refresh(token);
    if (!fresh) {
      onSessionEnded();
      return response;
    }
    const safeToRepeat =
      request.method === 'GET' || request.method === 'HEAD' || retry.headers.has('idempotency-key');
    if (!safeToRepeat) return sessionRenewedResponse();
    retry.headers.set('authorization', `Bearer ${fresh}`);
    return baseFetch(retry);
  };

  return createClient<paths>({ baseUrl: baseUrl ?? API_BASE_URL, fetch: authFetch });
}

export type ApiClient = ReturnType<typeof createApiClient>;
