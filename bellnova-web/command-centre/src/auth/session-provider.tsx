'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { createApiClient, type ApiClient } from '@/api/client';
import { unwrap } from '@/api/errors';
import { hasPermission, type Me } from './permissions';
import { tokenStore, type TokenGrant } from './token-store';

export type SessionState =
  | { status: 'loading' }
  | { status: 'anonymous'; reason?: 'expired' | 'signed_out' }
  | { status: 'authenticated'; me: Me };

type SessionContextValue = {
  state: SessionState;
  api: ApiClient;
  /** Call after a successful sign-in with the grant returned by the session route. */
  signedIn: (grant: TokenGrant) => Promise<void>;
  signOut: () => Promise<void>;
  /** Re-reads my permissions (for example after a 403, in case my role changed). */
  reloadMe: () => Promise<void>;
  can: (permission: string) => boolean;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  const api = useMemo(
    () =>
      createApiClient({
        tokens: tokenStore,
        onSessionEnded: () => setState({ status: 'anonymous', reason: 'expired' }),
      }),
    [],
  );

  const loadMe = useCallback(async (): Promise<Me | null> => {
    try {
      return unwrap(await api.GET('/api/v1/users/me'));
    } catch {
      return null;
    }
  }, [api]);

  // On first load there is no access token in memory: renew it from the HTTP-only cookie.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const token = await tokenStore.refresh();
      if (cancelled) return;
      if (!token) return setState({ status: 'anonymous' });
      const me = await loadMe();
      if (cancelled) return;
      setState(me ? { status: 'authenticated', me } : { status: 'anonymous' });
    })();
    return () => {
      cancelled = true;
    };
  }, [loadMe]);

  // Keep the access token fresh while the console is open.
  useEffect(() => {
    if (state.status !== 'authenticated') return;
    const timer = setInterval(() => void tokenStore.get(), 20_000);
    return () => clearInterval(timer);
  }, [state.status]);

  const signedIn = useCallback(
    async (grant: TokenGrant) => {
      tokenStore.set(grant);
      const me = await loadMe();
      setState(me ? { status: 'authenticated', me } : { status: 'anonymous' });
    },
    [loadMe],
  );

  const signOut = useCallback(async () => {
    const token = tokenStore.peek();
    await fetch('/session/logout', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: '{}',
    }).catch(() => undefined);
    tokenStore.clear('signed_out');
    setState({ status: 'anonymous', reason: 'signed_out' });
  }, []);

  const reloadMe = useCallback(async () => {
    const me = await loadMe();
    if (me) setState({ status: 'authenticated', me });
  }, [loadMe]);

  // After EVERY renewal (here or in another tab) re-read my profile, so a changed role or permission
  // shows up during the session instead of at the next sign-in. The backend stays the authority.
  useEffect(() => {
    if (state.status !== 'authenticated') return;
    return tokenStore.onRenewed(() => void reloadMe());
  }, [state.status, reloadMe]);

  // Signing out (or losing the session) in one tab ends it in every tab.
  useEffect(
    () =>
      tokenStore.onEnded((reason) => {
        setState({ status: 'anonymous', reason });
      }),
    [],
  );

  const value = useMemo<SessionContextValue>(
    () => ({
      state,
      api,
      signedIn,
      signOut,
      reloadMe,
      can: (permission) => state.status === 'authenticated' && hasPermission(state.me, permission),
    }),
    [state, api, signedIn, signOut, reloadMe],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}
