import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MIGRATIONS } from './migrations';

describe('migration registry', () => {
  const migrationFiles = readdirSync(join(__dirname, 'migrations')).filter((file) =>
    /^\d{13}-.+\.ts$/.test(file),
  );

  it('registers every migration file exactly once', () => {
    const registered = (MIGRATIONS as { name: string }[]).map((migration) => migration.name);

    for (const file of migrationFiles) {
      const [timestamp, rest] = file.replace(/\.ts$/, '').split(/-(.+)/);
      expect(registered).toContain(`${rest}${timestamp}`);
    }
    expect(new Set(registered).size).toBe(registered.length);
    expect(registered).toHaveLength(migrationFiles.length);
  });

  it('keeps migrations in timestamp order', () => {
    const timestamps = (MIGRATIONS as { name: string }[]).map((m) => Number(m.name.slice(-13)));
    expect([...timestamps].sort((a, b) => a - b)).toEqual(timestamps);
  });
});
