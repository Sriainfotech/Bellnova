/**
 * Runs one operation per key at a time: callers that arrive with the same key while it is running share
 * its result. Used so that two tabs (or a browser without Web Locks) presenting the same single-use
 * refresh token cause ONE backend call, not a replay that would end the session.
 *
 * Scope: per server process. With several web instances behind a load balancer, route a session's
 * requests to the same instance or accept that the browser-side lock is the main protection (ADR-002).
 */
export function createSingleFlight<T>() {
  const running = new Map<string, Promise<T>>();
  return (key: string, run: () => Promise<T>): Promise<T> => {
    const existing = running.get(key);
    if (existing) return existing;
    const started = run().finally(() => running.delete(key));
    running.set(key, started);
    return started;
  };
}
