import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { RequestContextStore } from '../request-context/request-context';

/**
 * Logs one line per completed request.
 *
 * Deliberately logs only the method, the path WITHOUT the query string, the
 * status code and the duration. Query strings, headers and bodies may contain
 * OTPs, tokens or patient data and are never logged.
 */
@Injectable()
export class RequestLoggingMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(req: Request, res: Response, next: NextFunction): void {
    const startedAt = process.hrtime.bigint();
    const correlationId = RequestContextStore.getCorrelationId();
    const path = req.originalUrl.split('?')[0];

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const message = `${req.method} ${path} ${res.statusCode} ${durationMs.toFixed(1)}ms [${correlationId ?? '-'}]`;
      if (res.statusCode >= 500) {
        this.logger.error(message);
      } else if (res.statusCode >= 400) {
        this.logger.warn(message);
      } else {
        this.logger.log(message);
      }
    });

    next();
  }
}
