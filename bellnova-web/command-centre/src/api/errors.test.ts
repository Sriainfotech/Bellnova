import { describe, expect, it } from 'vitest';
import { ApiError, unwrap } from './errors';

describe('unwrap', () => {
  it('returns data on success', () => {
    expect(unwrap({ data: { ok: true }, response: new Response('{}', { status: 200 }) })).toEqual({
      ok: true,
    });
  });

  it('throws an ApiError carrying the backend error code and correlation id', () => {
    const body = {
      statusCode: 403,
      error: 'FORBIDDEN',
      message: 'Forbidden',
      correlationId: 'abc-123',
    };
    let caught: unknown;
    try {
      unwrap({ error: body, response: new Response('{}', { status: 403 }) });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const error = caught as ApiError;
    expect(error.isForbidden).toBe(true);
    expect(error.isUnauthorized).toBe(false);
    expect(error.code).toBe('FORBIDDEN');
    expect(error.correlationId).toBe('abc-123');
  });
});
