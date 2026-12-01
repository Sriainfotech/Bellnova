import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveFeed, type FeedEvent, type SocketLike } from './live-feed';

function fakeSocket() {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const socket = {
    on: vi.fn((name: string, handler: (...args: unknown[]) => void) => {
      handlers.set(name, handler);
      return socket;
    }),
    emit: vi.fn(),
    disconnect: vi.fn(),
    connect: vi.fn(),
  };
  return { socket: socket as unknown as SocketLike & typeof socket, handlers };
}

function setup(getToken: () => Promise<string | null> = () => Promise.resolve('access-token')) {
  const { socket, handlers } = fakeSocket();
  let options: Record<string, unknown> = {};
  const feed = createLiveFeed({
    url: 'http://api.test/realtime',
    getToken,
    random: () => 0.5,
    ioFactory: (_url, opts) => {
      options = opts;
      return socket;
    },
  });
  feed.start();
  return { feed, socket, handlers, options: () => options };
}

describe('live feed', () => {
  it('uses a WebSocket-only connection that presents a current token on every (re)connect', async () => {
    const { options } = setup();
    expect(options().transports).toEqual(['websocket']);
    const token = await new Promise((resolve) =>
      (options().auth as (cb: (d: unknown) => void) => void)(resolve),
    );
    expect(token).toEqual({ token: 'access-token' });
  });

  it('is "live" only after the backend accepts the dispatch subscription', () => {
    const { feed, socket, handlers } = setup();
    expect(feed.getConnection()).toBe('connecting');
    handlers.get('ready')?.();
    expect(socket.emit).toHaveBeenCalledWith(
      'subscribe',
      { channel: 'dispatch' },
      expect.any(Function),
    );
    expect(feed.getConnection()).toBe('connecting'); // ready, not yet subscribed
    const ack = socket.emit.mock.calls[0]?.[2] as (a: unknown) => void;
    ack({ ok: true, room: 'dispatch' });
    expect(feed.getConnection()).toBe('live');
  });

  it('does not subscribe when the socket merely connects: it waits for the ready signal', () => {
    const { feed, socket, handlers } = setup();
    handlers.get('connect')?.();
    expect(socket.emit).not.toHaveBeenCalled();
    expect(feed.getConnection()).toBe('connecting');
    handlers.get('ready')?.();
    expect(socket.emit).toHaveBeenCalledTimes(1);
  });

  it('reports "unavailable" when the backend refuses the subscription (no permission)', () => {
    const { feed, socket, handlers } = setup();
    handlers.get('ready')?.();
    (socket.emit.mock.calls[0]?.[2] as (a: unknown) => void)({ ok: false, error: 'Forbidden' });
    expect(feed.getConnection()).toBe('unavailable');
  });

  it('reports "disconnected" on disconnect and on connection errors, and notifies listeners', () => {
    const { feed, socket, handlers } = setup();
    const seen: string[] = [];
    feed.onConnection((c) => seen.push(c));
    handlers.get('ready')?.();
    (socket.emit.mock.calls[0]?.[2] as (a: unknown) => void)({ ok: true, room: 'dispatch' });
    handlers.get('disconnect')?.();
    handlers.get('connect_error')?.(); // already disconnected: no duplicate notification
    expect(seen).toEqual(['live', 'disconnected']);
  });

  it('passes backend events to listeners', () => {
    const { feed, handlers } = setup();
    const events: FeedEvent[] = [];
    const off = feed.onEvent((e) => events.push(e));
    const payload = {
      bookingId: 'b1',
      reference: 'BN1',
      status: 'SEARCHING',
      displayStatus: 'SEARCHING',
      at: '2026-12-01T10:00:00.000Z',
    };
    handlers.get('booking.status')?.(payload);
    off();
    handlers.get('booking.status')?.(payload);
    expect(events).toEqual([{ name: 'booking.status', payload }]);
  });

  it('stop() disconnects and resets to "connecting"', () => {
    const { feed, socket } = setup();
    feed.stop();
    expect(socket.disconnect).toHaveBeenCalled();
    expect(feed.getConnection()).toBe('connecting');
  });

  it('asks for a freshly renewed access token on EVERY connection attempt, never a remembered one', async () => {
    let issued = 0;
    const { options } = setup(() => {
      issued += 1;
      return Promise.resolve(`token-${issued}`);
    });
    const auth = options().auth as (cb: (d: unknown) => void) => void;
    const first = await new Promise((resolve) => auth(resolve));
    const second = await new Promise((resolve) => auth(resolve));
    expect(first).toEqual({ token: 'token-1' });
    expect(second).toEqual({ token: 'token-2' }); // after a renewal the reconnect uses the new token
  });

  describe('when the server ends the connection itself', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('reconnects by itself (Socket.IO does not), after a backoff delay', () => {
      const { feed, socket, handlers } = setup();
      handlers.get('ready')?.();
      (socket.emit.mock.calls[0]?.[2] as (a: unknown) => void)({ ok: true, room: 'dispatch' });
      handlers.get('disconnect')?.('io server disconnect');
      expect(feed.getConnection()).toBe('disconnected');
      expect(socket.connect).not.toHaveBeenCalled();
      vi.advanceTimersByTime(2_500);
      expect(socket.connect).toHaveBeenCalledTimes(1);
    });

    it('backs off further after repeated refusals, and starts over once a connection succeeds', () => {
      const { socket, handlers } = setup();
      handlers.get('disconnect')?.('io server disconnect');
      vi.advanceTimersByTime(2_500);
      handlers.get('disconnect')?.('io server disconnect');
      vi.advanceTimersByTime(2_500); // second refusal waits longer than 2.5 s
      expect(socket.connect).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(5_000);
      expect(socket.connect).toHaveBeenCalledTimes(2);
      handlers.get('ready')?.(); // success: the next refusal starts from the short delay again
      handlers.get('disconnect')?.('io server disconnect');
      vi.advanceTimersByTime(2_500);
      expect(socket.connect).toHaveBeenCalledTimes(3);
    });

    it('does not retry by hand after ordinary network trouble (Socket.IO handles that)', () => {
      const { socket, handlers } = setup();
      handlers.get('disconnect')?.('transport close');
      vi.advanceTimersByTime(60_000);
      expect(socket.connect).not.toHaveBeenCalled();
    });

    it('stop() cancels a pending retry', () => {
      const { feed, socket, handlers } = setup();
      handlers.get('disconnect')?.('io server disconnect');
      feed.stop();
      vi.advanceTimersByTime(60_000);
      expect(socket.connect).not.toHaveBeenCalled();
    });
  });
});
