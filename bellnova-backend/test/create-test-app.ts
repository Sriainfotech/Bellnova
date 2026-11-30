import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap/configure-app';
import { configureRealtime } from '../src/modules/realtime/realtime.adapter';

/**
 * Boots the real AppModule with the same HTTP pipeline as main.ts and applies
 * all pending migrations to the test database.
 */
export async function createTestApp(
  extraControllers: Type<unknown>[] = [],
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: extraControllers,
  }).compile();

  const app = moduleRef.createNestApplication({ logger: ['error'], rawBody: true });
  try {
    configureApp(app);
    await configureRealtime(app);
    await app.init();
    await app.get(DataSource).runMigrations({ transaction: 'each' });
    return app;
  } catch (error) {
    // Release DB/Redis connections so a failed start fails fast instead of
    // leaving open handles that keep Jest running.
    await app.close().catch(() => undefined);
    throw error;
  }
}
