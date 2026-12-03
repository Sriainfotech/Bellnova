import { describe, expect, it, vi } from 'vitest';
import { createTokenStore } from './token-store';

function grantResponse(token: string, expiresInSeconds = 300) {
  return new Response(JSON.stringify({ accessToken: token, expiresInSeconds }), { status: 200 });
}

describe('token store', () => {
  it('returns a stored token without calling the server while it is still valid', async () => {
    const fetchImpl = vi.fn();
    const store = createTokenStore({ fetchImpl });
    store.set({ accessToken: 'a1', expiresInSeconds: 300 });
    expect(await store.get()).toBe('a1');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('renews a token that is about to expire', async () => {
    let now = 0;
    const fetchImpl = vi.fn().mockResolvedValue(grantResponse('a2'));
    const store = createTokenStore({ fetchImpl, now: () => now, skewSeconds: 30 });
    store.set({ accessToken: 'a1', expiresInSeconds: 60 });
    now = 40_000; // 20 s left, inside the 30 s skew
    expect(await store.get()).toBe('a2');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('sends only one refresh when several requests need one at the same time', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(grantResponse('fresh'));
    const store = createTokenStore({ fetchImpl });
    const results = await Promise.all([store.get(), store.get(), store.get()]);
    expect(results).toEqual(['fresh', 'fresh', 'fresh']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not refresh again when someone already renewed the token it saw as stale', async () => {
    const fetchImpl = vi.fn();
    const store = createTokenStore({ fetchImpl });
    store.set({ accessToken: 'newer', expiresInSeconds: 300 });
    expect(await store.refresh('older')).toBe('newer');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('forgets the token and reports an ended session when the server says 401', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 401 }));
    const store = createTokenStore({ fetchImpl });
    store.set({ accessToken: 'a1', expiresInSeconds: 1 });
    expect(await store.refresh()).toBeNull();
    expect(store.peek()).toBeNull();
  });

  it('keeps the token on a network failure (offline is not a sign-out)', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('network down'));
    const store = createTokenStore({ fetchImpl });
    store.set({ accessToken: 'a1', expiresInSeconds: 300 });
    expect(await store.refresh()).toBeNull();
    expect(store.peek()).toBe('a1');
  });

  it('runs refreshes inside the provided lock (cross-tab safety)', async () => {
    const order: string[] = [];
    const withLock = async <T>(run: () => Promise<T>) => {
      order.push('lock');
      const value = await run();
      order.push('unlock');
      return value;
    };
    const fetchImpl = vi.fn().mockImplementation(async () => {
      order.push('fetch');
      return grantResponse('x');
    });
    const store = createTokenStore({ fetchImpl, withLock });
    await store.refresh();
    expect(order).toEqual(['lock', 'fetch', 'unlock']);
  });
});
