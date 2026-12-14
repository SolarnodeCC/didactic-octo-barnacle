/**
 * Abuse limits of sign-in (REQ-ACC-005, ADR 0017): fixed one-hour windows per key, counted in a
 * Durable Object so that every Worker instance shares one count. The counting is plain code over
 * synchronous storage, as the Durable Object's SQLite storage is, so a test runs it in memory.
 */

export const LIMIT_WINDOW_MS = 60 * 60 * 1000;

/** The limits of REQ-ACC-005 AC1 and AC2, per hour. */
export const AUTH_LIMITS = {
  SignInPerEmail: 5,
  SignInPerIp: 20,
  TokenFailuresPerIp: 10,
} as const;

export interface CounterStorage {
  /** The count of `key` in the window that starts at `windowStart`. */
  read(key: string, windowStart: number): number;
  write(key: string, windowStart: number, count: number): void;
}

/** Counts one hit and says whether it is within `limit` for the current window. */
export function countHit(
  storage: CounterStorage,
  key: string,
  limit: number,
  now: number,
  windowMs = LIMIT_WINDOW_MS,
): boolean {
  const windowStart = now - (now % windowMs);
  const count = storage.read(key, windowStart) + 1;
  storage.write(key, windowStart, count);
  return count <= limit;
}

/** Says whether `key` is already over `limit` in the current window, without counting. */
export function isOver(
  storage: CounterStorage,
  key: string,
  limit: number,
  now: number,
  windowMs = LIMIT_WINDOW_MS,
): boolean {
  return storage.read(key, now - (now % windowMs)) >= limit;
}

/** What the routes use: one call per counted event. */
export interface RateLimiter {
  /** Counts a hit; false when the key is over its limit. */
  hit(key: string, limit: number): Promise<boolean>;
  /** True when the key has reached its limit, without counting. */
  over(key: string, limit: number): Promise<boolean>;
}

type SqlExec = {
  exec<T extends Record<string, unknown>>(
    query: string,
    ...bindings: unknown[]
  ): { toArray(): T[] };
};

/** Counter storage on a Durable Object's SQLite storage; old windows are dropped on write. */
export function sqlCounterStorage(sql: SqlExec): CounterStorage {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS counter (key TEXT NOT NULL, window_start INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (key, window_start))",
  );
  return {
    read(key, windowStart) {
      const rows = sql
        .exec<{ count: number }>(
          "SELECT count FROM counter WHERE key = ? AND window_start = ?",
          key,
          windowStart,
        )
        .toArray();
      return rows[0]?.count ?? 0;
    },
    write(key, windowStart, count) {
      sql.exec("DELETE FROM counter WHERE window_start < ?", windowStart);
      sql.exec(
        "INSERT INTO counter (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT (key, window_start) DO UPDATE SET count = excluded.count",
        key,
        windowStart,
        count,
      );
    },
  };
}
