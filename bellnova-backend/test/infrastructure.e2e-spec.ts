import type { INestApplication } from '@nestjs/common';
import type Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { REDIS_CLIENT } from '../src/redis/redis.constants';
import { createTestApp } from './create-test-app';

describe('Infrastructure connectivity (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('PostgreSQL / PostGIS', () => {
    it('connects to the dedicated test database', async () => {
      const [row] = await dataSource.query<{ db: string }[]>('SELECT current_database() AS db');
      expect(row.db).toMatch(/_test$/);
    });

    it('never runs with schema synchronisation enabled', () => {
      expect(dataSource.options.synchronize).toBe(false);
    });

    it('has applied the initial migration', async () => {
      const rows = await dataSource.query<{ name: string }[]>(
        'SELECT name FROM schema_migrations ORDER BY id',
      );
      expect(rows.map((r) => r.name)).toContain('EnableDatabaseExtensions1795737600000');
      expect(await dataSource.showMigrations()).toBe(false); // nothing pending
    });

    it('has the required extensions installed', async () => {
      const rows = await dataSource.query<{ extname: string }[]>(
        'SELECT extname FROM pg_extension',
      );
      expect(rows.map((r) => r.extname)).toEqual(
        expect.arrayContaining(['postgis', 'pgcrypto', 'citext']),
      );
    });

    it('performs geospatial calculations with PostGIS', async () => {
      // Two points in Hyderabad roughly 6 km apart (geography distance in metres).
      const [row] = await dataSource.query<{ metres: number }[]>(
        `SELECT ST_Distance(
           ST_SetSRID(ST_MakePoint(78.4867, 17.3850), 4326)::geography,
           ST_SetSRID(ST_MakePoint(78.4482, 17.4401), 4326)::geography
         ) AS metres`,
      );
      expect(Number(row.metres)).toBeGreaterThan(5000);
      expect(Number(row.metres)).toBeLessThan(8000);
    });

    it('generates UUIDs with pgcrypto', async () => {
      const [row] = await dataSource.query<{ id: string }[]>('SELECT gen_random_uuid() AS id');
      expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('can revert every migration and re-apply them all', async () => {
      const applied = async () =>
        Number(
          (
            await dataSource.query<{ n: string }[]>(
              'SELECT count(*)::text AS n FROM schema_migrations',
            )
          )[0].n,
        );

      while ((await applied()) > 0) {
        await dataSource.undoLastMigration({ transaction: 'each' });
      }
      const afterRevert = await dataSource.query<{ name: string }[]>(
        `SELECT extname AS name FROM pg_extension WHERE extname IN ('postgis','pgcrypto','citext')
         UNION ALL
         SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name <> 'schema_migrations'
            AND table_name NOT IN ('spatial_ref_sys')`,
      );
      expect(afterRevert).toEqual([]);

      await dataSource.runMigrations({ transaction: 'each' });
      expect(await dataSource.showMigrations()).toBe(false);
    });
  });

  describe('Redis', () => {
    it('stores and expires values', async () => {
      const redis = app.get<Redis>(REDIS_CLIENT);
      const key = `e2e:${randomUUID()}`;

      await redis.set(key, 'value', 'EX', 30);
      expect(await redis.get(key)).toBe('value');
      expect(await redis.ttl(key)).toBeGreaterThan(0);

      await redis.del(key);
      expect(await redis.get(key)).toBeNull();
    });
  });
});
