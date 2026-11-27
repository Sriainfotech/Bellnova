import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { RequestContextStore } from './request-context';

export const CORRELATION_ID_HEADER = 'x-correlation-id';

/**
 * Accept a caller-supplied correlation ID only if it is short and made of safe
 * characters. Anything else is replaced, which prevents log injection and
 * unbounded header values from flowing into logs and audit records.
 */
const SAFE_CORRELATION_ID = /^[A-Za-z0-9._-]{8,128}$/;

export function resolveCorrelationId(headerValue: string | string[] | undefined): string {
  const candidate = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (candidate && SAFE_CORRELATION_ID.test(candidate)) {
    return candidate;
  }
  return randomUUID();
}

/**
 * Assigns a correlation ID to every request, exposes it in the response
 * header, and makes it available to downstream code via RequestContextStore.
 */
@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const correlationId = resolveCorrelationId(req.headers[CORRELATION_ID_HEADER]);
    req.headers[CORRELATION_ID_HEADER] = correlationId;
    res.setHeader(CORRELATION_ID_HEADER, correlationId);
    RequestContextStore.run({ correlationId }, () => next());
  }
}
