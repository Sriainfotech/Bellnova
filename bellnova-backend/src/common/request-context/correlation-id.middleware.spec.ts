import type { NextFunction, Request, Response } from 'express';
import {
  CORRELATION_ID_HEADER,
  CorrelationIdMiddleware,
  resolveCorrelationId,
} from './correlation-id.middleware';
import { RequestContextStore } from './request-context';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('resolveCorrelationId', () => {
  it('generates a UUID when no header is supplied', () => {
    expect(resolveCorrelationId(undefined)).toMatch(UUID_PATTERN);
  });

  it('keeps a well-formed caller-supplied ID', () => {
    expect(resolveCorrelationId('mobile-app.req_0001')).toBe('mobile-app.req_0001');
  });

  it('uses the first value when the header is repeated', () => {
    expect(resolveCorrelationId(['first-id-123', 'second-id-456'])).toBe('first-id-123');
  });

  it.each([
    ['too short', 'abc'],
    ['too long', 'a'.repeat(129)],
    ['HTML injection', '<script>alert(1)</script>'],
    ['log injection (newline)', 'valid-id-123\nFAKE LOG LINE'],
    ['spaces', 'has some spaces'],
  ])('replaces an unsafe value (%s)', (_label, value) => {
    const result = resolveCorrelationId(value);
    expect(result).not.toBe(value);
    expect(result).toMatch(UUID_PATTERN);
  });
});

describe('CorrelationIdMiddleware', () => {
  const run = (headers: Record<string, string>) => {
    const req = { headers: { ...headers } } as unknown as Request;
    const setHeader = jest.fn();
    const res = { setHeader } as unknown as Response;
    let contextId: string | undefined;
    const next: NextFunction = () => {
      contextId = RequestContextStore.getCorrelationId();
    };

    new CorrelationIdMiddleware().use(req, res, next);
    return { req, setHeader, contextId };
  };

  it('sets the response header, request header and request context to the same ID', () => {
    const { req, setHeader, contextId } = run({});

    const id = req.headers[CORRELATION_ID_HEADER] as string;
    expect(id).toMatch(UUID_PATTERN);
    expect(setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, id);
    expect(contextId).toBe(id);
  });

  it('propagates a valid incoming ID', () => {
    const { setHeader, contextId } = run({ [CORRELATION_ID_HEADER]: 'incoming-id-42' });

    expect(setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, 'incoming-id-42');
    expect(contextId).toBe('incoming-id-42');
  });

  it('does not leak the context outside the request', () => {
    run({});
    expect(RequestContextStore.getCorrelationId()).toBeUndefined();
  });
});
