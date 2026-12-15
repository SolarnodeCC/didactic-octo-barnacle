import { RerunCandidateResponseSchema } from "@roi/models";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

const DAY = "2026-12-14";

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  // o_fail stopped at Competition after four steps completed; o_done is complete.
  seedOpportunity(b.raw, { Id: "o_fail", Status: "incomplete" });
  seedOpportunity(b.raw, { Id: "o_done", Score: 70 });
  b.raw.prepare("UPDATE pipeline_run SET status = 'incomplete' WHERE id = 'pr_o_fail'").run();
  const step = b.raw.prepare(
    "INSERT INTO pipeline_step (id, pipeline_run_id, step_name, status) VALUES (?, 'pr_o_fail', ?, ?)",
  );
  for (const name of ["research_analyst", "problem_discovery", "market_analysis", "relevance"]) {
    step.run(`ps_${name}`, name, "complete");
  }
  step.run("ps_competition", "competition", "failed");
  return { b, admin };
}

function code(body: unknown): string {
  return z.object({ Error: z.object({ Code: z.string() }) }).parse(body).Error.Code;
}

describe("REQ-ADM-002: rerun a failed candidate", () => {
  it("REQ-ADM-002 AC1: a rerun is a new pipeline run that reuses the completed steps", async () => {
    const { b, admin } = await setup();
    const response = await admin.send("POST", "/admin/candidates/cand_o_fail/rerun", {
      Reason: "Competition prompt fixed.",
    });
    expect(response.Status).toBe(202);
    const body = RerunCandidateResponseSchema.parse(response.Body);
    expect(body.RerunOf).toBe("pr_o_fail");
    expect([...body.Reused].sort()).toEqual([
      "market_analysis",
      "problem_discovery",
      "relevance",
      "research_analyst",
    ]);
    expect(b.startedRuns).toEqual([body.PipelineRunId]);
    expect(
      b.raw
        .prepare("SELECT status, rerun_of, reuse_completed FROM pipeline_run WHERE id = ?")
        .get(body.PipelineRunId),
    ).toEqual({ status: "running", rerun_of: "pr_o_fail", reuse_completed: 1 });
    // A second rerun while this one runs is refused.
    const again = await admin.send("POST", "/admin/candidates/cand_o_fail/rerun", {});
    expect([again.Status, code(again.Body)]).toEqual([409, "conflict"]);
  });

  it("REQ-ADM-002 AC2: a complete candidate needs the explicit option to rerun from the first step", async () => {
    const { b, admin } = await setup();
    const refused = await admin.send("POST", "/admin/candidates/cand_o_done/rerun", {});
    expect(refused.Status).toBe(409);
    const fresh = await admin.send("POST", "/admin/candidates/cand_o_done/rerun", {
      FromStart: true,
    });
    expect(fresh.Status).toBe(202);
    expect(RerunCandidateResponseSchema.parse(fresh.Body).Reused).toEqual([]);
    expect(
      b.raw.prepare("SELECT reuse_completed FROM pipeline_run WHERE rerun_of = 'pr_o_done'").get(),
    ).toEqual({
      reuse_completed: 0,
    });
  });

  it("REQ-ADM-002 AC3: the previous run, its outputs, and its score stay", async () => {
    const { b, admin } = await setup();
    await admin.send("POST", "/admin/candidates/cand_o_done/rerun", { FromStart: true });
    expect(
      b.raw
        .prepare("SELECT COUNT(*) AS n FROM pipeline_run WHERE candidate_id = 'cand_o_done'")
        .get(),
    ).toEqual({ n: 2 });
    expect(
      b.raw
        .prepare("SELECT COUNT(*) AS n FROM agent_output WHERE pipeline_run_id = 'pr_o_done'")
        .get(),
    ).toEqual({ n: 1 });
    expect(
      b.raw.prepare("SELECT current_score_id FROM opportunity WHERE id = 'o_done'").get(),
    ).toEqual({
      current_score_id: "sc_o_done",
    });
  });

  it("REQ-ADM-002 AC4: a rerun is refused with a clear message once the day's budget is spent", async () => {
    const { b, admin } = await setup();
    b.raw
      .prepare(
        "INSERT INTO budget_day (day, limit_amount, spent_amount, currency) VALUES (?, 5, 5, 'EUR')",
      )
      .run(DAY);
    const refused = await admin.send("POST", "/admin/candidates/cand_o_fail/rerun", {});
    expect(refused.Status).toBe(503);
    expect(JSON.stringify(refused.Body)).toContain("daily model budget is reached");
    expect(b.startedRuns).toEqual([]);
    expect(
      b.raw
        .prepare("SELECT COUNT(*) AS n FROM pipeline_run WHERE candidate_id = 'cand_o_fail'")
        .get(),
    ).toEqual({ n: 1 });
  });

  it("REQ-ADM-002 AC5: the rerun is recorded in the audit log and as an admin action", async () => {
    const { b, admin } = await setup();
    await admin.send("POST", "/admin/candidates/cand_o_fail/rerun", { Reason: "Prompt fixed." });
    const audit = z
      .object({
        Events: z.array(z.object({ Action: z.string(), TargetId: z.string().nullable() })),
      })
      .parse((await admin.send("GET", "/admin/audit")).Body)
      .Events.filter((event) => event.Action === "candidate.rerun");
    expect(audit).toEqual([{ Action: "candidate.rerun", TargetId: "cand_o_fail" }]);
    expect(b.raw.prepare("SELECT opportunity_id, action, reason FROM admin_action").get()).toEqual({
      opportunity_id: "o_fail",
      action: "rerun",
      reason: "Prompt fixed.",
    });
  });

  it("REQ-ADM-002 AC1: the detail shows the reused outputs of the earlier run next to the new ones", async () => {
    const { b, admin } = await setup();
    const rerun = RerunCandidateResponseSchema.parse(
      (await admin.send("POST", "/admin/candidates/cand_o_fail/rerun", {})).Body,
    );
    const competition = {
      Competitors: [],
      Saturation: 2,
      Gap: "No tool covers the workflow.",
      GapStrength: 4,
      Differentiation: "Built on the published method.",
      Confidence: 0.6,
      Notes: null,
    };
    b.raw
      .prepare(
        `INSERT INTO agent_output (id, pipeline_run_id, candidate_id, agent, envelope_json, output_json, created_at)
         VALUES ('ao_cmp', ?, 'cand_o_fail', 'Competition', ?, ?, '2026-12-14T10:05:00Z')`,
      )
      .run(
        rerun.PipelineRunId,
        JSON.stringify({ Model: "m", PromptVersion: "p", Output: competition }),
        JSON.stringify(competition),
      );
    b.raw
      .prepare(
        "INSERT INTO pipeline_step (id, pipeline_run_id, step_name, status) VALUES ('ps_new', ?, 'competition', 'complete')",
      )
      .run(rerun.PipelineRunId);
    const detail = z
      .object({ AgentOutputs: z.array(z.object({ Step: z.string() })) })
      .parse((await admin.send("GET", "/api/v1/opportunities/o_fail")).Body);
    expect(detail.AgentOutputs.map((output) => output.Step)).toEqual([
      "research_analyst",
      "competition",
    ]);
  });

  it("REQ-ADM-002: an unknown or retracted candidate is refused, and a run that cannot start is closed", async () => {
    const { b, admin } = await setup();
    expect((await admin.send("POST", "/admin/candidates/cand_none/rerun", {})).Status).toBe(404);
    b.raw.prepare("UPDATE publication SET retracted = 1 WHERE id = 'pub_o_done'").run();
    expect(
      (await admin.send("POST", "/admin/candidates/cand_o_done/rerun", { FromStart: true })).Status,
    ).toBe(409);

    b.setRunsDown(true);
    const down = await admin.send("POST", "/admin/candidates/cand_o_fail/rerun", {});
    expect(down.Status).toBe(503);
    expect(
      b.raw.prepare("SELECT status FROM pipeline_run WHERE rerun_of = 'pr_o_fail'").get(),
    ).toEqual({ status: "incomplete" });
    b.setRunsDown(false);
    expect((await admin.send("POST", "/admin/candidates/cand_o_fail/rerun", {})).Status).toBe(202);
  });
});
