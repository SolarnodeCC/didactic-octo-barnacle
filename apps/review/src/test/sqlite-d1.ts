import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import Database from "better-sqlite3";

import { type SqlDatabase, type SqlStatement, type SqlValue } from "../sql.js";

const migrationsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../infrastructure/cloudflare/migrations",
);

class SqliteStatement implements SqlStatement {
  constructor(
    private readonly db: Database.Database,
    private readonly sql: string,
    private readonly values: SqlValue[] = [],
  ) {}

  bind(...values: SqlValue[]): SqlStatement {
    return new SqliteStatement(this.db, this.sql, values);
  }

  runSync(): void {
    this.db.prepare(this.sql).run(...this.values);
  }

  run(): Promise<unknown> {
    this.runSync();
    return Promise.resolve({});
  }

  first<T = Record<string, unknown>>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.values) as T | undefined;
    return Promise.resolve(row ?? null);
  }

  all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    return Promise.resolve({ results: this.db.prepare(this.sql).all(...this.values) as T[] });
  }
}

/** An in-memory SQLite database with the real migrations applied, standing in for D1. */
export function createTestDatabase(): { Db: SqlDatabase; Raw: Database.Database } {
  const raw = new Database(":memory:");
  raw.pragma("foreign_keys = ON");
  for (const name of readdirSync(migrationsDir)
    .filter((file) => /^\d+_.*\.sql$/u.test(file))
    .sort()) {
    raw.exec(readFileSync(join(migrationsDir, name), "utf8"));
  }
  const db: SqlDatabase = {
    prepare: (sql) => new SqliteStatement(raw, sql),
    batch: (statements) => {
      raw.transaction(() => {
        for (const statement of statements) {
          (statement as SqliteStatement).runSync();
        }
      })();
      return Promise.resolve([]);
    },
  };
  return { Db: db, Raw: raw };
}

/** Wraps a database so every statement it prepares is recorded, to plan the real SQL later. */
export function recordStatements(db: SqlDatabase): { Db: SqlDatabase; Sql: string[] } {
  const sql: string[] = [];
  return {
    Db: {
      prepare: (text) => {
        sql.push(text);
        return db.prepare(text);
      },
      batch: (statements) => db.batch(statements),
    },
    Sql: sql,
  };
}

/**
 * The `EXPLAIN QUERY PLAN` lines of a statement on the migrated schema, without table statistics,
 * as on a fresh D1 database. Every parameter is bound to the same text value.
 */
export function queryPlan(raw: Database.Database, sql: string): string[] {
  const parameters = (sql.match(/\?/gu) ?? []).map(() => "2026-11-22T08:00:00.000Z");
  return raw
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...parameters)
    .map((row) => {
      const detail = typeof row === "object" && row !== null && "detail" in row ? row.detail : null;
      if (typeof detail !== "string") {
        throw new Error("an EXPLAIN QUERY PLAN row has no detail");
      }
      return detail;
    });
}

/** A plan line that reads a whole table without an index. */
export const FULL_SCAN = /^SCAN \w+$/u;

const NOW = "2026-11-20T10:00:00.000Z";

/** A publication with an abstract; `n` keeps IDs apart. */
export function insertPublication(
  raw: Database.Database,
  n: number,
  options: { Abstract?: string; Title?: string } = {},
): string {
  const id = `pub-${n}`;
  raw
    .prepare(
      `INSERT INTO publication (id, title, abstract, published_at, doi, arxiv_id, completeness, created_at, updated_at)
       VALUES (?, ?, ?, '2026-11-01', ?, ?, 'complete', ?, ?)`,
    )
    .run(
      id,
      options.Title ?? `Paper ${n}`,
      options.Abstract ?? `Abstract of paper ${n}.`,
      `10.1000/paper.${n}`,
      `2611.0000${n}`,
      NOW,
      NOW,
    );
  return id;
}

/** A model triage decision: accepted with all signals, or rejected for a low score. */
export function insertTriage(
  raw: Database.Database,
  publicationId: string,
  options: { Accepted: boolean; CreatedAt: string; PromptVersion?: string; Score?: number },
): string {
  const id = `triage-${publicationId}`;
  const signal = options.Accepted ? 1 : 0;
  raw
    .prepare(
      `INSERT INTO triage_decision (
        id, publication_id, run_id, status, accepted, score, reason, signal_named_party,
        signal_stated_harm, signal_trigger, signal_existing_alternative, signal_adoptable, notes,
        model, prompt_version, admitted_on, created_at, updated_at
      ) VALUES (?, ?, 'run-1', 'decided', ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'model-a', ?, ?, ?, ?)`,
    )
    .run(
      id,
      publicationId,
      signal,
      options.Score ?? (options.Accepted ? 0.8 : 0.2),
      options.Accepted ? "accepted" : "low-score",
      signal,
      signal,
      signal,
      0,
      signal,
      options.PromptVersion ?? "triage-v1",
      options.Accepted ? options.CreatedAt.slice(0, 10) : null,
      options.CreatedAt,
      options.CreatedAt,
    );
  return id;
}

/** An extraction result with one candidate per given quote set. */
export function insertExtraction(
  raw: Database.Database,
  publicationId: string,
  candidates: { Finding: string; EvidenceQuote: string; CustomerQuote: string; Hidden?: boolean }[],
  options: { Confidence?: number; CreatedAt?: string } = {},
): string[] {
  const resultId = `extraction-${publicationId}`;
  raw
    .prepare(
      `INSERT INTO extraction_result (id, publication_id, run_id, model, prompt_version, input_mode,
        confidence, notes, candidate_count, created_at)
       VALUES (?, ?, 'run-1', 'model-b', 'extraction-v1', 'abstract', ?, NULL, ?, ?)`,
    )
    .run(
      resultId,
      publicationId,
      options.Confidence ?? 0.6,
      candidates.length,
      options.CreatedAt ?? NOW,
    );
  return candidates.map((candidate, index) => {
    const id = `cand-${publicationId}-${index + 1}`;
    raw
      .prepare(
        `INSERT INTO candidate (id, publication_id, extraction_result_id, finding, evidence_quote,
          customer, customer_quote, why_now, why_now_quote, current_alternative, alternative_quote,
          hidden_reason, created_at)
         VALUES (?, ?, ?, ?, ?, 'Hospital pharmacists', ?, NULL, NULL, NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        publicationId,
        resultId,
        candidate.Finding,
        candidate.EvidenceQuote,
        candidate.CustomerQuote,
        candidate.Hidden ? "retracted" : null,
        NOW,
      );
    return id;
  });
}

/** An agent output of a candidate, with its pipeline run; `n` keeps IDs and times apart. */
export function insertAgentOutput(
  raw: Database.Database,
  candidateId: string,
  agent: string,
  options: { N?: number; Output?: Record<string, unknown>; PromptVersion?: string } = {},
): string {
  const n = options.N ?? 1;
  const id = `ao-${candidateId}-${agent}-${n}`;
  const runId = `prun-${candidateId}-${n}`;
  const createdAt = `2026-11-23T08:00:0${n}.000Z`;
  raw
    .prepare(
      `INSERT OR IGNORE INTO pipeline_run (id, candidate_id, status, started_at)
       VALUES (?, ?, 'complete', ?)`,
    )
    .run(runId, candidateId, createdAt);
  const envelope = {
    Model: "model-c",
    PromptVersion: options.PromptVersion ?? `${agent}@1`,
    Output: options.Output ?? { Confidence: 0.6 },
    Evidence: [
      {
        Field: "Confidence",
        Kind: "none-found",
        Quote: null,
        PublicationId: null,
        Url: null,
        Note: "No source.",
        RetrievedAt: null,
      },
    ],
  };
  raw
    .prepare(
      `INSERT INTO agent_output (id, pipeline_run_id, candidate_id, agent, envelope_json,
        output_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      runId,
      candidateId,
      agent,
      JSON.stringify(envelope),
      JSON.stringify(envelope.Output),
      createdAt,
    );
  return id;
}
