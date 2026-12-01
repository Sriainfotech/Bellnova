import { describe, expect, it } from 'vitest';
import { pollDelayMs, POLL_BACKOFF_CAP_MS, reconnectDelayMs, RECONNECT_JITTER_MS } from './backoff';

describe('reconnectDelayMs (stops a reconnect stampede)', () => {
  it('spreads reconnects over the whole jitter window', () => {
    expect(reconnectDelayMs(() => 0)).toBe(0);
    expect(reconnectDelayMs(() => 0.5)).toBe(RECONNECT_JITTER_MS / 2);
    expect(reconnectDelayMs(() => 0.999)).toBeLessThan(RECONNECT_JITTER_MS);
  });

  it('really is random: many clients do not pick the same delay', () => {
    const delays = new Set(Array.from({ length: 200 }, () => reconnectDelayMs()));
    expect(delays.size).toBeGreaterThan(100);
  });
});

describe('pollDelayMs', () => {
  it('keeps the normal interval, spread by +/-20%, while reads succeed', () => {
    expect(pollDelayMs({ pollMs: 5000, failures: 0, random: () => 0 })).toBe(4000);
    expect(pollDelayMs({ pollMs: 5000, failures: 0, random: () => 0.5 })).toBe(5000);
    expect(pollDelayMs({ pollMs: 5000, failures: 0, random: () => 1 })).toBe(6000);
  });

  it('backs off exponentially while reads fail', () => {
    const at = (failures: number) => pollDelayMs({ pollMs: 5000, failures, random: () => 1 });
    expect(at(1)).toBeGreaterThan(at(0) - 1);
    expect(at(2)).toBeGreaterThan(at(1));
    expect(at(3)).toBeGreaterThan(at(2));
  });

  it('never exceeds the cap, however long the outage lasts', () => {
    for (const failures of [5, 10, 50, 1000]) {
      for (const random of [0, 0.5, 0.999]) {
        expect(pollDelayMs({ pollMs: 5000, failures, random: () => random })).toBeLessThanOrEqual(
          POLL_BACKOFF_CAP_MS,
        );
      }
    }
  });

  it('keeps jitter during backoff, and never collapses to zero', () => {
    const delays = Array.from({ length: 100 }, () => pollDelayMs({ pollMs: 5000, failures: 4 }));
    expect(new Set(delays).size).toBeGreaterThan(50);
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(POLL_BACKOFF_CAP_MS / 2);
  });
});
