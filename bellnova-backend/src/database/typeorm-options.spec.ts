import { buildTypeOrmOptions } from './typeorm-options';

describe('buildTypeOrmOptions', () => {
  const base = {
    DATABASE_HOST: 'localhost',
    DATABASE_PORT: 5432,
    DATABASE_NAME: 'bellnova',
    DATABASE_USER: 'bellnova',
    DATABASE_PASSWORD: 'secret',
    DATABASE_SSL: false,
    DATABASE_LOGGING: false,
    DATABASE_MIGRATIONS_RUN: false,
  };

  it('never enables schema synchronisation', () => {
    expect(buildTypeOrmOptions(base).synchronize).toBe(false);
  });

  it('uses PostgreSQL with a dedicated migrations table', () => {
    const options = buildTypeOrmOptions(base);
    expect(options.type).toBe('postgres');
    expect(options.migrationsTableName).toBe('schema_migrations');
  });

  it('verifies the server certificate when SSL is enabled', () => {
    const options = buildTypeOrmOptions({ ...base, DATABASE_SSL: true });
    expect(options).toMatchObject({ ssl: { rejectUnauthorized: true } });
  });

  it('only runs migrations automatically when explicitly configured', () => {
    expect(buildTypeOrmOptions(base).migrationsRun).toBe(false);
    expect(buildTypeOrmOptions({ ...base, DATABASE_MIGRATIONS_RUN: true }).migrationsRun).toBe(
      true,
    );
  });
});
