import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import Database from "better-sqlite3";

import { type SqlDatabase, type SqlStatement, type SqlValue } from "../store/sql.js";

const migrationsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../infrastructure/cloudflare/migrations",
);

/**
 * Round trips to the database, as D1 would count them: each `run`, `first`, or `all` is
 * one, and a `batch` is one however many statements it holds (REQ-NFR-010).
 */
export type RoundTrips = { Queries: number; Batches: number; BatchedStatements: number };

class SqliteStatement implements SqlStatement {
  constructor(
    private readonly db: Database.Database,
    readonly Sql: string,
    private readonly trips: RoundTrips,
    private readonly values: SqlValue[] = [],
  ) {}

  bind(...values: SqlValue[]): SqlStatement {
    return new SqliteStatement(this.db, this.Sql, this.trips, values);
  }

  /** The result D1 gives a write: the number of rows it changed in `meta.changes`. */
  runSync(): { meta: { changes: number } } {
    const result = this.db.prepare(this.Sql).run(...this.values);
    return { meta: { changes: result.changes } };
  }

  run(): Promise<unknown> {
    this.trips.Queries += 1;
    return Promise.resolve(this.runSync());
  }

  first<T = Record<string, unknown>>(): Promise<T | null> {
    this.trips.Queries += 1;
    const row = this.db.prepare(this.Sql).get(...this.values) as T | undefined;
    return Promise.resolve(row ?? null);
  }

  all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    this.trips.Queries += 1;
    return Promise.resolve({ results: this.db.prepare(this.Sql).all(...this.values) as T[] });
  }
}

export type TestDatabase = {
  Db: SqlDatabase;
  Raw: Database.Database;
  /** Counters since the database was created; reset them by assigning zero. */
  Trips: RoundTrips;
};

/**
 * A SQLite database with the real migrations applied, standing in for D1 (REQ-NFR-020): in
 * memory for the tests, or in a file for the `slice` command (ADR 0117). Foreign keys are on,
 * as in D1. A file must be new, because every migration is applied.
 */
export function createTestDatabase(path = ":memory:"): TestDatabase {
  const raw = new Database(path);
  raw.pragma("foreign_keys = ON");
  for (const name of readdirSync(migrationsDir)
    .filter((file) => /^\d+_.*\.sql$/u.test(file))
    .sort()) {
    raw.exec(readFileSync(join(migrationsDir, name), "utf8"));
  }

  const trips: RoundTrips = { Queries: 0, Batches: 0, BatchedStatements: 0 };
  const db: SqlDatabase = {
    prepare: (sql) => new SqliteStatement(raw, sql, trips),
    batch: (statements) => {
      trips.Batches += 1;
      trips.BatchedStatements += statements.length;
      const results = raw.transaction(() =>
        statements.map((statement) => (statement as SqliteStatement).runSync()),
      )();
      return Promise.resolve(results);
    },
  };
  return { Db: db, Raw: raw, Trips: trips };
}

export function counter(prefix = "id"): () => string {
  let next = 0;
  return () => `${prefix}${(next += 1)}`;
}
