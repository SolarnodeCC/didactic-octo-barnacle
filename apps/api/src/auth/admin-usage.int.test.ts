import { UsageResponseSchema } from "@roi/models";
import { describe, expect, it } from "vitest";

import { USAGE_QUERIES } from "./admin-usage.js";
import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

type Call = {
  Day: string;
  Step: string;
  Agent?: string | null;
  Candidate?: string | null;
  Kind?: "pipeline" | "processing";
  Input?: number;
  Output?: number;
  Cost: number;
  Estimated?: boolean;
  Outcome?: "ok" | "invalid-output" | "provider-error";
};

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  let n = 0;
  const call = (c: Call) => {
    n += 1;
    b.raw
      .prepare(
        `INSERT INTO model_call (id, run_kind, run_id, step_name, agent, candidate_id, model, attempt,
           input_tokens, output_tokens, cost_amount, cost_currency, estimated, outcome, created_at)
         VALUES (?, ?, 'run_1', ?, ?, ?, 'm', 1, ?, ?, ?, 'EUR', ?, ?, ?)`,
      )
      .run(
        `mc_${n}`,
        c.Kind ?? "pipeline",
        c.Step,
        c.Agent ?? null,
        c.Candidate ?? null,
        c.Input ?? 100,
        c.Output ?? 10,
        c.Cost,
        c.Estimated ? 1 : 0,
        c.Outcome ?? "ok",
        `${c.Day}T12:00:00.000Z`,
      );
  };
  return { b, admin, call };
}

describe("REQ-DASH-008: usage and cost", () => {
  it("REQ-DASH-008 AC1, AC2, AC4: totals, every day of the range, the budget, and the estimated part", async () => {
    const { b, admin, call } = await setup();
    call({ Day: "2026-12-01", Step: "triage", Cost: 0.5, Input: 200, Output: 20 });
    call({ Day: "2026-12-03", Step: "triage", Cost: 1.5, Estimated: true });
    call({ Day: "2026-11-30", Step: "triage", Cost: 9 });
    b.raw
      .prepare(
        "INSERT INTO budget_day (day, limit_amount, spent_amount, currency) VALUES (?, 5, 2, 'EUR')",
      )
      .run("2026-12-03");
    const response = await admin.send("GET", "/admin/usage?from=2026-12-01&to=2026-12-03");
    expect(response.Status).toBe(200);
    const usage = UsageResponseSchema.parse(response.Body);
    expect(usage.Currency).toBe("EUR");
    expect(usage.Totals).toEqual({
      Calls: 2,
      InputTokens: 300,
      OutputTokens: 30,
      Cost: 2,
      EstimatedCost: 1.5,
    });
    expect(usage.Days.map((day) => [day.Day, day.Calls, day.Cost, day.Budget])).toEqual([
      ["2026-12-01", 1, 0.5, null],
      ["2026-12-02", 0, 0, null],
      ["2026-12-03", 1, 1.5, 5],
    ]);
  });

  it("REQ-DASH-008 AC3: breaks totals down by step and agent, with invalid and repair shares and cost per opportunity", async () => {
    const { b, admin, call } = await setup();
    seedOpportunity(b.raw, { Id: "o_a" });
    seedOpportunity(b.raw, { Id: "o_b" });
    const day = "2026-12-14";
    call({
      Day: day,
      Step: "market_analysis",
      Agent: "MarketAnalysis",
      Candidate: "cand_o_a",
      Cost: 1,
    });
    call({
      Day: day,
      Step: "market_analysis",
      Agent: "MarketAnalysis",
      Candidate: "cand_o_a",
      Cost: 1,
      Outcome: "invalid-output",
    });
    call({ Day: day, Step: "competition", Agent: "Competition", Candidate: "cand_o_b", Cost: 4 });
    call({ Day: day, Step: "triage", Kind: "processing", Cost: 0.25 });
    b.raw
      .prepare("UPDATE agent_output SET envelope_json = ?, created_at = ? WHERE id = 'ao_o_a'")
      .run(
        JSON.stringify({ Model: "m", PromptVersion: "p", Output: {}, Repairs: ["code-fence"] }),
        `${day}T12:00:00.000Z`,
      );
    b.raw
      .prepare("UPDATE agent_output SET created_at = ? WHERE id = 'ao_o_b'")
      .run(`${day}T12:00:00.000Z`);

    const usage = UsageResponseSchema.parse(
      (await admin.send("GET", `/admin/usage?from=${day}&to=${day}`)).Body,
    );
    expect(usage.Steps.map((step) => [step.Step, step.Calls, step.Cost])).toEqual([
      ["competition", 1, 4],
      ["market_analysis", 2, 2],
      ["triage", 1, 0.25],
    ]);
    expect(
      usage.Agents.map((agent) => [agent.Agent, agent.Calls, agent.InvalidShare, agent.RepairRate]),
    ).toEqual([
      ["Competition", 1, 0, null],
      ["MarketAnalysis", 2, 0.5, null],
    ]);
    expect(usage.PerOpportunity).toEqual({ Count: 2, Mean: 3, Median: 3 });
  });

  it("REQ-DASH-008 AC3: the repair rate is the share of an agent's outputs that needed a repair", async () => {
    const { b, admin, call } = await setup();
    seedOpportunity(b.raw, { Id: "o_a" });
    seedOpportunity(b.raw, { Id: "o_b" });
    const day = "2026-12-14";
    // The pipeline stores the step name with a call and the agent name with an output.
    call({ Day: day, Step: "research_analyst", Agent: "research_analyst", Cost: 1 });
    b.raw
      .prepare("UPDATE agent_output SET envelope_json = ?, created_at = ? WHERE id = 'ao_o_a'")
      .run(
        JSON.stringify({ Model: "m", PromptVersion: "p", Output: {}, Repairs: ["code-fence"] }),
        `${day}T12:00:00.000Z`,
      );
    b.raw
      .prepare("UPDATE agent_output SET created_at = ? WHERE id = 'ao_o_b'")
      .run(`${day}T12:00:00.000Z`);
    const usage = UsageResponseSchema.parse(
      (await admin.send("GET", `/admin/usage?from=${day}&to=${day}`)).Body,
    );
    expect(usage.Agents).toMatchObject([{ Agent: "ResearchAnalyst", RepairRate: 0.5 }]);
  });

  it("REQ-DASH-008 AC1: defaults to the last 30 days and refuses a range over 92 days", async () => {
    const { admin } = await setup();
    const usage = UsageResponseSchema.parse((await admin.send("GET", "/admin/usage")).Body);
    expect([usage.From, usage.To, usage.Days.length]).toEqual(["2026-11-15", "2026-12-14", 30]);
    expect((await admin.send("GET", "/admin/usage?from=2026-01-01&to=2026-12-01")).Status).toBe(
      400,
    );
  });

  it("REQ-DASH-008 AC5: only admins see it, and it names no user", async () => {
    const { b, admin, call } = await setup();
    call({ Day: "2026-12-14", Step: "triage", Cost: 1 });
    const analyst = await b.addUser(admin, "a@example.com", "analyst");
    expect((await analyst.send("GET", "/admin/usage")).Status).toBe(404);
    const text = (await admin.send("GET", "/admin/usage")).Text;
    expect(text).not.toMatch(/User|Email|@example/u);
  });

  it("REQ-DASH-008: every read stays on an index of its range", () => {
    const { raw } = bench();
    for (const sql of USAGE_QUERIES) {
      const plan = raw
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all("2026-12-01T00:00:00.000Z", "2026-12-02T00:00:00.000Z")
        .map((step) => String(Object.values(step).at(-1)))
        .join(" | ");
      expect(plan, sql).not.toMatch(/SCAN (model_call|agent_output)\b(?! USING)/u);
    }
  });
});
