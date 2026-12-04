import { withAdvisoryLock, type LockConnection } from './advisory-lock';

/** A stand-in for the database: one lock table shared by every connection. */
function fakeDatabase() {
  const held = new Set<string>();
  const log: string[] = [];
  const source = {
    createQueryRunner(): LockConnection {
      return {
        query(sql: string, parameters?: unknown[]) {
          const key = String(parameters?.[0]);
          if (sql.includes('pg_try_advisory_lock')) {
            const free = !held.has(key);
            if (free) held.add(key);
            log.push(`try:${key}:${free}`);
            return Promise.resolve([{ locked: free }]);
          }
          held.delete(key);
          log.push(`unlock:${key}`);
          return Promise.resolve([{ unlocked: true }]);
        },
        release() {
          log.push('release');
          return Promise.resolve();
        },
      };
    },
  };
  return { source, held, log };
}

describe('withAdvisoryLock', () => {
  it('runs the work, then unlocks and releases the connection', async () => {
    const db = fakeDatabase();
    const result = await withAdvisoryLock(db.source, 'job:a', () => Promise.resolve(42));
    expect(result).toEqual({ acquired: true, value: 42 });
    expect(db.held.size).toBe(0);
    expect(db.log).toEqual(['try:job:a:true', 'unlock:job:a', 'release']);
  });

  it('runs once when two instances start at the same time', async () => {
    const db = fakeDatabase();
    let runs = 0;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const first = withAdvisoryLock(db.source, 'job:a', async () => {
      runs += 1;
      await gate;
    });
    // The second instance tries while the first still holds the lock.
    await Promise.resolve();
    const second = await withAdvisoryLock(db.source, 'job:a', () => {
      runs += 1;
      return Promise.resolve();
    });
    expect(second).toEqual({ acquired: false });
    open();
    expect(await first).toEqual({ acquired: true, value: undefined });
    expect(runs).toBe(1);
  });

  it('lets a different job run at the same time', async () => {
    const db = fakeDatabase();
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const first = withAdvisoryLock(db.source, 'job:a', () => gate);
    await Promise.resolve();
    const other = await withAdvisoryLock(db.source, 'job:b', () => Promise.resolve('done'));
    expect(other).toEqual({ acquired: true, value: 'done' });
    open();
    await first;
  });

  it('unlocks and releases when the work throws, so the next run can start', async () => {
    const db = fakeDatabase();
    await expect(
      withAdvisoryLock(db.source, 'job:a', () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect(db.held.size).toBe(0);
    expect(db.log.at(-1)).toBe('release');
    expect(await withAdvisoryLock(db.source, 'job:a', () => Promise.resolve(1))).toEqual({
      acquired: true,
      value: 1,
    });
  });

  it('releases the connection without unlocking when it did not get the lock', async () => {
    const db = fakeDatabase();
    db.held.add('job:a');
    expect(await withAdvisoryLock(db.source, 'job:a', () => Promise.resolve(1))).toEqual({
      acquired: false,
    });
    expect(db.log).toEqual(['try:job:a:false', 'release']);
    expect(db.held.has('job:a')).toBe(true);
  });
});
