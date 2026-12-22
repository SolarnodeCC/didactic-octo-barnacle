import { MarketAnalysisOutputSchema, OpportunityScoreSchema } from "@roi/models";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleCandidateRun } from "./run-consumer.js";
import { stubStep, type AgentStep } from "./steps.js";
import { candidateRunEnvelope } from "../queue/deps.js";
import { createHarness, type Harness } from "../test/harness.js";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("REQ-TEST-003: unexpected network fetch"))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const NOW = "2026-11-23T10:00:00.000Z";
const CANDIDATE = "cand_1";
const PUBLICATION = "pub_1";

/** One publication with one extracted candidate, as extraction stores them. */
function seedCandidate(h: Harness): void {
  const sql = (statement: string, ...values: unknown[]) =>
    h.Database.Raw.prepare(statement).run(...values);
  sql(
    `INSERT INTO publication (id, title, abstract, completeness, created_at, updated_at)
     VALUES (?, 'Task switching and focus loss', 'Frequent switching between tasks reduced sustained focus.', 'complete', ?, ?)`,
    PUBLICATION,
    NOW,
    NOW,
  );
  sql(
    `INSERT INTO extraction_result (id, publication_id, run_id, model, prompt_version, input_mode,
       confidence, candidate_count, created_at)
     VALUES ('ext_1', ?, 'prun_1', 'm', 'extraction@4', 'abstract', 0.7, 1, ?)`,
    PUBLICATION,
    NOW,
  );
  sql(
    `INSERT INTO candidate (id, publication_id, extraction_result_id, finding, evidence_quote,
       customer, customer_quote, created_at)
     VALUES (?, ?, 'ext_1', 'Task switching reduces focus.',
       'Frequent switching between tasks reduced sustained focus.', 'knowledge workers',
       'knowledge workers', ?)`,
    CANDIDATE,
    PUBLICATION,
    NOW,
  );
}

function setup(steps: Partial<Record<string, AgentStep>> = {}): Harness {
  const h = createHarness({}, { Candidate: { Steps: steps } });
  h.Clock.Now = NOW;
  seedCandidate(h);
  return h;
}

const rows = (h: Harness, sql: string, ...values: unknown[]) =>
  h.Database.Raw.prepare(sql).all(...values) as Array<Record<string, unknown>>;

describe("REQ-PROC-007: the candidate pipeline with stub steps", () => {
  it("REQ-PROC-007: AC1 runs every step in order, stores each output with its evidence, and scores the opportunity", async () => {
    const h = setup();
    expect(await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "slice_1"))).toBe(
      "started",
    );

    const [workflow] = h.Workflows;
    expect(workflow?.Id).toBe(`pr_${CANDIDATE}`);
    expect(workflow?.Error).toBeUndefined();
    // Research Analyst and Problem Discovery first, the three in parallel, then the rest.
    expect(workflow?.Steps.slice(0, 2)).toEqual(["research_analyst", "problem_discovery"]);
    expect([...(workflow?.Steps.slice(2, 5) ?? [])].sort()).toEqual([
      "competition",
      "market_analysis",
      "relevance",
    ]);
    expect(workflow?.Steps.slice(5)).toEqual(["startup_generator", "scoring"]);

    expect(
      rows(h, "SELECT step_name, status FROM pipeline_step ORDER BY step_name").map(
        (row) => `${String(row.step_name)}:${String(row.status)}`,
      ),
    ).toEqual([
      "competition:complete",
      "market_analysis:complete",
      "problem_discovery:complete",
      "relevance:complete",
      "research_analyst:complete",
      "scoring:complete",
      "startup_generator:complete",
    ]);
    const outputs = rows(h, "SELECT id, agent, envelope_json FROM agent_output ORDER BY agent");
    expect(outputs.map((row) => row.agent)).toEqual([
      "Competition",
      "MarketAnalysis",
      "ProblemDiscovery",
      "Relevance",
      "ResearchAnalyst",
      "StartupGenerator",
    ]);
    const envelope = JSON.parse(String(outputs[4]?.envelope_json)) as Record<string, unknown>;
    expect(envelope).toMatchObject({
      Agent: "ResearchAnalyst",
      RunId: `pr_${CANDIDATE}`,
      PublicationId: PUBLICATION,
      CandidateId: CANDIDATE,
      Model: "stub",
      PromptVersion: "example",
      InputMode: "abstract",
    });
    // The example's publication quote names the run's publication.
    expect(
      rows(
        h,
        "SELECT kind, publication_id FROM evidence WHERE kind = 'publication-quote' ORDER BY id",
      ).every((row) => row.publication_id === PUBLICATION),
    ).toBe(true);
    expect(h.Count("evidence")).toBe(7);

    const [opportunity] = rows(
      h,
      "SELECT pipeline_status, current_score_id FROM opportunity WHERE candidate_id = ?",
      CANDIDATE,
    );
    expect(opportunity?.pipeline_status).toBe("complete");
    const [score] = rows(
      h,
      `SELECT s.id, s.final_score, s.band, s.weighted_sum, s.estimate_based, m.version
       FROM score s JOIN score_model m ON m.id = s.score_model_id`,
    );
    expect(score).toMatchObject({
      id: opportunity?.current_score_id,
      final_score: 71,
      band: "High",
      weighted_sum: 71.0275,
      estimate_based: 1,
      version: "v1",
    });
    expect(rows(h, "SELECT status, processing_run_id FROM pipeline_run")).toEqual([
      { status: "complete", processing_run_id: "slice_1" },
    ]);
    expect(
      OpportunityScoreSchema.parse({
        ModelVersion: "v1",
        Categories: JSON.parse(
          String(rows(h, "SELECT categories_json FROM score")[0]?.categories_json),
        ) as unknown,
        WeightedSum: 71.0275,
        OpportunityScore: 71,
        Band: "High",
        Labels: ["estimate-based"],
      }),
    ).toBeTruthy();
  });

  it("REQ-SCORE-004: AC1 REQ-SCORE-008: AC5 the score keeps the fields and evidence it read and the readiness of its outputs", async () => {
    const h = setup();
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));

    const [score] = rows(h, "SELECT explanation_json, readiness_json FROM score");
    const explanation = z
      .record(
        z.string(),
        z.object({
          Value: z.number(),
          Fields: z.array(z.object({ Field: z.string(), Evidence: z.array(z.unknown()) })),
        }),
      )
      .parse(JSON.parse(String(score?.explanation_json)));
    expect(explanation.MarketPotential?.Value).toBe(76.11);
    expect(explanation.MarketPotential?.Fields.map((field) => field.Field)).toEqual([
      "SAM",
      "GrowthRate",
      "PainLevel",
    ]);
    const competitors = explanation.CompetitiveGap?.Fields.find(
      (field) => field.Field === "Competitors",
    );
    expect(competitors?.Evidence).toEqual([
      expect.objectContaining({ Field: "Competitors", Kind: "none-found" }),
    ]);
    expect(JSON.parse(String(score?.readiness_json))).toEqual({
      Levels: { Problem: "E2", Customer: "E2", Market: "E1", ReasonToWin: "E1", WhyNow: "E0" },
      Label: "assumed",
    });
  });

  it("REQ-SCORE-005: AC1 an opportunity whose category cannot be derived stays incomplete and the step names the category", async () => {
    const stub = stubStep("market_analysis");
    const zeroSam: AgentStep = {
      ...stub,
      async run(input) {
        const result = await stub.run(input);
        const output = MarketAnalysisOutputSchema.parse(result.Output);
        return {
          ...result,
          Output: {
            ...output,
            SAM: {
              ...output.SAM,
              Low: { Amount: 0, Currency: "EUR" },
              High: { Amount: 0, Currency: "EUR" },
            },
          },
        };
      },
    };
    const h = setup({ market_analysis: zeroSam });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));

    expect(h.Count("score")).toBe(0);
    expect(
      rows(
        h,
        "SELECT pipeline_status, current_score_id FROM opportunity WHERE candidate_id = ?",
        CANDIDATE,
      ),
    ).toEqual([{ pipeline_status: "incomplete", current_score_id: null }]);
    const [step] = rows(
      h,
      "SELECT status, error_json FROM pipeline_step WHERE step_name = 'scoring'",
    );
    expect(step?.status).toBe("complete");
    expect(JSON.parse(String(step?.error_json))).toEqual({
      Note: "incomplete: MarketPotential: the SAM cannot be converted to a positive amount in EUR (EUR)",
    });
    expect(rows(h, "SELECT status FROM pipeline_run")).toEqual([{ status: "incomplete" }]);
  });

  it("REQ-PROC-007: AC1 a repeated run repeats no step and adds no output", async () => {
    const h = setup();
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));
    // The same Workflow instance replayed, as after a restart of the Workflow.
    await h.Deps.Candidate?.Workflow.create({
      id: `pr_${CANDIDATE}`,
      params: { PipelineRunId: `pr_${CANDIDATE}` },
    });
    expect(h.Count("agent_output")).toBe(6);
    expect(h.Count("score")).toBe(1);
    // A second message for a scored candidate starts nothing.
    expect(
      await handleCandidateRun(h.Deps, {
        ...candidateRunEnvelope(CANDIDATE),
        MessageId: "candidate:again",
      }),
    ).toBe("already-scored");
    expect(h.Workflows).toHaveLength(2);
  });

  it("REQ-PROC-007: AC4 a replaced step changes its output and nothing else in the pipeline", async () => {
    const stub = stubStep("relevance");
    const replaced: AgentStep = {
      ...stub,
      async run(input) {
        const result = await stub.run(input);
        const output = result.Output as { TechnicalFeasibility: number };
        return {
          ...result,
          Model: "@cf/example/relevance-model",
          PromptVersion: "relevance@5",
          Output: { ...output, TechnicalFeasibility: 30 },
        };
      },
    };
    const h = setup({ relevance: replaced });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));

    expect(h.Workflows[0]?.Error).toBeUndefined();
    expect(h.Count("agent_output")).toBe(6);
    const [relevance] = rows(h, "SELECT envelope_json FROM agent_output WHERE agent = 'Relevance'");
    expect(JSON.parse(String(relevance?.envelope_json))).toMatchObject({
      Model: "@cf/example/relevance-model",
      PromptVersion: "relevance@5",
    });
    // 60 x 20 + 76.11 x 25 + 50 x 20 + 30 x 15 + 90 x 20 = 6352.75, so the score follows the
    // replaced output: 63.5275 rounds to 64.
    expect(rows(h, "SELECT final_score, band FROM score")).toEqual([
      { final_score: 64, band: "Medium" },
    ]);
  });

  it("REQ-PROC-007, REQ-AGENT-007 AC4: a failed step is recorded and leaves the opportunity incomplete and unscored", async () => {
    const failing: AgentStep = {
      ...stubStep("competition"),
      run: () => Promise.reject(new Error("the competition agent is not available")),
    };
    const h = setup({ competition: failing });
    expect(await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE))).toBe("started");

    expect(h.Workflows[0]?.Error).toBeInstanceOf(Error);
    expect(
      rows(h, "SELECT status, error_json FROM pipeline_step WHERE step_name = 'competition'"),
    ).toEqual([
      {
        status: "failed",
        error_json: JSON.stringify({ Error: "the competition agent is not available" }),
      },
    ]);
    expect(rows(h, "SELECT pipeline_status, current_score_id FROM opportunity")).toEqual([
      { pipeline_status: "incomplete", current_score_id: null },
    ]);
    expect(h.Count("score")).toBe(0);
  });

  it("REQ-NFR-008: AC1 each log line of a candidate run carries the pipeline run, candidate, publication, and opportunity IDs", async () => {
    const failing: AgentStep = {
      ...stubStep("relevance"),
      run: () => Promise.reject(new Error("the relevance agent is not available")),
    };
    const h = setup({ relevance: failing });
    const logs: Array<{ Event: string; Fields: Record<string, unknown> }> = [];
    h.Deps.Log = (event, fields) => logs.push({ Event: event, Fields: fields });
    expect(await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE))).toBe("started");

    const opportunity = rows(h, "SELECT id FROM opportunity")[0]?.id;
    expect(opportunity).toMatch(/^opp_/);
    const runLines = logs.filter((line) => line.Event !== "candidate.started");
    expect(runLines.map((line) => line.Event)).toEqual(
      expect.arrayContaining(["candidate.step_done", "candidate.step_failed"]),
    );
    for (const line of runLines) {
      expect(line.Fields).toMatchObject({
        pipelineRunId: `pr_${CANDIDATE}`,
        candidateId: CANDIDATE,
        publicationId: PUBLICATION,
        opportunityId: opportunity,
      });
    }
    expect(runLines.find((line) => line.Event === "candidate.step_failed")?.Fields).toMatchObject({
      step: "relevance",
      reason: "error",
    });
    // No line carries publication text.
    expect(JSON.stringify(logs)).not.toContain("switching between tasks");
  });

  it("REQ-AGENT-016: any failed step is recorded for the re-drive, an unexpected error as transient", async () => {
    const failing: AgentStep = {
      ...stubStep("competition"),
      run: () => Promise.reject(new Error("D1_ERROR: database is locked")),
    };
    const h = setup({ competition: failing });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));

    expect(
      rows(
        h,
        "SELECT item_kind, item_id, step, failure_class, last_model, last_prompt_version FROM redrive",
      ),
    ).toEqual([
      {
        item_kind: "candidate",
        item_id: CANDIDATE,
        step: "competition",
        failure_class: "transient",
        last_model: null,
        last_prompt_version: null,
      },
    ]);
  });

  it("REQ-AGENT-016: a failed parallel step lets its siblings finish and store their outputs", async () => {
    const failing: AgentStep = {
      ...stubStep("competition"),
      run: () => Promise.reject(new Error("the competition agent is not available")),
    };
    const slow: AgentStep = {
      ...stubStep("relevance"),
      run: async (input) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return stubStep("relevance").run(input);
      },
    };
    const h = setup({ competition: failing, relevance: slow });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));

    // The run ended with the failure, after Relevance stored its output, so a re-drive repeats
    // only Competition.
    expect(h.Workflows[0]?.Error).toBeInstanceOf(Error);
    expect(rows(h, "SELECT agent FROM agent_output ORDER BY agent")).toEqual([
      { agent: "MarketAnalysis" },
      { agent: "ProblemDiscovery" },
      { agent: "Relevance" },
      { agent: "ResearchAnalyst" },
    ]);
    expect(h.Workflows[0]?.Steps).not.toContain("startup_generator");
  });

  it("REQ-ADM-002: AC1 an admin rerun is a new run that reuses the completed steps and repeats only the failed ones", async () => {
    let down = true;
    const flaky: AgentStep = {
      ...stubStep("competition"),
      run: (input) =>
        down
          ? Promise.reject(new Error("the competition agent is not available"))
          : stubStep("competition").run(input),
    };
    const h = setup({ competition: flaky });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));
    down = false;
    // The rerun as the admin API stores it (ADR 0166).
    h.Database.Raw.prepare(
      `INSERT INTO pipeline_run (id, candidate_id, status, started_at, rerun_of, reuse_completed)
       VALUES ('pr_rerun', ?, 'running', ?, ?, 1)`,
    ).run(CANDIDATE, NOW, `pr_${CANDIDATE}`);
    await h.Deps.Candidate?.Workflow.create({
      id: "pr_rerun",
      params: { PipelineRunId: "pr_rerun" },
    });

    expect(rows(h, "SELECT agent, pipeline_run_id FROM agent_output ORDER BY agent")).toEqual([
      { agent: "Competition", pipeline_run_id: "pr_rerun" },
      { agent: "MarketAnalysis", pipeline_run_id: `pr_${CANDIDATE}` },
      { agent: "ProblemDiscovery", pipeline_run_id: `pr_${CANDIDATE}` },
      { agent: "Relevance", pipeline_run_id: `pr_${CANDIDATE}` },
      { agent: "ResearchAnalyst", pipeline_run_id: `pr_${CANDIDATE}` },
      { agent: "StartupGenerator", pipeline_run_id: "pr_rerun" },
    ]);
    expect(
      rows(
        h,
        "SELECT step_name FROM pipeline_step WHERE pipeline_run_id = 'pr_rerun' AND status = 'complete' ORDER BY step_name",
      ),
    ).toEqual([
      { step_name: "competition" },
      { step_name: "scoring" },
      { step_name: "startup_generator" },
    ]);
    // AC3: the earlier run and its failed step stay in the history.
    expect(
      rows(
        h,
        "SELECT status FROM pipeline_step WHERE pipeline_run_id = ? AND step_name = 'competition'",
        `pr_${CANDIDATE}`,
      ),
    ).toEqual([{ status: "failed" }]);
    expect(rows(h, "SELECT pipeline_status FROM opportunity")).toEqual([
      { pipeline_status: "complete" },
    ]);
    expect(h.Count("score")).toBe(1);
  });

  it("REQ-ADM-002: AC2, AC3 a rerun from the start repeats every step and keeps the earlier outputs and score", async () => {
    const h = setup();
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));
    h.Clock.Now = "2026-11-24T10:00:00.000Z";
    h.Database.Raw.prepare(
      `INSERT INTO pipeline_run (id, candidate_id, status, started_at, rerun_of, reuse_completed)
       VALUES ('pr_fresh', ?, 'running', ?, ?, 0)`,
    ).run(CANDIDATE, h.Clock.Now, `pr_${CANDIDATE}`);
    await h.Deps.Candidate?.Workflow.create({
      id: "pr_fresh",
      params: { PipelineRunId: "pr_fresh" },
    });
    expect(h.Count("agent_output")).toBe(12);
    expect(h.Count("score")).toBe(2);
    const [opportunity] = rows(h, "SELECT current_score_id FROM opportunity");
    const [latest] = rows(h, "SELECT id FROM score ORDER BY created_at DESC, rowid DESC LIMIT 1");
    expect(opportunity?.current_score_id).toBe(latest?.id);
  });

  it("REQ-PROC-007: AC1 an output that breaks its contract is not stored", async () => {
    const broken: AgentStep = {
      ...stubStep("market_analysis"),
      run: async (input) => ({
        ...(await stubStep("market_analysis").run(input)),
        Output: { TAM: "large" },
      }),
    };
    const h = setup({ market_analysis: broken });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));
    expect(rows(h, "SELECT agent FROM agent_output WHERE agent = 'MarketAnalysis'")).toEqual([]);
    expect(rows(h, "SELECT status FROM pipeline_step WHERE step_name = 'market_analysis'")).toEqual(
      [{ status: "failed" }],
    );
  });

  it("REQ-AGENT-008: AC1 an output without the evidence its contract requires is not stored, as a content failure (ADR 0150)", async () => {
    const unsourced: AgentStep = {
      ...stubStep("problem_discovery"),
      run: async (input) => ({ ...(await stubStep("problem_discovery").run(input)), Evidence: [] }),
    };
    const h = setup({ problem_discovery: unsourced });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE));
    expect(rows(h, "SELECT agent FROM agent_output WHERE agent = 'ProblemDiscovery'")).toEqual([]);
    expect(
      rows(h, "SELECT status FROM pipeline_step WHERE step_name = 'problem_discovery'"),
    ).toEqual([{ status: "failed" }]);
    expect(
      rows(h, "SELECT error_json FROM pipeline_step WHERE step_name = 'problem_discovery'")[0]
        ?.error_json,
    ).toContain("Problem: the contract requires evidence and the output has none");
    expect(rows(h, "SELECT step, failure_class, last_model FROM redrive")).toEqual([
      { step: "problem_discovery", failure_class: "content", last_model: "stub" },
    ]);
  });

  it("REQ-DATA-008: AC2 a candidate of a retracted publication is not run", async () => {
    const h = setup();
    h.Database.Raw.prepare("UPDATE publication SET retracted = 1").run();
    expect(await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE))).toBe("hidden");
    expect(h.Workflows).toEqual([]);
    expect(h.Count("opportunity")).toBe(0);
  });
});
