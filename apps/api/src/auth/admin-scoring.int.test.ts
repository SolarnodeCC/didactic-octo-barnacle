import {
  OpportunityListResponseSchema,
  RescoreStartedResponseSchema,
  ScoreModelsResponseSchema,
} from "@roi/models";
import { describe, expect, it } from "vitest";

import { COVERAGE_SQL, JOBS_SQL, REPOINT_SQL, SCORED_SQL } from "./admin-scoring.js";
import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

const V2_WEIGHTS =
  '{"ScientificNovelty":60,"MarketPotential":10,"CompetitiveGap":10,"TechnicalFeasibility":10,"StrategicRelevance":10}';

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  seedOpportunity(b.raw, { Id: "opp_a", Score: 70 });
  seedOpportunity(b.raw, { Id: "opp_b", Score: 40 });
  seedOpportunity(b.raw, { Id: "opp_c", Status: "incomplete" });
  b.raw
    .prepare(
      `INSERT INTO score_model (id, version, weights_json, derivation_rule_version, currency_rates_json, active)
       VALUES ('sm_v2', 'v2', ?, 'adr-0005-v1', '{"EUR":1,"USD":0.91}', 0)`,
    )
    .run(V2_WEIGHTS);
  return { b, admin };
}

/** What the pipeline's rescore job writes for one opportunity under v2. */
function addV2Score(b: ReturnType<typeof bench>, opportunityId: string, score: number): void {
  b.raw
    .prepare(
      `INSERT INTO score (id, opportunity_id, score_model_id, categories_json, explanation_json,
         weighted_sum, final_score, band, estimate_based, readiness_json, created_at)
       SELECT ?, opportunity_id, 'sm_v2', categories_json, explanation_json, ?, ?, 'Medium', 0,
              readiness_json, '2026-12-14T11:00:00.000Z'
       FROM score WHERE opportunity_id = ? AND score_model_id = 'sm_v1'`,
    )
    .run(`sc2_${opportunityId}`, score, score, opportunityId);
}

const currentScores = (b: ReturnType<typeof bench>) =>
  b.raw.prepare("SELECT id, current_score_id FROM opportunity ORDER BY id").all();

describe("REQ-ADM-003: rescore and the active score model", () => {
  it("REQ-ADM-003 AC4: lists the models with their coverage and the latest jobs", async () => {
    const { b, admin } = await setup();
    addV2Score(b, "opp_a", 66);
    const response = await admin.send("GET", "/admin/score-models");
    expect(response.Status).toBe(200);
    const models = ScoreModelsResponseSchema.parse(response.Body);
    expect(models.Scored).toBe(2);
    expect(models.Models).toEqual(
      expect.arrayContaining([
        { Version: "v1", Active: true, Covered: 2 },
        { Version: "v2", Active: false, Covered: 1 },
      ]),
    );
    expect(models.Jobs).toEqual([]);
  });

  it("REQ-ADM-003 AC1, AC4: an admin starts one rescore job at a time, and the audit log records it", async () => {
    const { b, admin } = await setup();
    const started = await admin.send("POST", "/admin/opportunities/rescore", {
      ScoreModelVersion: "v2",
    });
    expect(started.Status).toBe(202);
    const { JobId } = RescoreStartedResponseSchema.parse(started.Body);

    const again = await admin.send("POST", "/admin/opportunities/rescore", {
      ScoreModelVersion: "v1",
    });
    expect(again.Status).toBe(409);
    const unknown = await admin.send("POST", "/admin/opportunities/rescore", {
      ScoreModelVersion: "v9",
    });
    expect(unknown.Status).toBe(404);

    const models = ScoreModelsResponseSchema.parse(
      (await admin.send("GET", "/admin/score-models")).Body,
    );
    expect(models.Jobs).toEqual([
      expect.objectContaining({
        Id: JobId,
        ScoreModelVersion: "v2",
        Status: "running",
        EndedAt: null,
        Counts: { Rescored: 0, Incomplete: 0, Failed: 0 },
        Failures: [],
      }),
    ]);
    // Starting a job writes no score and changes no ranking (AC1: the pipeline does the work).
    expect(b.raw.prepare("SELECT COUNT(*) AS n FROM score").get()).toEqual({ n: 2 });
    const audit = (await admin.send("GET", "/admin/audit")).Body as {
      Events: { Action: string; TargetId: string | null }[];
    };
    expect(audit.Events.filter((event) => event.Action === "scores.rescore_started")).toEqual([
      expect.objectContaining({ TargetId: JobId }),
    ]);
  });

  it("REQ-ADM-003 AC3: a model becomes active only when it covers every scored opportunity", async () => {
    const { b, admin } = await setup();
    const before = currentScores(b);
    addV2Score(b, "opp_a", 66);

    const partial = await admin.send("PATCH", "/admin/score-models/active", { Version: "v2" });
    expect(partial.Status).toBe(409);
    expect(currentScores(b)).toEqual(before);

    addV2Score(b, "opp_b", 33);
    b.raw
      .prepare(
        `INSERT INTO rescore_job (id, score_model_id, status, created_at, updated_at)
         VALUES ('rsj_1', 'sm_v2', 'running', '2026-12-14T11:00:00.000Z', '2026-12-14T11:00:00.000Z')`,
      )
      .run();
    const busy = await admin.send("PATCH", "/admin/score-models/active", { Version: "v2" });
    expect(busy.Status).toBe(409);
    b.raw.prepare("UPDATE rescore_job SET status = 'complete'").run();

    const switched = await admin.send("PATCH", "/admin/score-models/active", { Version: "v2" });
    expect(switched.Status).toBe(200);
    // Every ranked opportunity now reads its v2 score; the unscored one stays unscored, and the
    // v1 scores stay (AC2).
    expect(currentScores(b)).toEqual([
      { id: "opp_a", current_score_id: "sc2_opp_a" },
      { id: "opp_b", current_score_id: "sc2_opp_b" },
      { id: "opp_c", current_score_id: null },
    ]);
    expect(b.raw.prepare("SELECT COUNT(*) AS n FROM score").get()).toEqual({ n: 4 });
    expect(b.raw.prepare("SELECT version FROM score_model WHERE active = 1").all()).toEqual([
      { version: "v2" },
    ]);
    // The ranking reads the current score, so it now ranks by v2 alone.
    const list = OpportunityListResponseSchema.parse(
      (await admin.send("GET", "/api/v1/opportunities")).Body,
    );
    expect(list.Items.map((item) => [item.Id, item.Score])).toEqual([
      ["opp_a", 66],
      ["opp_b", 33],
    ]);

    const already = await admin.send("PATCH", "/admin/score-models/active", { Version: "v2" });
    expect(already.Status).toBe(409);
  });

  it("REQ-ADM-003, REQ-ADM-004: only an admin reaches the scoring routes", async () => {
    const { b, admin } = await setup();
    const viewer = await b.addUser(admin, "v@example.com", "viewer");
    expect((await viewer.send("GET", "/admin/score-models")).Status).toBe(404);
    expect(
      (await viewer.send("POST", "/admin/opportunities/rescore", { ScoreModelVersion: "v2" }))
        .Status,
    ).toBe(404);
    expect((await b.client().send("GET", "/admin/score-models")).Status).toBe(401);
  });

  it("REQ-ADM-003: the scoring reads and the switch use the score indexes", () => {
    const { raw } = bench();
    for (const sql of [COVERAGE_SQL, SCORED_SQL, JOBS_SQL, REPOINT_SQL]) {
      const binds = (sql.match(/\?/gu) ?? []).map(() => "x");
      const plan = raw
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...binds)
        .map((step) => String(Object.values(step).at(-1)))
        .join(" | ");
      expect(plan, sql).not.toMatch(/SCAN (score|rescore_job|s|j)\b(?! USING)/u);
    }
  });
});
