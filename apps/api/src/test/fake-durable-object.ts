import Database from "better-sqlite3";

import { type DurableObjectStateLike } from "./cloudflare-workers.js";

/**
 * A Durable Object state whose SQLite storage is an in-memory better-sqlite3 database. Its
 * `exec` is synchronous, as the runtime's `ctx.storage.sql.exec` is.
 */
export function fakeDurableObjectState(): DurableObjectStateLike {
  const db = new Database(":memory:");
  return {
    storage: {
      sql: {
        exec<T extends Record<string, unknown>>(query: string, ...bindings: unknown[]) {
          const statement = db.prepare(query);
          if (statement.reader) {
            const rows = statement.all(...bindings) as T[];
            return { toArray: () => rows };
          }
          statement.run(...bindings);
          return { toArray: (): T[] => [] };
        },
      },
    },
  };
}
