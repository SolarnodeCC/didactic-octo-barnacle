import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import {
  DRILL_ROWS,
  RECOVERY_TIME_OBJECTIVE_MS,
  createDrillPort,
  drillDatabaseName,
  runRestoreDrill,
  type DrillPort,
} from "./restore-drill.js";
import {
  DRILL_NEEDS_CREDENTIALS,
  DRILL_USAGE,
  parseDrillArgs,
  runDrillCli,
} from "./restore-drill-cli.js";

/** A D1 stand-in on SQLite: a bookmark is a copy of the database, a restore loads the copy. */
function sqlitePort(overrides: Partial<DrillPort> = {}) {
  const databases = new Map<string, Database.Database>();
  const bookmarks = new Map<string, Buffer>();
  const deleted: string[] = [];
  const port: DrillPort = {
    async createDatabase() {
      const id = `db_${databases.size + 1}`;
      databases.set(id, new Database(":memory:"));
      return id;
    },
    async query(id, sql, params = []) {
      const db = databases.get(id);
      if (db === undefined) throw new Error("no such database");
      const statement = db.prepare(sql);
      if (statement.reader) return statement.all(...params) as Record<string, unknown>[];
      statement.run(...params);
      return [];
    },
    async bookmark(id) {
      const db = databases.get(id);
      if (db === undefined) throw new Error("no such database");
      const bookmark = `bm_${bookmarks.size + 1}`;
      bookmarks.set(bookmark, db.serialize());
      return bookmark;
    },
    async restore(id, bookmark) {
      const copy = bookmarks.get(bookmark);
      if (copy === undefined) throw new Error("no such bookmark");
      databases.set(id, new Database(copy));
    },
    async deleteDatabase(id) {
      databases.delete(id);
      deleted.push(id);
    },
    ...overrides,
  };
  return { port, databases, deleted };
}

function clock() {
  let now = Date.parse("2026-12-15T09:00:00.000Z");
  return {
    Now: () => new Date(now),
    Sleep: async (ms: number) => {
      now += ms;
    },
  };
}

describe("REQ-NFR-017: the D1 restore drill", () => {
  it("REQ-NFR-017 AC4: restores the bookmark, checks the rows, and deletes the scratch database", async () => {
    const { port, databases, deleted } = sqlitePort();
    const report = await runRestoreDrill(port, clock());
    expect(report.Error).toBeNull();
    expect(report.Checks.map((check) => [check.Name, check.Passed])).toEqual([
      ["the damage is visible before the restore", true],
      ["every row written before the bookmark is back", true],
      ["no row written after the bookmark remains", true],
      ["the restore meets the recovery time objective", true],
    ]);
    expect(report.Passed).toBe(true);
    expect(report.Deleted).toBe(true);
    expect(deleted).toEqual(["db_1"]);
    expect(databases.size).toBe(0);
    expect(report.RecoveryTimeObjectiveMs).toBe(RECOVERY_TIME_OBJECTIVE_MS);
    expect(report.Database).toBe("roi-restore-drill-20261215t090000");
  });

  it("REQ-NFR-017 AC4: a restore that brings nothing back fails the drill", async () => {
    const { port } = sqlitePort({ restore: async () => undefined });
    const report = await runRestoreDrill(port, clock());
    expect(report.Passed).toBe(false);
    const back = report.Checks.find((check) => check.Name.startsWith("every row"));
    expect(back).toEqual({
      Name: "every row written before the bookmark is back",
      Passed: false,
      Detail: `${DRILL_ROWS / 2} of ${DRILL_ROWS} rows`,
    });
    expect(report.Deleted).toBe(true);
  });

  it("REQ-NFR-017 AC4: a failed step names the step and still deletes the database", async () => {
    const { port, deleted } = sqlitePort({
      bookmark: async () => {
        throw new Error("Time Travel is not available");
      },
    });
    const report = await runRestoreDrill(port, clock());
    expect(report.Passed).toBe(false);
    expect(report.Error).toBe("take the bookmark: Time Travel is not available");
    expect(deleted).toEqual(["db_1"]);
  });

  it("REQ-NFR-017 AC4: a failed delete is reported so the scratch database can be removed", async () => {
    const { port } = sqlitePort({
      deleteDatabase: async () => {
        throw new Error("HTTP 500");
      },
    });
    const report = await runRestoreDrill(port, clock());
    expect(report.Deleted).toBe(false);
    expect(report.Passed).toBe(false);
    expect(report.Error).toBe("delete the scratch database: HTTP 500");
  });

  it("REQ-NFR-017: scratch names carry the UTC time", () => {
    expect(drillDatabaseName(new Date("2026-01-02T03:04:05.678Z"))).toBe(
      "roi-restore-drill-20260102t030405",
    );
  });
});

describe("REQ-NFR-017, REQ-NFR-021: the drill's Cloudflare calls", () => {
  const ACCOUNT = "0123456789abcdef0123456789abcdef";
  // A dummy value: it only proves that the token is sent and never echoed.
  const TOKEN = "dummy-token-value";

  function fakeFetch(answers: unknown[], status = 200) {
    const calls: { url: string; method: string; auth: string | null; body: string | null }[] = [];
    const fetchFn: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        auth: headers.get("authorization"),
        body: typeof init?.body === "string" ? init.body : null,
      });
      return new Response(JSON.stringify(answers.shift()), { status });
    };
    return { fetchFn, calls };
  }

  it("REQ-NFR-017 AC4: calls the D1 database, query, Time Travel, and delete endpoints", async () => {
    const { fetchFn, calls } = fakeFetch([
      { success: true, result: { uuid: "uuid-1" } },
      { success: true, result: [{ results: [{ n: 3 }] }] },
      { success: true, result: { bookmark: "bm-1" } },
      { success: true, result: { bookmark: "bm-1" } },
      { success: true, result: null },
    ]);
    const port = createDrillPort({ AccountId: ACCOUNT, ApiToken: TOKEN, Fetch: fetchFn });
    expect(await port.createDatabase("roi-restore-drill-x")).toBe("uuid-1");
    expect(await port.query("uuid-1", "SELECT ?", [1])).toEqual([{ n: 3 }]);
    expect(await port.bookmark("uuid-1", new Date("2026-12-15T09:00:00.000Z"))).toBe("bm-1");
    await port.restore("uuid-1", "bm-1");
    await port.deleteDatabase("uuid-1");
    const base = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database`;
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `POST ${base}`,
      `POST ${base}/uuid-1/query`,
      `GET ${base}/uuid-1/time_travel/bookmark?timestamp=2026-12-15T09%3A00%3A00.000Z`,
      `POST ${base}/uuid-1/time_travel/restore?bookmark=bm-1`,
      `DELETE ${base}/uuid-1`,
    ]);
    expect(calls.every((call) => call.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(calls[1]?.body).toBe(JSON.stringify({ sql: "SELECT ?", params: [1] }));
  });

  it("REQ-NFR-021: an error names the call and the API's message, never the token", async () => {
    const { fetchFn } = fakeFetch([{ success: false, errors: [{ message: "not allowed" }] }], 403);
    const port = createDrillPort({ AccountId: ACCOUNT, ApiToken: TOKEN, Fetch: fetchFn });
    const failure = await port.restore("uuid-1", "bm-1").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    const text = failure instanceof Error ? failure.message : "";
    expect(text).toBe("restore failed with HTTP 403: not allowed");
    expect(text).not.toContain(TOKEN);
  });

  it("REQ-NFR-021: an answer of another shape fails instead of reading as empty", async () => {
    const { fetchFn } = fakeFetch([{ success: true, result: { id: "no uuid" } }]);
    const port = createDrillPort({ AccountId: ACCOUNT, ApiToken: TOKEN, Fetch: fetchFn });
    await expect(port.createDatabase("roi-restore-drill-x")).rejects.toThrow();
  });
});

describe("REQ-NFR-017: the restore drill command", () => {
  const CREDENTIALS = {
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    CLOUDFLARE_API_TOKEN: "dummy-token-value",
  };

  function deps(env: NodeJS.ProcessEnv, port = sqlitePort().port) {
    const logs: string[] = [];
    const errors: string[] = [];
    const files = new Map<string, string>();
    return {
      logs,
      errors,
      files,
      deps: {
        Env: env,
        Log: (line: string) => logs.push(line),
        Error: (line: string) => errors.push(line),
        CreatePort: () => port,
        Run: (p: DrillPort) => runRestoreDrill(p, clock()),
        WriteFile: (path: string, text: string) => files.set(path, text),
      },
    };
  }

  it("REQ-NFR-017: parses --apply and --json-out and refuses anything else", () => {
    expect(parseDrillArgs([])).toEqual({ Apply: false });
    expect(parseDrillArgs(["--apply", "--json-out", "drill.json"])).toEqual({
      Apply: true,
      JsonOut: "drill.json",
    });
    expect(parseDrillArgs(["--env", "staging"])).toBeNull();
    expect(parseDrillArgs(["--json-out"])).toBeNull();
  });

  it("REQ-NFR-017: without --apply it prints the plan and calls nothing", async () => {
    const run = deps({});
    expect(await runDrillCli([], run.deps)).toBe(0);
    expect(run.logs.join("\n")).toContain("No environment database is read or changed.");
  });

  it("REQ-NFR-017: --apply needs credentials, and bad usage exits 2", async () => {
    const run = deps({});
    expect(await runDrillCli(["--apply"], run.deps)).toBe(1);
    expect(run.errors).toEqual([DRILL_NEEDS_CREDENTIALS]);
    expect(await runDrillCli(["--nope"], run.deps)).toBe(2);
    expect(run.errors).toContain(DRILL_USAGE);
  });

  it("REQ-NFR-017 AC4: --apply runs the drill, prints the report, and writes it for the exit evidence", async () => {
    const run = deps(CREDENTIALS);
    expect(await runDrillCli(["--apply", "--json-out", "drill.json"], run.deps)).toBe(0);
    expect(run.logs.join("\n")).toContain('"Passed": true');
    expect(run.files.get("drill.json")).toContain('"Deleted": true');
    expect(run.errors).toEqual([]);
  });

  it("REQ-NFR-017 AC4: a failed drill exits 1 and names a database that may be left", async () => {
    const port = sqlitePort({
      deleteDatabase: async () => {
        throw new Error("HTTP 500");
      },
    }).port;
    const run = deps(CREDENTIALS, port);
    expect(await runDrillCli(["--apply"], run.deps)).toBe(1);
    expect(run.errors.join("\n")).toContain("may still exist");
  });
});
