import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from './freshness';
import type { FeedEvent, LiveFeed } from './live-feed';
import { LiveProvider } from './live-provider';
import { useLiveData } from './use-live-data';

/** A feed the tests control by hand: no sockets involved. */
function fakeFeed(initial: Connection = 'live') {
  let connection = initial;
  const connectionListeners = new Set<(c: Connection) => void>();
  const eventListeners = new Set<(e: FeedEvent) => void>();
  const feed = {
    start: vi.fn(),
    stop: vi.fn(),
    getConnection: () => connection,
    onConnection: (l: (c: Connection) => void) => {
      connectionListeners.add(l);
      return () => void connectionListeners.delete(l);
    },
    onEvent: (l: (e: FeedEvent) => void) => {
      eventListeners.add(l);
      return () => void eventListeners.delete(l);
    },
  } as unknown as LiveFeed;
  return {
    feed,
    setConnection(next: Connection) {
      connection = next;
      connectionListeners.forEach((l) => l(next));
    },
    emit(event: FeedEvent) {
      eventListeners.forEach((l) => l(event));
    },
  };
}

const statusEvent = (bookingId = 'b1'): FeedEvent => ({
  name: 'booking.status',
  payload: {
    bookingId,
    reference: 'BN1',
    status: 'SEARCHING',
    displayStatus: 'SEARCHING',
    at: '2026-12-01T10:00:00.000Z',
  },
});

const isStatus = (e: FeedEvent) => e.name === 'booking.status';

function Probe({ load }: { load: () => Promise<number> }) {
  const live = useLiveData({ load, isRelevant: isStatus, pollMs: 5_000, liveResyncMs: 30_000 });
  return (
    <div>
      <span data-testid="data">{live.data ?? 'none'}</span>
      <span data-testid="state">{live.state}</span>
      <span data-testid="text">{live.updatedText}</span>
      <span data-testid="error">{live.error ? 'error' : 'ok'}</span>
    </div>
  );
}

const flush = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const text = (id: string) => screen.getByTestId(id).textContent;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useLiveData', () => {
  it('reads once on mount and is "live" while connected', async () => {
    const harness = fakeFeed('live');
    const load = vi.fn().mockResolvedValue(1);
    render(
      <LiveProvider feed={harness.feed}>
        <Probe load={load} />
      </LiveProvider>,
    );
    await flush(10);
    expect(load).toHaveBeenCalledTimes(1);
    expect(text('data')).toBe('1');
    expect(text('state')).toBe('live');
  });

  it('a relevant event re-reads quickly; a burst of events is one read', async () => {
    const harness = fakeFeed('live');
    let value = 1;
    const load = vi.fn(() => Promise.resolve(value));
    render(
      <LiveProvider feed={harness.feed}>
        <Probe load={load} />
      </LiveProvider>,
    );
    await flush(10);
    value = 2;
    act(() => {
      harness.emit(statusEvent());
      harness.emit(statusEvent());
      harness.emit(statusEvent());
    });
    await flush(400);
    expect(text('data')).toBe('2');
    expect(load).toHaveBeenCalledTimes(2); // mount + one for the whole burst
  });

  it('ignores events it does not care about', async () => {
    const harness = fakeFeed('live');
    const load = vi.fn().mockResolvedValue(1);
    render(
      <LiveProvider feed={harness.feed}>
        <Probe load={load} />
      </LiveProvider>,
    );
    await flush(10);
    act(() => {
      harness.emit({
        name: 'vehicle.position',
        payload: {
          vehicleId: 'v',
          organizationId: 'o',
          availability: 'ONLINE',
          lat: 1,
          lng: 2,
          at: '2026-12-01T10:00:00.000Z',
        },
      });
    });
    await flush(500);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('when the live connection drops it polls, and says live updates are paused', async () => {
    const harness = fakeFeed('live');
    let value = 1;
    const load = vi.fn(() => Promise.resolve(value));
    render(
      <LiveProvider feed={harness.feed}>
        <Probe load={load} />
      </LiveProvider>,
    );
    await flush(10);
    act(() => harness.setConnection('disconnected'));
    value = 7;
    await flush(5_100);
    expect(text('state')).toBe('polling');
    expect(text('data')).toBe('7'); // the poll picked up a change that no event announced
    await flush(5_000);
    expect(load.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('never shows stale data as current: when polling also fails it becomes "stale" and keeps the old data visibly out of date', async () => {
    const harness = fakeFeed('live');
    const load = vi.fn().mockResolvedValueOnce(1).mockRejectedValue(new TypeError('offline'));
    render(
      <LiveProvider feed={harness.feed}>
        <Probe load={load} />
      </LiveProvider>,
    );
    await flush(10);
    act(() => harness.setConnection('disconnected'));
    await flush(5_100);
    expect(text('state')).toBe('polling'); // last good read is still recent
    await flush(11_000);
    expect(text('state')).toBe('stale');
    expect(text('data')).toBe('1'); // old data is kept, but it is labelled as out of date
    expect(text('text')).toMatch(/^Last updated /); // never "Updated just now"
    expect(text('error')).toBe('error');
  });

  it('re-reads immediately when the connection returns, and recovers to "live"', async () => {
    const harness = fakeFeed('live');
    let value = 1;
    const load = vi.fn(() => Promise.resolve(value));
    render(
      <LiveProvider feed={harness.feed}>
        <Probe load={load} />
      </LiveProvider>,
    );
    await flush(10);
    act(() => harness.setConnection('disconnected'));
    await flush(1_000);
    value = 9;
    const callsBefore = load.mock.calls.length;
    act(() => harness.setConnection('live'));
    await flush(50);
    expect(load.mock.calls.length).toBe(callsBefore + 1);
    expect(text('data')).toBe('9');
    expect(text('state')).toBe('live');
  });

  it('a failed read keeps the last good data and does not make it look fresh', async () => {
    const harness = fakeFeed('live');
    const load = vi
      .fn()
      .mockResolvedValueOnce(5)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(6);
    render(
      <LiveProvider feed={harness.feed}>
        <Probe load={load} />
      </LiveProvider>,
    );
    await flush(10);
    act(() => harness.emit(statusEvent()));
    await flush(400);
    expect(text('data')).toBe('5');
    expect(text('error')).toBe('error');
    act(() => harness.emit(statusEvent()));
    await flush(400);
    expect(text('data')).toBe('6');
    expect(text('error')).toBe('ok');
  });
});
