import {
  type INestApplicationContext,
  Inject,
  Injectable,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type Redis from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { type AppConfigService, parseCorsOrigins } from '../../config/config.helpers';
import { REDIS_CLIENT } from '../../redis/redis.constants';

/**
 * Dedicated publish/subscribe Redis connections for the Socket.IO Redis
 * adapter (a subscribed connection cannot run other commands).
 */
@Injectable()
export class RealtimeRedisClients implements OnApplicationShutdown {
  readonly pub: Redis;
  readonly sub: Redis;

  constructor(@Inject(REDIS_CLIENT) redis: Redis) {
    this.pub = redis.duplicate({ enableOfflineQueue: true, lazyConnect: true });
    this.sub = redis.duplicate({ enableOfflineQueue: true, lazyConnect: true });
  }

  async onApplicationShutdown(): Promise<void> {
    for (const client of [this.pub, this.sub]) {
      if (client.status === 'end' || client.status === 'wait') continue;
      await client.quit().catch(() => client.disconnect());
    }
  }
}

/** Socket.IO adapter with configured CORS and (optionally) the Redis adapter. */
export class BellnovaIoAdapter extends IoAdapter {
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;

  constructor(
    app: INestApplicationContext,
    private readonly corsOrigins: string[],
  ) {
    super(app);
  }

  async useRedis(clients: RealtimeRedisClients): Promise<void> {
    await Promise.all([clients.pub.connect(), clients.sub.connect()]);
    this.adapterConstructor = createAdapter(clients.pub, clients.sub);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, {
      ...options,
      // Native mobile apps do not need CORS; browsers only from the allow-list.
      cors:
        this.corsOrigins.length > 0 ? { origin: this.corsOrigins, credentials: true } : undefined,
    }) as Server;
    if (this.adapterConstructor) server.adapter(this.adapterConstructor);
    return server;
  }
}

/** Installs the WebSocket adapter. Call before `app.init()` / `app.listen()`. */
export async function configureRealtime(
  app: INestApplicationContext & { useWebSocketAdapter(a: IoAdapter): unknown },
): Promise<void> {
  const config = app.get<AppConfigService>(ConfigService);
  const adapter = new BellnovaIoAdapter(
    app,
    parseCorsOrigins(config.get('CORS_ORIGINS', { infer: true })),
  );
  if (config.get('REALTIME_REDIS_ADAPTER', { infer: true })) {
    await adapter.useRedis(app.get(RealtimeRedisClients));
  }
  app.useWebSocketAdapter(adapter);
}
