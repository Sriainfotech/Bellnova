/**
 * Timing rules that keep many control-room screens from hitting the backend at the same instant.
 * Without them, a short backend outage ends with every browser reconnecting and re-reading together
 * (a "stampede") that can knock the backend over again.
 */

/** After a reconnect, wait a random time up to this long before the catch-up read. */
export const RECONNECT_JITTER_MS = 2_000;

/** While polling because the connection is down, never wait longer than this between attempts. */
export const POLL_BACKOFF_CAP_MS = 30_000;

type Random = () => number;

/** A random delay in [0, maxMs). */
export function reconnectDelayMs(
  random: Random = Math.random,
  maxMs = RECONNECT_JITTER_MS,
): number {
  return Math.floor(random() * maxMs);
}

/**
 * Delay before the next poll while the live connection is down.
 *  - Reads are succeeding (`failures` = 0): the normal interval, spread +/-20% so screens drift apart.
 *  - Reads are failing: exponential backoff (interval x 2^failures), capped, with "equal jitter": half
 *    of the delay is fixed and half is random, so retries spread out but never collapse to zero.
 */
export function pollDelayMs(options: {
  pollMs: number;
  failures: number;
  capMs?: number;
  random?: Random;
}): number {
  const { pollMs, failures, capMs = POLL_BACKOFF_CAP_MS, random = Math.random } = options;
  if (failures <= 0) return Math.round(pollMs * (0.8 + 0.4 * random()));
  const ceiling = Math.min(capMs, pollMs * 2 ** failures);
  return Math.floor(ceiling / 2 + (random() * ceiling) / 2);
}
