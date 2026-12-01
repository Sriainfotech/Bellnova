import { describe, expect, it, vi } from 'vitest';
import { createTokenStore, type Channel } from './token-store';

type Message = Parameters<Channel['postMessage']>[0];

/**
 * Two browser tabs that share ONE cookie, ONE lock and ONE broadcast channel, talking to a backend that
 * enforces single-use refresh tokens exactly like the real one (replaying a used token fails).
 */
function twoTabs() {
  let cookie = 'rt-0';
  const used = new Set<string>();
  let issued = 0;
  const backendCalls: string[] = [];

  const refreshEndpoint = vi.fn(async () => {
    const presented = cookie; // the route reads the cookie when the request arrives
    await new Promise((r) => setTimeout(r, 5)); // network time
    backendCalls.push(presented);
    if (used.has(presented)) return new Response('{}', { status: 401 }); // replay: session ended
    used.add(presented);
    issued += 1;
    cookie = `rt-${issued}`;
    return new Response(JSON.stringify({ accessToken: `at-${issued}`, expiresInSeconds: 300 }), {
      status: 200,
    });
  });

  let chain: Promise<unknown> = Promise.resolve();
  const withLock = <T>(run: () => Promise<T>): Promise<T> => {
    const result = chain.then(run);
    chain = result.catch(() => undefined);
    return result;
  };

  const inboxes: Array<(m: Message) => void> = [];
  const channelFor = (index: number): Channel => {
    const listeners: Array<(e: { data: Message }) => void> = [];
    inboxes[index] = (m) => listeners.forEach((l) => l({ data: m }));
    return {
      postMessage: (m) => {
        inboxes.forEach((deliver, i) => {
          if (i !== index) queueMicrotask(() => deliver(m));
        });
      },
      addEventListener: (_t, l) => void listeners.push(l),
      close: () => undefined,
    };
  };

  const tab = (index: number) =>
    createTokenStore({
      fetchImpl: refreshEndpoint as unknown as typeof fetch,
      withLock,
      channel: channelFor(index),
    });

  return { tabA: tab(0), tabB: tab(1), refreshEndpoint, backendCalls };
}

describe('renewal across two tabs', () => {
  it('two tabs that both need a token at the same moment cause one renewal and nobody is signed out', async () => {
    const { tabA, tabB, backendCalls } = twoTabs();
    const [a, b] = await Promise.all([tabA.get(), tabB.get()]);
    expect(a).toBe('at-1');
    expect(b).toBe('at-1');
    expect(backendCalls).toEqual(['rt-0']);
  });

  it('keeps working across many simultaneous renewals without ever replaying a refresh token', async () => {
    const { tabA, tabB, backendCalls } = twoTabs();
    for (let i = 0; i < 5; i++) {
      // Force both tabs to consider their token stale, as if both timers fired together.
      tabA.clear('expired');
      tabB.clear('expired');
      const [a, b] = await Promise.all([tabA.refresh(), tabB.refresh()]);
      expect(a).not.toBeNull();
      expect(b).not.toBeNull();
    }
    expect(new Set(backendCalls).size).toBe(backendCalls.length); // no token presented twice
  });

  it('the other tab learns about a renewal (so it can re-read permissions)', async () => {
    const { tabA, tabB } = twoTabs();
    const renewed = vi.fn();
    tabB.onRenewed(renewed);
    await tabA.get();
    await new Promise((r) => setTimeout(r, 0));
    expect(renewed).toHaveBeenCalledTimes(1);
    expect(tabB.peek()).toBe('at-1'); // and it can use the token without renewing itself
  });

  it('signing out in one tab ends the session in the other tab at once', async () => {
    const { tabA, tabB } = twoTabs();
    await tabA.get();
    await new Promise((r) => setTimeout(r, 0));
    const ended = vi.fn();
    tabB.onEnded(ended);
    tabA.clear('signed_out');
    await new Promise((r) => setTimeout(r, 0));
    expect(ended).toHaveBeenCalledWith('signed_out');
    expect(tabB.peek()).toBeNull();
  });
});
