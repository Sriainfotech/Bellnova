import { Global, Inject, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { AppConfigService } from '../config/config.helpers';
import { REDIS_CLIENT } from './redis.constants';

/**
 * Provides a single shared Redis connection.
 *
 * Intended uses (see docs/architecture/TECHNOLOGY_DECISIONS.md):
 *   - caching of read-heavy, reconstructable data
 *   - rate limiting and OTP attempt counters
 *   - short-lived real-time state (e.g. latest GPS position, presence)
 *   - asynchronous job queues
 *
 * Redis is NOT a durable source of truth. Bookings, dispatch decisions,
 * payments, settlements and audit records are always persisted in PostgreSQL.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): Redis => {
        const logger = new Logger('Redis');
        const client = new Redis({
          host: config.get('REDIS_HOST', { infer: true }),
          port: config.get('REDIS_PORT', { infer: true }),
          password: config.get('REDIS_PASSWORD', { infer: true }),
          db: config.get('REDIS_DB', { infer: true }),
          tls: config.get('REDIS_TLS', { infer: true }) ? {} : undefined,
          connectionName: 'bellnova-backend',
          connectTimeout: 5000,
          // Fail fast while disconnected instead of queueing commands forever.
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
          retryStrategy: (attempt) => Math.min(attempt * 500, 5000),
        });
        client.on('error', (error: Error) => {
          // Message only: ioredis errors never contain the password, but the
          // full object can include connection options.
          logger.warn(`Redis connection error: ${error.message}`);
        });
        client.on('ready', () => logger.log('Redis connection ready'));
        return client;
      },
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.client.status === 'end') return;
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}
