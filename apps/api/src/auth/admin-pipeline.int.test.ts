import { PIPELINE_FAILURES_SHOWN, PipelineHealthSchema } from "@roi/models";
import { describe, expect, it } from "vitest";

import { PIPELINE_QUERIES } from "./admin-pipeline.js";
import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

const COUNTS = { Fetched: 10, Created: 7, Updated: 2, Skipped: 0, Failed: 1, DeadLettered: 0 };

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const run = b.raw.prepare(
    `INSERT INTO ingestion_run (id, source, started_at, ended_at, counts_json, failures_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  run.run(
    "ir_old",
    "openalex",
    "2026-12-13T02:00:00.000Z",
    "2026-12-13T02:10:00.000Z",
    JSON.stringify(COUNTS),
    "[]",
    "succeeded",
  );
  const failures = Array.from({ length: 12 }, (_, index) => ({
    SourceId: `W${index}`,
    Reason: index === 0 ? "<b>timeout</b>" : "HTTP 503",
  }));
  run.run(
    "ir_new",
    "openalex",
    "2026-12-14T02:00:00.000Z",
    null,
    JSON.stringify(COUNTS),
    JSON.stringify(failures),
    "partial",
  );
  b.raw
    .prepare(
      `INSERT INTO processing_run (id, kind, day, status, started_at, ended_at, counts_json, failures_json)
       VALUES ('prun_1', 'daily', '2026-12-14', 'succeeded', '2026-12-14T03:00:00.000Z',
               '2026-12-14T04:00:00.000Z', '{"Triaged":40,"Extracted":12}', '[]')`,
    )
    .run();
  return { b, admin };
}

describe("REQ-DASH-012: pipeline health", () => {
  it("REQ-DASH-012 AC1: shows the last run per source with its counts and failures, and the last daily run", async () => {
    const { admin } = await setup();
    const response = await admin.send("GET", "/admin/pipeline");
    expect(response.Status).toBe(200);
    const health = PipelineHealthSchema.parse(response.Body);
    expect(health.Sources.map((source) => [source.Source, source.LastRun?.Id ?? null])).toEqual([
      ["openalex", "ir_new"],
      ["arxiv", null],
      ["semantic-scholar", null],
    ]);
    const openalex = health.Sources[0]?.LastRun;
    expect(openalex?.Status).toBe("partial");
    expect(openalex?.Counts).toEqual(COUNTS);
    expect(openalex?.FailureCount).toBe(12);
    expect(openalex?.Failures).toHaveLength(PIPELINE_FAILURES_SHOWN);
    expect(health.Processing).toMatchObject({ Day: "2026-12-14", Counts: { Triaged: 40 } });
  });

  it("REQ-DASH-012 AC1: counts incomplete opportunities, runs in progress, and candidates that failed for good", async () => {
    const { b, admin } = await setup();
    seedOpportunity(b.raw, { Id: "o_done" });
    seedOpportunity(b.raw, { Id: "o_open", Status: "incomplete" });
    b.raw.prepare("UPDATE pipeline_run SET status = 'running' WHERE id = 'pr_o_open'").run();
    b.raw
      .prepare(
        `INSERT INTO redrive (id, item_kind, item_id, step, failure_class, count, last_failed_at, final,
           created_at, updated_at)
         VALUES ('rd_1', 'candidate', 'cand_o_open', 'competition', 'transient', 3,
                 '2026-12-14T05:00:00.000Z', 1, '2026-12-14T05:00:00.000Z', '2026-12-14T05:00:00.000Z')`,
      )
      .run();
    const health = PipelineHealthSchema.parse((await admin.send("GET", "/admin/pipeline")).Body);
    expect(health.Opportunities).toEqual({ Incomplete: 1, Running: 1, FailedForGood: 1 });
  });

  it("REQ-DASH-012 AC2: lists the budget stops of the last 30 days", async () => {
    const { b, admin } = await setup();
    const day = b.raw.prepare(
      "INSERT INTO budget_day (day, limit_amount, spent_amount, currency, stopped_at) VALUES (?, 5, ?, 'EUR', ?)",
    );
    day.run("2026-12-12", 5.01, "2026-12-12T18:00:00.000Z");
    day.run("2026-12-13", 2, null);
    day.run("2026-11-01", 5.2, "2026-11-01T18:00:00.000Z");
    const health = PipelineHealthSchema.parse((await admin.send("GET", "/admin/pipeline")).Body);
    expect(health.BudgetStops).toEqual([
      { Day: "2026-12-12", StoppedAt: "2026-12-12T18:00:00.000Z", Limit: 5, Spent: 5.01 },
    ]);
  });

  it("REQ-DASH-012 AC3: a user who is not an admin is refused", async () => {
    const { b, admin } = await setup();
    const viewer = await b.addUser(admin, "v@example.com", "viewer");
    expect((await viewer.send("GET", "/admin/pipeline")).Status).toBe(404);
    expect((await b.client().send("GET", "/admin/pipeline")).Status).toBe(401);
  });

  it("REQ-DASH-012: each read is an index lookup", () => {
    const { raw } = bench();
    for (const sql of PIPELINE_QUERIES) {
      const binds = sql.includes("?") ? ["openalex"] : [];
      const plan = raw
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...binds)
        .map((step) => String(Object.values(step).at(-1)))
        .join(" | ");
      expect(plan, sql).not.toMatch(/SCAN (ingestion_run|processing_run|budget_day)\b(?! USING)/u);
    }
  });
});
