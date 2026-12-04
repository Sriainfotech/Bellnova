/**
 * A Postgres session-level advisory lock around a piece of work, so a scheduled job runs on one
 * application instance at a time (D-26, ADR-007).
 *
 * The lock lives on one dedicated connection for as long as the work runs, and is released when the work ends
 * (success or failure). If the instance dies, Postgres drops the lock with the connection. The key is any
 * string; Postgres hashes it to the 64-bit number the lock needs.
 */
export interface LockConnection {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
  release(): Promise<void>;
}

export interface LockConnectionSource {
  createQueryRunner(): LockConnection;
}

export type AdvisoryLockResult<T> = { acquired: true; value: T } | { acquired: false };

const TRY_LOCK = 'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked';
const UNLOCK = 'SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS unlocked';

export async function withAdvisoryLock<T>(
  source: LockConnectionSource,
  key: string,
  work: () => Promise<T>,
): Promise<AdvisoryLockResult<T>> {
  const connection = source.createQueryRunner();
  try {
    const rows = (await connection.query(TRY_LOCK, [key])) as { locked: boolean }[];
    if (!rows[0]?.locked) return { acquired: false };
    try {
      return { acquired: true, value: await work() };
    } finally {
      await connection.query(UNLOCK, [key]);
    }
  } finally {
    await connection.release();
  }
}
