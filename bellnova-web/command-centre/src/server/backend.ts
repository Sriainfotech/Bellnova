import 'server-only';

/** Server-side base URL of the backend API (never exposed to the browser). */
export function backendUrl(path: string): string {
  const base = process.env.BACKEND_URL ?? 'http://localhost:3000';
  return `${base.replace(/\/$/, '')}${path}`;
}

/** Forwards a JSON call to the backend and returns its status and parsed body. */
export async function callBackend(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(backendUrl(path), {
    method: init.method ?? 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...init.headers,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: 'no-store',
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  return { status: response.status, body };
}
