import { HealthIndicatorService } from '@nestjs/terminus';
import type Redis from 'ioredis';
import { RedisHealthIndicator } from './redis.health';

describe('RedisHealthIndicator', () => {
  const create = (ping: () => Promise<string>) =>
    new RedisHealthIndicator({ ping } as unknown as Redis, new HealthIndicatorService());

  it('reports up when Redis answers PONG', async () => {
    const result = await create(() => Promise.resolve('PONG')).pingCheck('redis');
    expect(result).toEqual({ redis: { status: 'up' } });
  });

  it('reports down when the ping fails', async () => {
    const result = await create(() => Promise.reject(new Error('Connection is closed.'))).pingCheck(
      'redis',
    );
    expect(result).toEqual({ redis: { status: 'down', message: 'Connection is closed.' } });
  });

  it('reports down on an unexpected reply', async () => {
    const result = await create(() => Promise.resolve('NOPE')).pingCheck('redis');
    expect(result.redis.status).toBe('down');
  });

  it('reports down when the ping exceeds the timeout', async () => {
    const result = await create(() => new Promise<string>(() => undefined)).pingCheck('redis', 20);
    expect(result).toEqual({ redis: { status: 'down', message: 'timeout' } });
  });
});
