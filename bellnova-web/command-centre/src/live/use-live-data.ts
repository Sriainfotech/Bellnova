'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { liveState, relativeAge } from './freshness';
import type { FeedEvent } from './live-feed';
import { LIVE_RESYNC_MS, POLL_MS, useLiveFeed } from './live-provider';

/**
 * Loads data and keeps it current:
 *  - an event the screen cares about re-reads the data right away (debounced, so a burst is one read);
 *  - when the live connection is down, the screen polls every POLL_MS (the polling fallback);
 *  - when it comes back, the screen re-reads once at once (events were missed while it was down);
 *  - a slow background re-read runs even while live (safety net).
 * The returned `state` says what the screen may claim: "live", "polling", "stale" or "connecting".
 * A failed read never overwrites good data, and never advances `syncedAt`, so stale data cannot
 * look current.
 */
export function useLiveData<T>(options: {
  load: () => Promise<T>;
  isRelevant: (event: FeedEvent) => boolean;
  pollMs?: number;
  liveResyncMs?: number;
  debounceMs?: number;
}) {
  const { load, isRelevant } = options;
  const pollMs = options.pollMs ?? POLL_MS;
  const liveResyncMs = options.liveResyncMs ?? LIVE_RESYNC_MS;
  const debounceMs = options.debounceMs ?? 150;
  const { connection, subscribe } = useLiveFeed();

  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const running = useRef(false);
  const again = useRef(false);
  const mounted = useRef(true);
  const loadRef = useRef(load);

  const reload = useCallback(async () => {
    if (running.current) {
      again.current = true; // something changed while reading: read once more afterwards
      return;
    }
    running.current = true;
    try {
      do {
        again.current = false;
        try {
          const result = await loadRef.current();
          if (!mounted.current) return;
          setData(result);
          setSyncedAt(Date.now());
          setError(null);
        } catch (e) {
          if (mounted.current) setError(e);
        }
      } while (again.current && mounted.current);
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // First read, and again whenever the thing being read changes (for example another booking).
  useEffect(() => {
    loadRef.current = load;
    void reload();
  }, [load, reload]);

  // Events -> debounced re-read.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = subscribe((event) => {
      if (!isRelevant(event)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void reload(), debounceMs);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [subscribe, isRelevant, reload, debounceMs]);

  // Reconnected: events were missed while down, so read now.
  const previous = useRef(connection);
  useEffect(() => {
    if (previous.current !== 'live' && connection === 'live') void reload();
    previous.current = connection;
  }, [connection, reload]);

  // Polling fallback while not live; slow safety re-read while live.
  useEffect(() => {
    const interval = connection === 'live' ? liveResyncMs : pollMs;
    const timer = setInterval(() => void reload(), interval);
    return () => clearInterval(timer);
  }, [connection, pollMs, liveResyncMs, reload]);

  // A clock so ages and freshness update on screen.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  const state = liveState({ connection, lastSyncedAt: syncedAt, now, pollMs, liveResyncMs });
  const ageMs = syncedAt === null ? null : now - syncedAt;
  return {
    data,
    error,
    syncedAt,
    now,
    state,
    /** Only a CURRENT value may be shown as "updated just now". */
    updatedText:
      ageMs === null
        ? 'Loading…'
        : state === 'stale'
          ? `Last updated ${relativeAge(ageMs)}`
          : `Updated ${relativeAge(ageMs)}`,
    pollSeconds: Math.round(pollMs / 1000),
    connection,
    reload,
  };
}
