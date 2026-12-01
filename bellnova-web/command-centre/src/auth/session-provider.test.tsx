import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tokenStore as store } from './token-store';

// The provider uses the app-wide token store; replace it with one this test can drive (no other tabs).
vi.mock('./token-store', async (importOriginal) => {
  const original = await importOriginal<typeof import('./token-store')>();
  return {
    ...original,
    tokenStore: original.createTokenStore({ channel: null, withLock: (run) => run() }),
  };
});

import { SessionProvider, useSession } from './session-provider';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const meWith = (platformPermissions: string[]) => ({
  id: 'u1',
  phone: '+919999900001',
  displayName: 'Demo',
  memberships: [],
  platformPermissions,
});

function Probe() {
  const { state, can } = useSession();
  return (
    <div>
      <span data-testid="status">{state.status}</span>
      <span data-testid="audit">{can('platform.audit.read') ? 'yes' : 'no'}</span>
    </div>
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('SessionProvider', () => {
  it('re-reads my permissions after every token renewal, so changes show up mid-session', async () => {
    let permissions = ['platform.dispatch.read'];
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/session/refresh'))
        return json({ accessToken: 'at', expiresInSeconds: 300 });
      if (url.endsWith('/api/v1/users/me')) return json(meWith(permissions));
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal('fetch', fetchFn);

    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));
    expect(screen.getByTestId('audit')).toHaveTextContent('no');
    const meCalls = () =>
      fetchFn.mock.calls.filter(([input]) =>
        (input instanceof Request ? input.url : String(input)).endsWith('/users/me'),
      ).length;
    expect(meCalls()).toBe(1);

    // An administrator grants audit access while the session is open; the next renewal picks it up.
    permissions = ['platform.dispatch.read', 'platform.audit.read'];
    await store.refresh();
    await waitFor(() => expect(screen.getByTestId('audit')).toHaveTextContent('yes'));
    expect(meCalls()).toBe(2);
  });

  it('shows signed-out when the session ends (here or in another tab)', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/session/refresh'))
        return json({ accessToken: 'at', expiresInSeconds: 300 });
      return json(meWith(['platform.dispatch.read']));
    });
    vi.stubGlobal('fetch', fetchFn);
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));
    store.clear('expired');
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous'));
  });
});
