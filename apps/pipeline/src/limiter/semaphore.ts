import { z } from "zod";

import { parseJsonWith } from "../parse-json.js";

/**
 * A keyed counting semaphore with leases (ADR 0017, REQ-AGENT-012). The Durable Object
 * `ModelLimiter` runs it over its SQLite storage. Storage is synchronous, so a read-change-write
 * has no `await` in it and two calls can never interleave, in the object or in a test. A lease
 * that is not released expires, so a crashed holder blocks one slot for at most `leaseMs`.
 */

/** Lease IDs and their expiry, in epoch milliseconds. */
export const SemaphoreStateSchema = z
  .object({ Leases: z.record(z.string(), z.number().int().nonnegative()) })
  .strict();
export type SemaphoreState = z.infer<typeof SemaphoreStateSchema>;

/** The storage the semaphore needs: synchronous, as Durable Object SQLite storage is. */
export interface SemaphoreStorage {
  get(key: string): SemaphoreState | undefined;
  put(key: string, value: SemaphoreState): void;
}

type State = SemaphoreState;

export type AcquireResult =
  | { Ok: true; LeaseId: string; Concurrency: number }
  /** No slot is free; ask again after `RetryAfterMs`. */
  | { Ok: false; RetryAfterMs: number };

/** How long a refused caller waits before it asks again, at most. */
export const MAX_POLL_MS = 250;
const MIN_POLL_MS = 20;

function live(state: State | undefined, now: number): Record<string, number> {
  return Object.fromEntries(
    Object.entries(state?.Leases ?? {}).filter(([, expiresAt]) => expiresAt > now),
  );
}

export function tryAcquire(
  storage: SemaphoreStorage,
  options: { Key: string; Max: number; LeaseMs: number; Now: number; NewId: () => string },
): AcquireResult {
  if (!Number.isInteger(options.Max) || options.Max < 1) {
    throw new Error(`the semaphore maximum must be a positive whole number, got ${options.Max}`);
  }
  const leases = live(storage.get(options.Key), options.Now);
  const held = Object.keys(leases).length;
  if (held >= options.Max) {
    const nextExpiry = Math.min(...Object.values(leases)) - options.Now;
    return {
      Ok: false,
      RetryAfterMs: Math.max(MIN_POLL_MS, Math.min(MAX_POLL_MS, nextExpiry)),
    };
  }
  const leaseId = options.NewId();
  leases[leaseId] = options.Now + options.LeaseMs;
  storage.put(options.Key, { Leases: leases });
  return { Ok: true, LeaseId: leaseId, Concurrency: held + 1 };
}

/** Gives a lease back; an unknown or expired lease is ignored. */
export function release(
  storage: SemaphoreStorage,
  options: { Key: string; LeaseId: string; Now: number },
): void {
  const leases = live(storage.get(options.Key), options.Now);
  if (options.LeaseId in leases) {
    delete leases[options.LeaseId];
  }
  storage.put(options.Key, { Leases: leases });
}

/** The cursor of `SqlStorage.exec` that the adapter reads. */
export interface SqlExec {
  exec<T extends Record<string, unknown>>(
    query: string,
    ...bindings: unknown[]
  ): {
    toArray(): T[];
  };
}

/**
 * Semaphore state in a Durable Object's SQLite storage: one row per key, the leases as JSON.
 * `sql.exec` is synchronous, which is what keeps each acquire and release atomic.
 */
export function sqlSemaphoreStorage(sql: SqlExec): SemaphoreStorage {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS semaphore (key TEXT PRIMARY KEY NOT NULL, state TEXT NOT NULL)",
  );
  return {
    get(key) {
      const [row] = sql
        .exec<{ state: string }>("SELECT state FROM semaphore WHERE key = ?", key)
        .toArray();
      return row ? parseJsonWith(SemaphoreStateSchema, row.state, "semaphore.state") : undefined;
    },
    put(key, value) {
      sql.exec(
        `INSERT INTO semaphore (key, state) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET state = excluded.state`,
        key,
        JSON.stringify(value),
      );
    },
  };
}

/** A map-backed storage for unit tests. */
export class MemorySemaphoreStorage implements SemaphoreStorage {
  private readonly values = new Map<string, SemaphoreState>();

  get(key: string): SemaphoreState | undefined {
    const value = this.values.get(key);
    return value ? structuredClone(value) : undefined;
  }

  put(key: string, value: SemaphoreState): void {
    this.values.set(key, structuredClone(value));
  }
}
