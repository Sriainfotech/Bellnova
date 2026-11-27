import {
  type ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { RequestContextStore } from '../request-context/request-context';
import { AllExceptionsFilter } from './all-exceptions.filter';
import type { ErrorResponse } from './error-response';

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let loggerError: jest.SpyInstance;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
    loggerError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  const invoke = (exception: unknown, url = '/api/v1/things?token=secret') => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const setHeader = jest.fn();
    const response = { status, setHeader, headersSent: false } as unknown as Response;
    const request = { originalUrl: url, url, headers: {} } as unknown as Request;
    const host = {
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
    } as unknown as ArgumentsHost;

    RequestContextStore.run({ correlationId: 'corr-id-0001' }, () => filter.catch(exception, host));

    return {
      status,
      setHeader,
      body: json.mock.calls[0][0] as ErrorResponse,
    };
  };

  it('returns validation messages as details with a stable error code', () => {
    const { status, body } = invoke(
      new BadRequestException(['phone must be a string', 'name should not be empty']),
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(body).toMatchObject({
      statusCode: 400,
      error: 'BAD_REQUEST',
      message: 'Request validation failed',
      details: ['phone must be a string', 'name should not be empty'],
      correlationId: 'corr-id-0001',
    });
  });

  it('keeps client error messages', () => {
    const { body } = invoke(new ForbiddenException('Not a member of this organisation'));
    expect(body).toMatchObject({
      statusCode: 403,
      error: 'FORBIDDEN',
      message: 'Not a member of this organisation',
    });
  });

  it('never includes the query string in the path', () => {
    const { body } = invoke(new NotFoundException());
    expect(body.path).toBe('/api/v1/things');
  });

  it('removes the query string from route-not-found messages', () => {
    const { body } = invoke(new NotFoundException('Cannot GET /api/v1/x?otp=123456'));
    expect(body.message).toBe('Cannot GET /api/v1/x');
    expect(JSON.stringify(body)).not.toContain('123456');
  });

  it('hides internal error details and logs them server-side', () => {
    const { status, setHeader, body } = invoke(
      new Error('connection to db-prod-01:5432 failed for user admin'),
    );

    expect(status).toHaveBeenCalledWith(500);
    expect(setHeader).toHaveBeenCalledWith('x-correlation-id', 'corr-id-0001');
    expect(body).toMatchObject({
      statusCode: 500,
      error: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    });
    expect(JSON.stringify(body)).not.toContain('db-prod-01');
    expect(body).not.toHaveProperty('stack');
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining('corr-id-0001'),
      expect.any(String),
    );
  });

  it('masks the message of an explicit 500 HttpException', () => {
    const { body } = invoke(new InternalServerErrorException('SQL syntax near "users"'));
    expect(body.message).toBe('An unexpected error occurred');
  });

  it('keeps the curated message and details of a deliberate 503', () => {
    const { body } = invoke(
      new ServiceUnavailableException({
        message: 'Service is not ready',
        details: ['redis: down'],
      }),
    );
    expect(body).toMatchObject({
      statusCode: 503,
      error: 'SERVICE_UNAVAILABLE',
      message: 'Service is not ready',
      details: ['redis: down'],
    });
  });

  it('handles non-Error throwables', () => {
    const { body } = invoke('a string was thrown');
    expect(body.statusCode).toBe(500);
    expect(body.message).toBe('An unexpected error occurred');
  });
});
