/**
 * Holds the short-lived access token in memory only (never localStorage) and renews it through the
 * server-side session route, where the single-use refresh token lives in an HTTP-only cookie.
 *
 * Several tabs share one cookie, and a refresh token works once, so two tabs renewing at the same
 * moment could replay a token and end the session. Three layers prevent that (ADR-002 explains why
 * this is done in the browser and not with a grace window in the backend):
 *
 *  1. Web Locks: only one tab at a time may renew. A tab that was waiting for the lock first checks
 *     whether another tab already renewed, and then simply uses that token.
 *  2. BroadcastChannel: the tab that renewed tells the others the new access token (same origin, memory
 *     only), and tells them when the session ended (sign-out or a rejected refresh), so every tab
 *     reacts at once.
 *  3. The session route serves concurrent requests that carry the same refresh token with one backend
 *     call (src/server/single-flight.ts), which covers browsers without Web Locks.
 */

export type TokenGrant = { accessToken: string; expiresInSeconds: number };

export type SessionEndReason = 'expired' | 'signed_out';

type ChannelMessage =
  | { type: 'renewed'; accessToken: string; expiresInSeconds: number }
  | { type: 'ended'; reason: SessionEndReason };

/** The part of BroadcastChannel this module uses (so tests can provide a fake). */
export type Channel = {
  postMessage: (message: ChannelMessage) => void;
  addEventListener: (type: 'message', listener: (event: { data: ChannelMessage }) => void) => void;
  close: () => void;
};

type Options = {
  refreshUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Renew this many seconds before expiry. */
  skewSeconds?: number;
  /** Serialises renewals across browser tabs: refresh tokens are single-use. */
  withLock?: <T>(run: () => Promise<T>) => Promise<T>;
  /** Tells the other tabs about renewals and ended sessions. */
  channel?: Channel | null;
};

export type TokenStore = ReturnType<typeof createTokenStore>;

async function defaultLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  return locks ? await locks.request('bellnova-session-refresh', run) : run();
}

function defaultChannel(): Channel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  return new BroadcastChannel('bellnova-session') as unknown as Channel;
}

export function createTokenStore(options: Options = {}) {
  const refreshUrl = options.refreshUrl ?? '/session/refresh';
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const now = options.now ?? Date.now;
  const skewMs = (options.skewSeconds ?? 30) * 1000;
  const withLock = options.withLock ?? defaultLock;
  const channel = options.channel === undefined ? defaultChannel() : options.channel;

  let token: string | null = null;
  let expiresAt = 0;
  let inFlight: Promise<string | null> | null = null;
  const renewedListeners = new Set<() => void>();
  const endedListeners = new Set<(reason: SessionEndReason) => void>();

  const isFresh = () => token !== null && expiresAt - now() > skewMs;

  function store(grant: TokenGrant): void {
    token = grant.accessToken;
    expiresAt = now() + grant.expiresInSeconds * 1000;
  }

  /** A new session started in this tab (sign-in). */
  function set(grant: TokenGrant): void {
    store(grant);
    channel?.postMessage({ type: 'renewed', ...grant });
  }

  function end(reason: SessionEndReason, announce: boolean): void {
    token = null;
    expiresAt = 0;
    if (announce) channel?.postMessage({ type: 'ended', reason });
    endedListeners.forEach((l) => l(reason));
  }

  /** The session is over in this tab (sign-out or rejected renewal); other tabs are told too. */
  function clear(reason: SessionEndReason = 'signed_out'): void {
    end(reason, true);
  }

  channel?.addEventListener('message', (event) => {
    const message = event.data;
    if (message.type === 'renewed') {
      store(message);
      renewedListeners.forEach((l) => l());
    } else if (message.type === 'ended') {
      end(message.reason, false);
    }
  });

  /** Asks the session route for a new access token. Resolves null when the session has ended. */
  function refresh(staleToken?: string | null): Promise<string | null> {
    if (inFlight) return inFlight;
    const seen = staleToken ?? token;
    inFlight = withLock(async () => {
      // Another request or tab may already have renewed it while this one waited for the lock.
      if (token !== seen && isFresh()) return token;
      try {
        const response = await doFetch(refreshUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
          credentials: 'same-origin',
        });
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) clear('expired');
          return null;
        }
        const grant = (await response.json()) as TokenGrant;
        store(grant);
        channel?.postMessage({ type: 'renewed', ...grant });
        renewedListeners.forEach((l) => l());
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
    if (isFresh()) return token;
    return refresh(token);
  }

  return {
    set,
    clear,
    refresh,
    get,
    peek: () => token,
    secondsUntilExpiry: () => (token ? Math.max(0, (expiresAt - now()) / 1000) : 0),
    /** Called after every renewal in this tab or another tab (use it to re-read permissions). */
    onRenewed(listener: () => void) {
      renewedListeners.add(listener);
      return () => void renewedListeners.delete(listener);
    },
    /** Called when the session ended here or in another tab. */
    onEnded(listener: (reason: SessionEndReason) => void) {
      endedListeners.add(listener);
      return () => void endedListeners.delete(listener);
    },
  };
}

/** The app-wide store (one per browser tab). */
export const tokenStore = createTokenStore();
