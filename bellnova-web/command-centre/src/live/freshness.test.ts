import { describe, expect, it } from 'vitest';
import { formatDuration, liveState, relativeAge, type FreshnessInput } from './freshness';

const base: FreshnessInput = {
  connection: 'live',
  lastSyncedAt: 1_000_000,
  now: 1_000_000,
  pollMs: 5_000,
  liveResyncMs: 30_000,
};
const at = (overrides: Partial<FreshnessInput>) => liveState({ ...base, ...overrides });

describe('liveState: stale data is never shown as current', () => {
  it('is "connecting" until the first data arrives', () => {
    expect(at({ lastSyncedAt: null })).toBe('connecting');
  });

  it('is "live" while connected and recently synced', () => {
    expect(at({ now: base.now + 10_000 })).toBe('live');
    expect(at({ now: base.now + 60_000 })).toBe('live'); // exactly two resync periods
  });

  it('turns "stale" when connected but the safety re-sync keeps failing', () => {
    expect(at({ now: base.now + 60_001 })).toBe('stale');
  });

  it('is "polling" (warning) when the live connection is down but polling keeps data recent', () => {
    expect(at({ connection: 'disconnected', now: base.now + 4_000 })).toBe('polling');
    expect(at({ connection: 'unavailable', now: base.now + 15_000 })).toBe('polling');
  });

  it('turns "stale" (alert) when not live and polling has failed for three intervals', () => {
    expect(at({ connection: 'disconnected', now: base.now + 15_001 })).toBe('stale');
  });

  it('shows "connecting" on first load, and stale if connecting never completes', () => {
    expect(at({ connection: 'connecting', now: base.now + 1_000 })).toBe('connecting');
    expect(at({ connection: 'connecting', now: base.now + 16_000 })).toBe('stale');
  });
});

describe('formatting', () => {
  it('relativeAge', () => {
    expect(relativeAge(0)).toBe('just now');
    expect(relativeAge(12_400)).toBe('12 s ago');
    expect(relativeAge(185_000)).toBe('3 min ago');
    expect(relativeAge(3_900_000)).toBe('1 h 5 min ago');
  });

  it('formatDuration', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(42)).toBe('42 s');
    expect(formatDuration(250)).toBe('4 min 10 s');
    expect(formatDuration(600)).toBe('10 min');
    expect(formatDuration(3_900)).toBe('1 h 5 min');
  });
});
