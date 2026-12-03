import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { CORRELATION_ID_HEADER } from '../request-context/correlation-id.middleware';
import { RequestContextStore } from '../request-context/request-context';
import { ErrorResponse } from './error-response';

/** Maps HTTP status codes to stable error codes clients can rely on. */
const ERROR_CODES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.METHOD_NOT_ALLOWED]: 'METHOD_NOT_ALLOWED',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 'UNSUPPORTED_MEDIA_TYPE',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'UNPROCESSABLE_ENTITY',
  [HttpStatus.LOCKED]: 'LOCKED',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

/**
 * Nest's route-not-found message ("Cannot GET /path?query") echoes the full
 * URL. Query strings can carry OTPs or tokens, so they are removed.
 */
const stripQueryString = (message: string): string =>
  /^Cannot [A-Z]+ /.test(message) ? message.split('?')[0] : message;

const errorCodeFor = (status: number): string =>
  ERROR_CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');

/**
 * Converts every thrown error into the standard ErrorResponse shape.
 *
 * - Client errors (4xx) keep their message so callers can fix the request.
 * - Deliberate server-side HttpExceptions other than 500 (e.g. 503 from a
 *   failed readiness check) keep their curated message.
 * - 500s and unknown (non-HttpException) errors return a generic message; the
 *   real error and stack trace are logged server-side with the correlation ID
 *   and never sent to the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const correlationId =
      RequestContextStore.getCorrelationId() ??
      (request.headers[CORRELATION_ID_HEADER] as string | undefined) ??
      randomUUID();

    const body = this.buildBody(exception, correlationId, request);

    if (body.statusCode >= 500) {
      const stack = exception instanceof Error ? exception.stack : undefined;
      const reason = exception instanceof Error ? exception.message : String(exception);
      this.logger.error(`Unhandled error [${correlationId}]: ${reason}`, stack);
    }

    if (!response.headersSent) {
      response.setHeader(CORRELATION_ID_HEADER, correlationId);
      response.status(body.statusCode).json(body);
    }
  }

  private buildBody(exception: unknown, correlationId: string, request: Request): ErrorResponse {
    const base = {
      correlationId,
      timestamp: new Date().toISOString(),
      path: request.originalUrl?.split('?')[0] ?? request.url,
    };

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const { message, details } = this.extractMessage(exception, statusCode);
      return { statusCode, error: errorCodeFor(statusCode), message, details, ...base };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: errorCodeFor(HttpStatus.INTERNAL_SERVER_ERROR),
      message: 'An unexpected error occurred',
      ...base,
    };
  }

  private extractMessage(
    exception: HttpException,
    statusCode: number,
  ): { message: string; details?: string[] } {
    if (statusCode === (HttpStatus.INTERNAL_SERVER_ERROR as number)) {
      return { message: 'An unexpected error occurred' };
    }

    const payload = exception.getResponse();
    if (typeof payload === 'string') {
      return { message: stripQueryString(payload) };
    }

    const { message: raw, details } = payload as { message?: unknown; details?: unknown };
    if (Array.isArray(raw)) {
      // ValidationPipe returns an array of field messages.
      return { message: 'Request validation failed', details: raw.map(String) };
    }
    if (typeof raw === 'string') {
      return {
        message: stripQueryString(raw),
        details: Array.isArray(details) ? details.map(String) : undefined,
      };
    }
    return { message: exception.message };
  }
}
