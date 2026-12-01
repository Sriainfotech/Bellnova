import 'server-only';

/**
 * CSRF defence for the cookie-based session routes, on top of SameSite=Strict: state-changing
 * requests must be JSON and, when the browser sends an Origin header, it must match the host.
 */
export function isSameOriginJson(request: Request): boolean {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get('host');
  } catch {
    return false;
  }
}
