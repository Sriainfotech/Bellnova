'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { pollDelayMs, reconnectDelayMs } from './backoff';
import { liveState, relativeAge } from './freshness';
import type { FeedEvent } from './live-feed';
import { LIVE_RESYNC_MS, POLL_MS, useLiveFeed } from './live-provider';

/** A clock that only moves forward and ignores changes to the computer's date and time. */
const monotonicNow = () => performance.now();

type ReadResult = 'ok' | 'failed' | 'skipped';

/**
 * Loads data and keeps it current:
 *  - an event the screen cares about re-reads the data right away (debounced, so a burst is one read);
 *  - when the live connection is down, the screen polls (the polling fallback). While reads succeed it
 *    polls every POLL_MS; while they fail it backs off exponentially, with jitter, up to a cap;
 *  - when the connection comes back, the screen re-reads once, after a random delay so that many
 *    screens do not hit the backend together;
 *  - a slow background re-read runs even while live (safety net).
 *
 * Freshness is judged with a MONOTONIC clock (time since this screen received the data) and the
 * SERVER'S timestamp is what is shown as "data as of". A wrong or changing browser clock therefore
 * cannot make old data look current, or current data look old.
 *
 * A failed read never overwrites good data and never refreshes the "updated" time.
 */
export function useLiveData<T>(options: {
  load: () => Promise<T>;
  isRelevant: (event: FeedEvent) => boolean;
  /** The server's timestamp inside the loaded data (ISO), shown as "data as of". */
  serverTimeOf?: (data: T) => string | undefined;
  pollMs?: number;
  liveResyncMs?: number;
  debounceMs?: number;
  /** For tests: replaces Math.random. */
  random?: () => number;
}) {
  const { load, isRelevant, serverTimeOf } = options;
  const pollMs = options.pollMs ?? POLL_MS;
  const liveResyncMs = options.liveResyncMs ?? LIVE_RESYNC_MS;
  const debounceMs = options.debounceMs ?? 150;
  const random = options.random ?? Math.random;
  const { connection, subscribe } = useLiveFeed();

  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [syncedAt, setSyncedAt] = useState<number | null>(null); // monotonic
  const [serverTime, setServerTime] = useState<string | null>(null);
  const [now, setNow] = useState(monotonicNow);

  const running = useRef(false);
  const again = useRef(false);
  const mounted = useRef(true);
  const loadRef = useRef(load);
  const serverTimeOfRef = useRef(serverTimeOf);
  const randomRef = useRef(random);

  const reload = useCallback(async (): Promise<ReadResult> => {
    if (running.current) {
      again.current = true; // something changed while reading: read once more afterwards
      return 'skipped';
    }
    running.current = true;
    let result: ReadResult = 'ok';
    try {
      do {
        again.current = false;
        try {
          const loaded = await loadRef.current();
          if (!mounted.current) return 'ok';
          setData(loaded);
          setSyncedAt(monotonicNow());
          setServerTime(serverTimeOfRef.current?.(loaded) ?? null);
          setError(null);
          result = 'ok';
        } catch (e) {
          if (mounted.current) setError(e);
          result = 'failed';
        }
      } while (again.current && mounted.current);
    } finally {
      running.current = false;
    }
    return result;
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Keep the latest helpers without re-reading when only their identity changes.
  useEffect(() => {
    serverTimeOfRef.current = serverTimeOf;
    randomRef.current = random;
  });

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

  // Reconnected: events were missed while down, so read once, after a random delay (no stampede).
  const previous = useRef(connection);
  useEffect(() => {
    const reconnected = previous.current !== 'live' && connection === 'live';
    previous.current = connection;
    if (!reconnected) return;
    const timer = setTimeout(() => void reload(), reconnectDelayMs(randomRef.current));
    return () => clearTimeout(timer);
  }, [connection, reload]);

  // While live: a slow safety re-read. While not live: polling with backoff and jitter.
  useEffect(() => {
    if (connection === 'live') {
      const timer = setInterval(() => void reload(), liveResyncMs);
      return () => clearInterval(timer);
    }
    let cancelled = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer = setTimeout(
        async () => {
          const result = await reload();
          if (result === 'ok') failures = 0;
          else if (result === 'failed') failures += 1;
          if (!cancelled) schedule();
        },
        pollDelayMs({ pollMs, failures, random: randomRef.current }),
      );
    };
    schedule();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [connection, pollMs, liveResyncMs, reload]);

  // A clock so ages and freshness update on screen.
  useEffect(() => {
    const timer = setInterval(() => setNow(monotonicNow()), 1_000);
    return () => clearInterval(timer);
  }, []);

  const state = liveState({ connection, lastSyncedAt: syncedAt, now, pollMs, liveResyncMs });
  const ageMs = syncedAt === null ? null : now - syncedAt;
  const dataAsOf =
    serverTime === null
      ? ''
      : ` (server time ${new Date(serverTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })})`;
  return {
    data,
    error,
    syncedAt,
    now,
    /** When the server produced the data (ISO), or null. */
    serverTime,
    state,
    /** Only a CURRENT value may be shown as "updated just now". */
    updatedText:
      ageMs === null
        ? 'Loading…'
        : state === 'stale'
          ? `Last updated ${relativeAge(ageMs)}${dataAsOf}`
          : `Updated ${relativeAge(ageMs)}${dataAsOf}`,
    pollSeconds: Math.round(pollMs / 1000),
    connection,
    reload,
  };
}
