'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { API_BASE_URL } from '@/api/client';
import { tokenStore } from '@/auth/token-store';
import type { Connection } from './freshness';
import { createLiveFeed, type FeedEvent, type LiveFeed } from './live-feed';

type LiveContextValue = {
  connection: Connection;
  /** Subscribe to backend events; returns the unsubscribe function. */
  subscribe: (listener: (event: FeedEvent) => void) => () => void;
};

const LiveContext = createContext<LiveContextValue | null>(null);

/** Refresh cadence while the live connection is down (milliseconds). */
export const POLL_MS = Number(process.env.NEXT_PUBLIC_LIVE_POLL_MS ?? 5_000);
/** Background re-sync while live, in case an event was missed. */
export const LIVE_RESYNC_MS = Number(process.env.NEXT_PUBLIC_LIVE_RESYNC_MS ?? 30_000);

/** Opens ONE real-time connection for the whole console and shares it with every screen. */
export function LiveProvider({
  children,
  feed: injected,
}: {
  children: ReactNode;
  /** Tests inject a fake feed. */
  feed?: LiveFeed;
}) {
  const feed = useMemo(
    () =>
      injected ??
      createLiveFeed({
        url: `${API_BASE_URL}/realtime`,
        getToken: () => tokenStore.get(),
      }),
    [injected],
  );
  const [connection, setConnection] = useState<Connection>(feed.getConnection());

  useEffect(() => {
    const off = feed.onConnection(setConnection);
    feed.start();
    return () => {
      off();
      feed.stop();
    };
  }, [feed]);

  const value = useMemo<LiveContextValue>(
    () => ({ connection, subscribe: feed.onEvent }),
    [connection, feed],
  );
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLiveFeed(): LiveContextValue {
  const value = useContext(LiveContext);
  if (!value) throw new Error('useLiveFeed must be used inside <LiveProvider>');
  return value;
}
