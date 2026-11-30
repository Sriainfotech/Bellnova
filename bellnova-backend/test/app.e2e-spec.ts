import { Body, Controller, type INestApplication, Post } from '@nestjs/common';
import { IsInt, IsString, Max, Min } from 'class-validator';
import request from 'supertest';
import type { App } from 'supertest/types';
import { Public } from '../src/modules/access-control/access.decorators';
import { createTestApp } from './create-test-app';

/** Test-only endpoint used to verify the global validation pipeline. */
class EchoDto {
  @IsString()
  name!: string;

  @IsInt()
  @Min(1)
  @Max(10)
  count!: number;
}

@Controller('e2e-echo')
@Public()
class EchoController {
  @Post()
  echo(@Body() body: EchoDto): EchoDto {
    return body;
  }
}

describe('Application (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp([EchoController]);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('health', () => {
    it('GET /api/health/live returns ok without checking dependencies', async () => {
      const res = await request(app.getHttpServer()).get('/api/health/live').expect(200);
      expect(res.body).toEqual({ status: 'ok' });
    });

    it('GET /api/health/ready reports PostgreSQL, Redis and object storage as up', async () => {
      const res = await request(app.getHttpServer()).get('/api/health/ready').expect(200);
      expect(res.body.status).toBe('ok');
      expect(res.body.details).toEqual({
        database: { status: 'up' },
        redis: { status: 'up' },
        storage: { status: 'up' },
      });
    });
  });

  describe('correlation IDs', () => {
    it('generates a correlation ID when none is supplied', async () => {
      const res = await request(app.getHttpServer()).get('/api/health/live');
      expect(res.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('echoes a valid caller-supplied correlation ID', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/health/live')
        .set('x-correlation-id', 'e2e-test-0001');
      expect(res.headers['x-correlation-id']).toBe('e2e-test-0001');
    });

    it('replaces an unsafe correlation ID', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/health/live')
        .set('x-correlation-id', '<script>x</script>');
      expect(res.headers['x-correlation-id']).not.toContain('<');
    });
  });

  describe('API versioning and errors', () => {
    it('serves versioned routes under /api/v1', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/e2e-echo')
        .send({ name: 'ok', count: 2 })
        .expect(201)
        .expect({ name: 'ok', count: 2 });
    });

    it('returns a structured 404 without leaking the query string', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/does-not-exist?otp=123456')
        .set('x-correlation-id', 'e2e-test-0404')
        .expect(404);

      expect(res.body).toMatchObject({
        statusCode: 404,
        error: 'NOT_FOUND',
        correlationId: 'e2e-test-0404',
        path: '/api/v1/does-not-exist',
      });
      expect(JSON.stringify(res.body)).not.toContain('123456');
    });

    it('rejects invalid input with field-level details', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/e2e-echo')
        .send({ name: 42, count: 99 })
        .expect(400);

      expect(res.body.error).toBe('BAD_REQUEST');
      expect(res.body.message).toBe('Request validation failed');
      expect(res.body.details).toEqual(
        expect.arrayContaining(['name must be a string', 'count must not be greater than 10']),
      );
    });

    it('rejects properties that are not part of the DTO', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/e2e-echo')
        .send({ name: 'ok', count: 1, organisationId: 'someone-elses-org' })
        .expect(400);

      expect(res.body.details).toContain('property organisationId should not exist');
    });
  });

  describe('security headers', () => {
    it('sets helmet headers and hides the framework', async () => {
      const res = await request(app.getHttpServer()).get('/api/health/live');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });

  describe('OpenAPI', () => {
    it('publishes the OpenAPI document in the test environment', async () => {
      const res = await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(200);
      expect(res.body.info.title).toBe('Bellnova Platform API');
      expect(Object.keys(res.body.paths)).toEqual(
        expect.arrayContaining(['/api/health/live', '/api/health/ready']),
      );
    });
  });
});
