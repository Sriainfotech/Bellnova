import { describe, expect, it, vi } from 'vitest';
import { createTokenStore } from '@/auth/token-store';
import { createApiClient } from './client';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(responses: Response[], refreshResult: 'ok' | 'ended' = 'ok') {
  const seen: { auth: string | null }[] = [];
  const fetchImpl = vi.fn(async (request: Request) => {
    seen.push({ auth: request.headers.get('authorization') });
    const next = responses.shift();
    if (!next) throw new Error('unexpected extra request');
    return next;
  });
  const refreshFetch = vi
    .fn()
    .mockResolvedValue(
      refreshResult === 'ok'
        ? json({ accessToken: 'renewed', expiresInSeconds: 300 })
        : new Response('{}', { status: 401 }),
    );
  const tokens = createTokenStore({ fetchImpl: refreshFetch });
  tokens.set({ accessToken: 'first', expiresInSeconds: 300 });
  const onSessionEnded = vi.fn();
  const api = createApiClient({ baseUrl: 'http://api.test', tokens, onSessionEnded, fetchImpl });
  return { api, seen, refreshFetch, onSessionEnded, fetchImpl };
}

const me = {
  id: 'u1',
  phone: '+919999900001',
  displayName: null,
  memberships: [],
  platformPermissions: [],
};

describe('api client', () => {
  it('sends the bearer token', async () => {
    const { api, seen } = setup([json(me)]);
    const { data } = await api.GET('/api/v1/users/me');
    expect(data?.id).toBe('u1');
    expect(seen[0]?.auth).toBe('Bearer first');
  });

  it('renews the session once on 401 and retries with the new token', async () => {
    const { api, seen, refreshFetch } = setup([
      json({ statusCode: 401, error: 'UNAUTHORIZED', message: 'expired' }, 401),
      json(me),
    ]);
    const { data, response } = await api.GET('/api/v1/users/me');
    expect(response.status).toBe(200);
    expect(data?.id).toBe('u1');
    expect(refreshFetch).toHaveBeenCalledTimes(1);
    expect(seen.map((s) => s.auth)).toEqual(['Bearer first', 'Bearer renewed']);
  });

  it('reports an ended session when renewal fails', async () => {
    const { api, onSessionEnded } = setup(
      [json({ statusCode: 401, error: 'UNAUTHORIZED', message: 'expired' }, 401)],
      'ended',
    );
    const { response } = await api.GET('/api/v1/users/me');
    expect(response.status).toBe(401);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('returns a 403 untouched: no renewal, no retry, no sign-out', async () => {
    const { api, refreshFetch, onSessionEnded, fetchImpl } = setup([
      json({ statusCode: 403, error: 'FORBIDDEN', message: 'Forbidden' }, 403),
    ]);
    const { error, response } = await api.GET('/api/v1/users/me');
    expect(response.status).toBe(403);
    expect(error).toMatchObject({ error: 'FORBIDDEN' });
    expect(refreshFetch).not.toHaveBeenCalled();
    expect(onSessionEnded).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  describe('state changes and the 401 retry', () => {
    const expired = () => json({ statusCode: 401, error: 'UNAUTHORIZED', message: 'expired' }, 401);
    const offerPath = '/api/v1/dispatch/bookings/{bookingId}/retry-search' as const;
    const bookingId = '11111111-1111-4111-8111-111111111111';

    it('repeats a state change after renewing the session ONLY when it carries an Idempotency-Key', async () => {
      const { api, seen, refreshFetch } = setup([
        expired(),
        json({ offered: true, offerId: 'o1' }),
      ]);
      const { response } = await api.POST(offerPath, {
        params: { path: { bookingId }, header: { 'Idempotency-Key': 'key-for-this-intent' } },
      });
      expect(response.status).toBe(200);
      expect(refreshFetch).toHaveBeenCalledTimes(1);
      expect(seen.map((s) => s.auth)).toEqual(['Bearer first', 'Bearer renewed']);
    });

    it('never repeats a state change that has NO Idempotency-Key: it renews the session and says so', async () => {
      const { api, seen, refreshFetch, fetchImpl } = setup([expired()]);
      const { error, response } = await api.POST(offerPath, { params: { path: { bookingId } } });
      expect(response.status).toBe(401);
      expect(error).toMatchObject({ error: 'SESSION_RENEWED' });
      expect(refreshFetch).toHaveBeenCalledTimes(1); // the next attempt will work
      expect(fetchImpl).toHaveBeenCalledTimes(1); // but the action was NOT sent a second time
      expect(seen).toHaveLength(1);
    });
  });
});
