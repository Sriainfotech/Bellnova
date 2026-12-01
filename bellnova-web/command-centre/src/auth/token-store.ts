/**
 * Holds the short-lived access token in memory only (never localStorage) and renews it through the
 * server-side session route, where the single-use refresh token lives in an HTTP-only cookie.
 */

export type TokenGrant = { accessToken: string; expiresInSeconds: number };

type Options = {
  refreshUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Renew this many seconds before expiry. */
  skewSeconds?: number;
  /** Serialises refreshes across browser tabs: refresh tokens are single-use. */
  withLock?: <T>(run: () => Promise<T>) => Promise<T>;
};

export type TokenStore = ReturnType<typeof createTokenStore>;

async function defaultLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  return locks ? await locks.request('bellnova-session-refresh', run) : run();
}

export function createTokenStore(options: Options = {}) {
  const refreshUrl = options.refreshUrl ?? '/session/refresh';
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const now = options.now ?? Date.now;
  const skewMs = (options.skewSeconds ?? 30) * 1000;
  const withLock = options.withLock ?? defaultLock;

  let token: string | null = null;
  let expiresAt = 0;
  let inFlight: Promise<string | null> | null = null;
  const listeners = new Set<() => void>();

  function set(grant: TokenGrant): void {
    token = grant.accessToken;
    expiresAt = now() + grant.expiresInSeconds * 1000;
    listeners.forEach((l) => l());
  }

  function clear(): void {
    token = null;
    expiresAt = 0;
    listeners.forEach((l) => l());
  }

  /** Asks the session route for a new access token. Resolves null when the session has ended. */
  function refresh(staleToken?: string | null): Promise<string | null> {
    if (inFlight) return inFlight;
    inFlight = withLock(async () => {
      // Another request (or tab) may already have renewed it while we waited for the lock.
      if (staleToken && token && token !== staleToken && expiresAt - now() > skewMs) return token;
      try {
        const response = await doFetch(refreshUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
          credentials: 'same-origin',
        });
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) clear();
          return null;
        }
        set((await response.json()) as TokenGrant);
        return token;
      } catch {
        // Network trouble is not a sign-out: keep the current token and let callers retry.
        return null;
      }
    }).finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  /** A token that is valid for at least the skew, renewing first when needed. */
  async function get(): Promise<string | null> {
    if (token && expiresAt - now() > skewMs) return token;
    return refresh(token);
  }

  return {
    set,
    clear,
    refresh,
    get,
    peek: () => token,
    secondsUntilExpiry: () => (token ? Math.max(0, (expiresAt - now()) / 1000) : 0),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The app-wide store (one per browser tab). */
export const tokenStore = createTokenStore();
