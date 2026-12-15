import { z } from "zod";

import { CloudflareApiError, normalizeCredentials } from "./cloudflare-client.js";

/**
 * The D1 restore drill (REQ-NFR-017 AC4, ADR 0174). It creates a scratch database, writes rows,
 * takes a Time Travel bookmark, damages the data, restores the bookmark, and checks that the rows
 * are back as they were. It measures the restore against the 4-hour recovery time objective and
 * always deletes the scratch database. It never touches the database of an environment.
 */

/** The recovery time objective of REQ-NFR-017 AC4. */
export const RECOVERY_TIME_OBJECTIVE_MS = 4 * 60 * 60 * 1000;

/** Rows written before the bookmark; the restore must bring back exactly these. */
export const DRILL_ROWS = 100;

/** Scratch databases are named `roi-restore-drill-<UTC time>`, so a leftover is easy to find. */
export const DRILL_PREFIX = "roi-restore-drill-";

export type DrillRow = Record<string, unknown>;

/** The Cloudflare calls the drill needs. */
export type DrillPort = {
  createDatabase(name: string): Promise<string>;
  /** Runs one statement and returns its rows. */
  query(databaseId: string, sql: string, params?: readonly unknown[]): Promise<DrillRow[]>;
  /** The Time Travel bookmark of the database at a time. */
  bookmark(databaseId: string, at: Date): Promise<string>;
  restore(databaseId: string, bookmark: string): Promise<void>;
  deleteDatabase(databaseId: string): Promise<void>;
};

export type DrillCheck = { Name: string; Passed: boolean; Detail: string };

export type DrillReport = {
  Database: string;
  StartedAt: string;
  /** Time from the restore request until the data checks passed. */
  RestoreMs: number | null;
  RecoveryTimeObjectiveMs: number;
  Checks: DrillCheck[];
  Deleted: boolean;
  Passed: boolean;
  /** Set when a step failed; the message names the step, never a credential. */
  Error: string | null;
};

export type DrillOptions = {
  Now: () => Date;
  Sleep: (ms: number) => Promise<void>;
  /** Wait before and after the bookmark, so the bookmark falls between the writes. */
  SettleMs?: number;
};

export function drillDatabaseName(at: Date): string {
  return `${DRILL_PREFIX}${at.toISOString().replace(/[-:]/gu, "").replace(/\..*$/u, "").toLowerCase()}`;
}

/** A row of one number, such as the answer of `SELECT COUNT(*)`. */
const CountRowSchema = z.record(z.string(), z.number());

async function count(port: DrillPort, id: string, phase: string): Promise<number> {
  const rows = await port.query(id, "SELECT COUNT(*) FROM drill_marker WHERE phase = ?", [phase]);
  const values = Object.values(CountRowSchema.parse(rows[0] ?? {}));
  return values[0] ?? -1;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

/** Runs the drill. A failed step ends it with `Passed: false`; the database is deleted anyway. */
export async function runRestoreDrill(
  port: DrillPort,
  options: DrillOptions,
): Promise<DrillReport> {
  const settle = options.SettleMs ?? 2000;
  const started = options.Now();
  const report: DrillReport = {
    Database: drillDatabaseName(started),
    StartedAt: started.toISOString(),
    RestoreMs: null,
    RecoveryTimeObjectiveMs: RECOVERY_TIME_OBJECTIVE_MS,
    Checks: [],
    Deleted: false,
    Passed: false,
    Error: null,
  };
  let id: string | null = null;
  let step = "create the scratch database";
  try {
    id = await port.createDatabase(report.Database);
    step = "write the rows before the bookmark";
    await port.query(
      id,
      "CREATE TABLE drill_marker (id INTEGER PRIMARY KEY, phase TEXT NOT NULL, written_at TEXT NOT NULL)",
    );
    await port.query(
      id,
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO drill_marker (id, phase, written_at) SELECT i, 'before', ? FROM n`,
      [DRILL_ROWS, options.Now().toISOString()],
    );
    await options.Sleep(settle);
    step = "take the bookmark";
    const bookmark = await port.bookmark(id, options.Now());
    await options.Sleep(settle);
    step = "damage the data";
    await port.query(id, "DELETE FROM drill_marker WHERE id <= ?", [DRILL_ROWS / 2]);
    await port.query(
      id,
      "INSERT INTO drill_marker (id, phase, written_at) VALUES (?, 'after', ?)",
      [DRILL_ROWS + 1, options.Now().toISOString()],
    );
    const damaged = await count(port, id, "before");
    report.Checks.push({
      Name: "the damage is visible before the restore",
      Passed: damaged === DRILL_ROWS / 2,
      Detail: `${damaged} of ${DRILL_ROWS} rows left`,
    });
    step = "restore the bookmark";
    const restoreStart = options.Now().getTime();
    await port.restore(id, bookmark);
    step = "check the restored data";
    const before = await count(port, id, "before");
    const after = await count(port, id, "after");
    report.RestoreMs = options.Now().getTime() - restoreStart;
    report.Checks.push(
      {
        Name: "every row written before the bookmark is back",
        Passed: before === DRILL_ROWS,
        Detail: `${before} of ${DRILL_ROWS} rows`,
      },
      {
        Name: "no row written after the bookmark remains",
        Passed: after === 0,
        Detail: `${after} rows`,
      },
      {
        Name: "the restore meets the recovery time objective",
        Passed: report.RestoreMs < RECOVERY_TIME_OBJECTIVE_MS,
        Detail: `${report.RestoreMs} ms`,
      },
    );
  } catch (error) {
    report.Error = `${step}: ${message(error)}`;
  } finally {
    if (id !== null) {
      try {
        await port.deleteDatabase(id);
        report.Deleted = true;
      } catch (error) {
        report.Error = `${report.Error ?? ""}${report.Error ? "; " : ""}delete the scratch database: ${message(error)}`;
      }
    }
  }
  report.Passed =
    report.Error === null && report.Checks.length === 4 && report.Checks.every((c) => c.Passed);
  return report;
}

const EnvelopeSchema = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ message: z.string().nullish() })).nullish(),
  result: z.unknown().optional(),
});
const CreatedSchema = z.object({ uuid: z.string().min(1) });
const QuerySchema = z.array(z.object({ results: z.array(z.record(z.string(), z.unknown())) }));
const BookmarkSchema = z.object({ bookmark: z.string().min(1) });

/** The drill's calls on the Cloudflare REST API. The token is sent, never logged or echoed. */
export function createDrillPort(options: {
  AccountId: string;
  ApiToken: string;
  Fetch?: typeof fetch;
}): DrillPort {
  const fetchFn = options.Fetch ?? fetch;
  const credentials = normalizeCredentials(options);
  const base = `https://api.cloudflare.com/client/v4/accounts/${credentials.AccountId}/d1/database`;

  /** `label` names the call in an error without the database ID or a bookmark. */
  async function call(
    label: string,
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const response = await fetchFn(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${credentials.ApiToken}`,
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      json = undefined;
    }
    const envelope = EnvelopeSchema.safeParse(json);
    if (!response.ok || !envelope.success || !envelope.data.success) {
      const reasons = envelope.success
        ? (envelope.data.errors ?? []).map((error) => error.message ?? "").join("; ")
        : "unexpected answer";
      throw new CloudflareApiError(
        `${label} failed with HTTP ${response.status}${reasons ? `: ${reasons}` : ""}`,
        response.status,
      );
    }
    return envelope.data.result;
  }

  return {
    async createDatabase(name) {
      return CreatedSchema.parse(await call("create database", "POST", "", { name })).uuid;
    },
    async query(databaseId, sql, params = []) {
      const result = QuerySchema.parse(
        await call("query", "POST", `/${databaseId}/query`, { sql, params }),
      );
      return result.at(-1)?.results ?? [];
    },
    async bookmark(databaseId, at) {
      const timestamp = encodeURIComponent(at.toISOString());
      return BookmarkSchema.parse(
        await call("bookmark", "GET", `/${databaseId}/time_travel/bookmark?timestamp=${timestamp}`),
      ).bookmark;
    },
    async restore(databaseId, bookmark) {
      await call(
        "restore",
        "POST",
        `/${databaseId}/time_travel/restore?bookmark=${encodeURIComponent(bookmark)}`,
      );
    },
    async deleteDatabase(databaseId) {
      await call("delete database", "DELETE", `/${databaseId}`);
    },
  };
}
