import type { LiveState } from '@bellnova/ui';

export type Connection = 'connecting' | 'live' | 'disconnected' | 'unavailable';

export type FreshnessInput = {
  connection: Connection;
  /** When data was last fetched successfully (ms since epoch), or null if it never was. */
  lastSyncedAt: number | null;
  now: number;
  /** How often the screen refreshes by polling while the live connection is down. */
  pollMs: number;
  /** How often the screen re-syncs in the background even while live (safety net for missed events). */
  liveResyncMs: number;
};

/**
 * Decides what the screen may claim about its data. The rule is that stale data is NEVER shown as
 * current:
 *  - live and recently synced        -> "live"
 *  - live but not synced for a long time (the safety re-sync is failing) -> "stale"
 *  - not live, but polling keeps it recent                                -> "polling" (warning)
 *  - not live and polling has not succeeded for three intervals           -> "stale" (alert)
 */
export function liveState(input: FreshnessInput): LiveState {
  const { connection, lastSyncedAt, now, pollMs, liveResyncMs } = input;
  if (lastSyncedAt === null) return 'connecting';
  const age = now - lastSyncedAt;
  if (connection === 'live') return age > liveResyncMs * 2 ? 'stale' : 'live';
  if (connection === 'connecting') return age > pollMs * 3 ? 'stale' : 'connecting';
  return age > pollMs * 3 ? 'stale' : 'polling';
}

/** "just now", "12 s ago", "3 min ago". */
export function relativeAge(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 3) return 'just now';
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`;
}

/** 250 -> "4 min 10 s"; null -> "—". */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—';
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}
