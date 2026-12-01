import { describe, expect, it } from 'vitest';
import { checkCoverage, findCalls } from '../../scripts/api-coverage.mjs';

const spec = {
  paths: {
    '/api/v1/typed': {
      get: {
        responses: { '200': { content: { 'application/json': { schema: { type: 'object' } } } } },
      },
    },
    '/api/v1/untyped': { get: { responses: { '200': { description: 'ok' } } } },
    '/api/v1/gone': { post: { responses: { '204': { description: 'no content' } } } },
  },
};

describe('API response-schema coverage check', () => {
  it('finds the endpoints the app calls', () => {
    const calls = findCalls(`
      api.GET('/api/v1/typed');
      await api.POST("/api/v1/gone", { body: {} });
      api.GET(\`/api/v1/bookings/{bookingId}\`, { params: {} });
      somethingElse.get('/not-api');
    `);
    expect(calls).toEqual([
      { method: 'get', path: '/api/v1/typed' },
      { method: 'post', path: '/api/v1/gone' },
      { method: 'get', path: '/api/v1/bookings/{bookingId}' },
    ]);
  });

  it('accepts operations with a JSON response schema or 204 No Content', () => {
    expect(
      checkCoverage(spec, [
        { method: 'get', path: '/api/v1/typed' },
        { method: 'post', path: '/api/v1/gone' },
      ]),
    ).toEqual([]);
  });

  it('fails an endpoint that has no response schema', () => {
    const problems = checkCoverage(spec, [{ method: 'get', path: '/api/v1/untyped' }]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/no 2xx response schema/);
  });

  it('fails an endpoint that is not in the contract at all', () => {
    expect(checkCoverage(spec, [{ method: 'get', path: '/api/v1/missing' }])[0]).toMatch(
      /not in the OpenAPI contract/,
    );
  });
});
