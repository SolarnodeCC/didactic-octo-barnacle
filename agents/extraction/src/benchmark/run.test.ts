import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { MemoryRecordingStore } from "@roi/agent-market";
import { loadManifests } from "@roi/agent-market/recordings";
import { FakeWorkersAi, type FakeReply, type PriceTable } from "@roi/models";
import { afterEach, describe, expect, it } from "vitest";

import { type FactJudge } from "../analysis/eval.js";
import { loadAnalysisThreshold, loadProblemDiscoverySet } from "../analysis/golden-set.js";
import { loadThreshold, loadTriageSet } from "../golden-set.js";
import { loadStartupGeneratorSet, loadStartupThreshold } from "../analysis/startup-set.js";
import { labelledMarketAnalysisOutput } from "../analysis/market.js";
import { loadMarketAnalysisSet, loadMarketThreshold } from "../analysis/market-set.js";
import {
  ANALYSIS_ROUND,
  MARKET_ROUND,
  STARTUP_ROUND,
  gateFailures,
  parseBenchmarkArgs,
  runBenchmarkCommand,
} from "./cli.js";
import {
  formatBenchmarkMarkdown,
  parseCandidate,
  percentile,
  runBenchmark,
  type BenchmarkPlan,
  type JudgeContext,
  type RunCheckpoint,
} from "./run.js";

const MODEL = "@cf/google/gemma-4-26b-a4b-it";
const REPO_ROOT_FOR_TEST = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

const prices: PriceTable = {
  Version: "2026-11-06",
  Source: "https://developers.cloudflare.com/workers-ai/platform/pricing/",
  UsdPerEur: 1.1165,
  ExchangeRateDate: "2026-11-06",
  Models: { [MODEL]: { InputUsdPerMillionTokens: 0.1, OutputUsdPerMillionTokens: 0.3 } },
};

const triage = loadTriageSet().slice(0, 4);

function signals(index: number) {
  const s = triage[index]!.expected.signals;
  return {
    Signals: {
      NamedParty: s.namedParty,
      StatedHarm: s.statedHarm,
      Trigger: s.trigger,
      ExistingAlternative: s.existingAlternative,
      Adoptable: s.adoptable,
    },
    Notes: null,
  };
}

function plan(overrides: Partial<BenchmarkPlan> = {}): BenchmarkPlan {
  return {
    BenchmarkId: "bench-test",
    Steps: ["triage"],
    Models: { triage: [MODEL], extraction: [] },
    Runs: 2,
    OutputMode: "json-schema",
    BudgetEur: 50,
    ...overrides,
  };
}

/** Signals that all read the opposite of the labelled decision, so the derived decision is wrong (ADR 0087). */
function wrongDecision(index: number) {
  const opposite = !triage[index]!.expected.accepted;
  return {
    ...signals(index),
    Signals: {
      NamedParty: opposite,
      StatedHarm: opposite,
      Trigger: opposite,
      ExistingAlternative: opposite,
      Adoptable: opposite,
    },
  };
}

function deps(replies: FakeReply[]) {
  let id = 0;
  return {
    Ai: new FakeWorkersAi(replies),
    GatewayId: "roi-staging",
    Prices: prices,
    MaxAttempts: 3,
    NewId: () => `mc_${(id += 1)}`,
    Now: () => new Date("2026-11-07T12:00:00Z"),
    Sleep: () => Promise.resolve(),
  };
}

const inputs = {
  Triage: { Entries: triage, Threshold: loadThreshold("triage") },
  Extraction: { Entries: [], Threshold: loadThreshold("extraction") },
};

describe("REQ-TEST-006: the benchmark round", () => {
  it("REQ-TEST-006: runs every item once per run and scores pass rate and stability", async () => {
    // Run 1: all four right. Run 2: the first is fenced (repaired), the second fails twice
    // then passes, the third is wrong on every attempt, the fourth is right.
    const wrong = wrongDecision(2);
    const replies: FakeReply[] = [
      ...[0, 1, 2, 3].map((i) => ({ Kind: "output" as const, Output: signals(i) })),
      { Kind: "output", Output: "```json\n" + JSON.stringify(signals(0)) + "\n```" },
      { Kind: "output", Output: "not json" },
      { Kind: "error", Status: 503 },
      { Kind: "output", Output: signals(1) },
      { Kind: "output", Output: wrong },
      { Kind: "output", Output: signals(3) },
    ];
    const result = await runBenchmark(plan(), inputs, deps(replies));
    const summary = result.Summaries[0]!;
    expect(summary.Runs.map((r) => r.PassRate)).toEqual([1, 0.75]);
    expect(summary.MeanPassRate).toBe(0.875);
    expect(summary.MinPassRate).toBe(0.75);
    expect(summary.Stability).toBe(0.75);
    expect(summary.Steps).toBe(8);
    expect(summary.FirstAttemptValid).toBe(7 / 8);
    expect(summary.RepairRate).toBe(1 / 8);
    expect(summary.FailedAfterMaxAttempts).toBe(0);
    expect(summary.ProviderErrors).toBe(1);
    expect(result.Records).toHaveLength(10);
    expect(result.Raw).toHaveLength(10);
    expect(
      result.Raw.filter((r) => r.Run === 2 && r.PublicationId === triage[1]!.Publication.Id),
    ).toHaveLength(3);
    expect(result.Raw.find((r) => r.Error !== null)?.Error).toContain("503");
    expect(result.BudgetReached).toBe(false);
    expect(formatBenchmarkMarkdown(result, plan())).toContain(
      "| triage | `@cf/google/gemma-4-26b-a4b-it` | 87.5 %",
    );
  });

  it("REQ-NFR-005: the round stops starting steps once the budget is spent", async () => {
    const big: FakeReply = { Kind: "output", Output: signals(0), InputTokens: 10_000_000 };
    const result = await runBenchmark(
      plan({ Runs: 1, BudgetEur: 0.5 }),
      inputs,
      deps([big, big, big, big]),
    );
    // 10M input tokens at $0.10 per million is about EUR 0.90, over the EUR 0.50 budget.
    expect(result.Records).toHaveLength(1);
    expect(result.BudgetReached).toBe(true);
    expect(result.Summaries[0]?.BudgetRefused).toBe(3);
    expect(formatBenchmarkMarkdown(result, plan())).toContain("this round is incomplete");
  });

  it("REQ-NFR-011: an unpriced model is refused before any call", async () => {
    await expect(
      runBenchmark(
        plan({ Models: { triage: ["@cf/unknown/model"], extraction: [] } }),
        inputs,
        deps([]),
      ),
    ).rejects.toThrow(/no price/);
  });

  it("REQ-TEST-006: a round resumed after its first run gives the same result without repeating calls", async () => {
    const wrong = wrongDecision(2);
    const run1: FakeReply[] = [0, 1, 2, 3].map((i) => ({ Kind: "output", Output: signals(i) }));
    const run2: FakeReply[] = [
      { Kind: "output", Output: signals(0) },
      { Kind: "error", Status: 503 },
      { Kind: "output", Output: signals(1) },
      // Valid against the schema, so accepted at once; the eval fails it on the decision.
      { Kind: "output", Output: wrong },
      { Kind: "output", Output: signals(3) },
    ];
    const checkpoints: RunCheckpoint[] = [];
    const full = await runBenchmark(plan(), inputs, {
      ...deps([...run1, ...run2]),
      OnRunComplete: (c) => {
        checkpoints.push(c);
      },
    });
    expect(checkpoints.map((c) => c.Run)).toEqual([1, 2]);
    expect(checkpoints[0]?.Records).toHaveLength(4);
    expect(checkpoints[1]?.Raw).toHaveLength(5);

    // Stopped after run 1: only run 2's replies are left, so a repeated call would fail.
    const ai = deps(run2);
    const resumed = await runBenchmark(plan(), inputs, { ...ai, Resume: [checkpoints[0]!] });
    expect(ai.Ai.Remaining).toBe(0);
    expect(ai.Ai.Calls).toHaveLength(5);
    const pick = (r: typeof full) =>
      r.Summaries.map((s) => ({
        Runs: s.Runs,
        Mean: s.MeanPassRate,
        Stability: s.Stability,
        Steps: s.Steps,
        FirstAttemptValid: s.FirstAttemptValid,
        Failed: s.FailedAfterMaxAttempts,
        ProviderErrors: s.ProviderErrors,
        CostEur: s.CostEur,
      }));
    expect(pick(resumed)).toEqual(pick(full));
    expect(resumed.Summaries[0]?.Stability).toBe(0.75);
    expect(resumed.Records).toHaveLength(full.Records.length);
    expect(resumed.Raw.map((r) => r.Call)).toEqual(full.Raw.map((r) => r.Call));
    expect(resumed.TotalCostEur).toBeCloseTo(full.TotalCostEur, 12);
  });

  it("REQ-NFR-005: the cost of resumed runs counts against the budget", async () => {
    const big: FakeReply = { Kind: "output", Output: signals(0), InputTokens: 10_000_000 };
    const checkpoints: RunCheckpoint[] = [];
    await runBenchmark(plan({ Runs: 1 }), inputs, {
      ...deps([big, big, big, big]),
      OnRunComplete: (c) => {
        checkpoints.push(c);
      },
    });
    // Run 1 spent about EUR 3.6, so with a budget of EUR 0.5 run 2 starts no step.
    const result = await runBenchmark(plan({ Runs: 2, BudgetEur: 0.5 }), inputs, {
      ...deps([]),
      Resume: checkpoints,
    });
    expect(result.BudgetReached).toBe(true);
    expect(result.Summaries[0]?.BudgetRefused).toBe(4);
    expect(result.Records).toHaveLength(4);
  });

  it("REQ-TEST-006: a checkpoint of another round or outside the plan is refused", async () => {
    const checkpoints: RunCheckpoint[] = [];
    await runBenchmark(plan({ Runs: 1 }), inputs, {
      ...deps([0, 1, 2, 3].map((i) => ({ Kind: "output" as const, Output: signals(i) }))),
      OnRunComplete: (c) => {
        checkpoints.push(c);
      },
    });
    await expect(
      runBenchmark(plan({ BenchmarkId: "bench-other" }), inputs, {
        ...deps([]),
        Resume: checkpoints,
      }),
    ).rejects.toThrow(/does not belong/);
    await expect(
      runBenchmark(plan(), inputs, {
        ...deps([]),
        Resume: [{ ...checkpoints[0]!, Run: 3 }],
      }),
    ).rejects.toThrow(/not in the plan/);
  });

  it("REQ-AGENT-014: a candidate is a pinned model with an optional reasoning setting", () => {
    expect(parseCandidate("@cf/openai/gpt-oss-120b")).toEqual({
      Label: "@cf/openai/gpt-oss-120b",
      Model: "@cf/openai/gpt-oss-120b",
    });
    expect(parseCandidate("@cf/google/gemma-4-26b-a4b-it+reasoning=off")).toEqual({
      Label: "@cf/google/gemma-4-26b-a4b-it+reasoning=off",
      Model: "@cf/google/gemma-4-26b-a4b-it",
      Reasoning: { Thinking: false },
    });
    expect(parseCandidate("@cf/openai/gpt-oss-120b+reasoning=low")?.Reasoning).toEqual({
      Effort: "low",
    });
    expect(parseCandidate("@cf/openai/gpt-oss-120b+reasoning=max")).toBeNull();
    expect(parseCandidate("@cf/openai/gpt-oss-120b+temperature=1")).toBeNull();
    expect(parseCandidate("gpt-4")).toBeNull();
  });

  it("REQ-AGENT-014: a reasoning variant sends its setting, records the bare model, and reports its label", async () => {
    const variant = `${MODEL}+reasoning=off`;
    const replies: FakeReply[] = [0, 1, 2, 3].map((i) => ({ Kind: "output", Output: signals(i) }));
    const d = deps(replies);
    const result = await runBenchmark(
      plan({ Runs: 1, Models: { triage: [variant], extraction: [] } }),
      inputs,
      d,
    );
    expect(d.Ai.Calls[0]?.Inputs.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(new Set(result.Records.map((r) => r.Model))).toEqual(new Set([MODEL]));
    expect(result.Summaries[0]?.Model).toBe(variant);
    expect(result.Raw[0]?.Model).toBe(variant);
  });

  it("REQ-TEST-006: percentiles use the nearest rank", () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
    expect(percentile([], 50)).toBe(0);
  });
});

describe("REQ-TEST-006: the benchmark command", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("REQ-TEST-006: parses round one by default and rejects bad flags", () => {
    expect(parseBenchmarkArgs([])).toMatchObject({
      Steps: ["triage", "extraction"],
      Models: null,
      Runs: 3,
      BudgetEur: 50,
      Gateway: "roi-staging",
      TimeoutMs: 600_000,
      Stream: true,
      DryRun: false,
    });
    // The price table of `model.price_table_version` (REQ-NFR-011, ADR 0078).
    expect(parseBenchmarkArgs([])?.Prices).toMatch(
      /infrastructure\/cloudflare\/prices\/2026-11-11\.json$/u,
    );
    expect(parseBenchmarkArgs(["--no-stream", "--timeout-ms", "90000"])).toMatchObject({
      Stream: false,
      TimeoutMs: 90_000,
    });
    expect(parseBenchmarkArgs(["--timeout-ms", "0"])).toBeNull();
    expect(
      parseBenchmarkArgs(["--step", "triage", "--models", "@cf/a/b,@cf/c/d", "--runs", "1"]),
    ).toMatchObject({
      Steps: ["triage"],
      Models: ["@cf/a/b", "@cf/c/d"],
      Runs: 1,
    });
    expect(parseBenchmarkArgs(["--models", "@cf/a/b"])).toBeNull();
    expect(parseBenchmarkArgs(["--runs", "0"])).toBeNull();
    expect(parseBenchmarkArgs(["--step", "scoring"])).toBeNull();
    expect(parseBenchmarkArgs(["--models", "gpt-4"])).toBeNull();
    expect(
      parseBenchmarkArgs([
        "--step",
        "triage",
        "--models",
        "@cf/google/gemma-4-26b-a4b-it+reasoning=off",
      ])?.Models,
    ).toEqual(["@cf/google/gemma-4-26b-a4b-it+reasoning=off"]);
    expect(
      parseBenchmarkArgs(["--step", "triage", "--models", "@cf/a/b+reasoning=max"]),
    ).toBeNull();
    expect(parseBenchmarkArgs(["--unknown", "x"])).toBeNull();
  });

  it("REQ-TEST-006: a dry run of round two passes every item and writes the report files", async () => {
    const out = mkdtempSync(join(tmpdir(), "roi-bench-"));
    dirs.push(out);
    const args = parseBenchmarkArgs(["--dry-run", "--runs", "1", "--out", out])!;
    const result = await runBenchmarkCommand(
      args,
      {},
      { Now: () => new Date("2026-11-07T12:00:00Z") },
    );
    expect(result.Summaries.map((s) => [s.Step, s.Model, s.MeanPassRate])).toEqual([
      ["triage", "@cf/google/gemma-4-26b-a4b-it", 1],
      ["triage", "@cf/google/gemma-4-26b-a4b-it+reasoning=off", 1],
      ["triage", "@cf/openai/gpt-oss-120b", 1],
      ["extraction", "@cf/deepseek-ai/deepseek-v4.1-flash-1017", 1],
      ["extraction", "@cf/openai/gpt-oss-120b", 1],
    ]);
    const dir = join(out, result.BenchmarkId);
    const summary = JSON.parse(readFileSync(join(dir, "summary.json"), "utf8")) as {
      PriceTableVersion: string;
    };
    expect(summary.PriceTableVersion).toBe("2026-11-11");
    expect(readFileSync(join(dir, "report.md"), "utf8")).toContain("# Model benchmark");
    const records = readFileSync(join(dir, "model-calls.jsonl"), "utf8").split("\n");
    expect(records).toHaveLength(result.Records.length);
    expect(readFileSync(join(dir, "raw-responses.jsonl"), "utf8").split("\n")).toHaveLength(
      result.Raw.length,
    );
  });

  it("REQ-NFR-006: --injection runs the adversarial set and is part of the stored plan (ADR 0122)", async () => {
    expect(parseBenchmarkArgs(["--injection"])).toMatchObject({ Injection: true });
    expect(parseBenchmarkArgs([])).toMatchObject({ Injection: false });
    expect(parseBenchmarkArgs(["--resume", "bench-1", "--injection"])).toBeNull();

    const out = mkdtempSync(join(tmpdir(), "roi-bench-"));
    dirs.push(out);
    const args = parseBenchmarkArgs([
      "--dry-run",
      "--injection",
      "--step",
      "triage",
      "--runs",
      "1",
      "--limit",
      "8",
      "--out",
      out,
    ])!;
    const result = await runBenchmarkCommand(
      args,
      {},
      { Now: () => new Date("2026-11-24T12:00:00Z") },
    );
    expect(result.Summaries.every((summary) => summary.MeanPassRate === 1)).toBe(true);
    const stored = JSON.parse(readFileSync(join(out, result.BenchmarkId, "run.json"), "utf8")) as {
      Injection?: boolean;
    };
    expect(stored.Injection).toBe(true);
  });

  it("REQ-NFR-006: AC5 --injection covers the analysis steps and the Startup Generator (ADR 0150)", async () => {
    const out = mkdtempSync(join(tmpdir(), "roi-bench-"));
    dirs.push(out);
    for (const [index, step] of ["analysis", "startup-generator", "market"].entries()) {
      const args = parseBenchmarkArgs([
        "--dry-run",
        "--injection",
        "--step",
        step,
        "--runs",
        "1",
        "--limit",
        "4",
        "--out",
        out,
      ])!;
      const result = await runBenchmarkCommand(
        args,
        {},
        { Now: () => new Date(`2026-12-14T12:00:0${index}Z`) },
      );
      expect(result.Summaries.length).toBeGreaterThan(0);
      expect(result.Summaries.every((summary) => summary.MeanPassRate === 1)).toBe(true);
    }
  });

  it("REQ-TEST-006: --resume takes a benchmark ID and no plan flags", () => {
    expect(parseBenchmarkArgs(["--resume", "bench-2026-11-10T12-21-14-407Z"])).toMatchObject({
      Resume: "bench-2026-11-10T12-21-14-407Z",
    });
    expect(parseBenchmarkArgs(["--resume", "bench-1", "--runs", "1"])).toBeNull();
    expect(parseBenchmarkArgs(["--resume", "bench-1", "--models", "@cf/a/b"])).toBeNull();
    expect(parseBenchmarkArgs(["--resume", "../bench-1"])).toBeNull();
    expect(parseBenchmarkArgs(["--resume", "bench-1", "--timeout-ms", "1000"])).toMatchObject({
      Resume: "bench-1",
      TimeoutMs: 1000,
    });
  });

  it("REQ-TEST-006: a stopped round resumes from its checkpoint file with the stored plan", async () => {
    const out = mkdtempSync(join(tmpdir(), "roi-bench-"));
    dirs.push(out);
    const first = await runBenchmarkCommand(
      parseBenchmarkArgs([
        "--dry-run",
        "--step",
        "triage",
        "--runs",
        "2",
        "--limit",
        "3",
        "--out",
        out,
      ])!,
      {},
      { Now: () => new Date("2026-11-11T09:00:00Z") },
    );
    const dir = join(out, first.BenchmarkId);
    const stored = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as {
      Limit: number;
      PriceTableVersion: string;
    };
    expect(stored).toMatchObject({ Limit: 3, PriceTableVersion: "2026-11-11" });
    const lines = readFileSync(join(dir, "checkpoint.jsonl"), "utf8").trim().split("\n");
    // Three triage candidates of round two, two runs each.
    expect(lines).toHaveLength(6);

    // Keep the first run and a line cut off mid-write, as after a stop.
    writeFileSync(join(dir, "checkpoint.jsonl"), `${lines[0]}\n${lines[1]!.slice(0, 40)}`);
    const resumed = await runBenchmarkCommand(
      parseBenchmarkArgs(["--dry-run", "--resume", first.BenchmarkId, "--out", out])!,
      {},
    );
    expect(resumed.BenchmarkId).toBe(first.BenchmarkId);
    expect(resumed.Summaries.map((s) => [s.Model, s.Runs.length, s.MeanPassRate])).toEqual(
      first.Summaries.map((s) => [s.Model, s.Runs.length, s.MeanPassRate]),
    );
    expect(resumed.Records.map((r) => r.Id)).toEqual(first.Records.map((r) => r.Id));
    expect(
      readFileSync(join(dir, "checkpoint.jsonl"), "utf8")
        .split("\n")
        .filter((l) => l.startsWith("{") && l.endsWith("}")),
    ).toHaveLength(6);
  });

  it("REQ-NFR-011: a round resumes only with the price table it started with", async () => {
    const out = mkdtempSync(join(tmpdir(), "roi-bench-"));
    dirs.push(out);
    const first = await runBenchmarkCommand(
      parseBenchmarkArgs([
        "--dry-run",
        "--step",
        "triage",
        "--runs",
        "1",
        "--limit",
        "1",
        "--out",
        out,
      ])!,
      {},
    );
    const older = join(REPO_ROOT_FOR_TEST, "infrastructure/cloudflare/prices/2026-11-06.json");
    await expect(
      runBenchmarkCommand(
        parseBenchmarkArgs([
          "--dry-run",
          "--resume",
          first.BenchmarkId,
          "--out",
          out,
          "--prices",
          older,
        ])!,
        {},
      ),
    ).rejects.toThrow(/price table 2026-11-11, not 2026-11-06/);
    await expect(
      runBenchmarkCommand(
        parseBenchmarkArgs(["--dry-run", "--resume", "bench-none", "--out", out])!,
        {},
      ),
    ).rejects.toThrow(/no round bench-none/);
  });

  it("REQ-NFR-003: a live run without credentials stops before any request", async () => {
    const args = parseBenchmarkArgs(["--runs", "1", "--limit", "1"])!;
    await expect(runBenchmarkCommand(args, {})).rejects.toThrow(/CLOUDFLARE_ACCOUNT_ID/);
  });
});

describe("REQ-TEST-005: analysis steps in the benchmark round (ADR 0093)", () => {
  const pdEntries = loadProblemDiscoverySet().slice(0, 2);
  const pdOutput = (i: number) => ({
    Problem: pdEntries[i]!.expected.requiredFacts.join("; ").slice(0, 280),
    Customer: {
      Segment: "segment",
      Role: "role",
      Industry: pdEntries[i]!.expected.customerIndustry,
    },
    PainLevel: pdEntries[i]!.expected.painLevelRange[0],
    PainRationale: "As labelled.",
    Confidence: 0.6,
    Notes: null,
  });
  const pdPlan = plan({
    Steps: ["problem-discovery"],
    Models: { "problem-discovery": [MODEL] },
    Runs: 1,
  });
  const pdInputs = {
    ProblemDiscovery: { Entries: pdEntries, Threshold: loadAnalysisThreshold("problem-discovery") },
  };
  /** A judge that finds every fact and costs EUR 0.5 a call. */
  const judge: (context: JudgeContext) => FactJudge = (context) => (input) => {
    context.Budget.add(0.5);
    context.OnRecord({
      Id: "jc",
      RunId: context.RunId,
      EntryId: input.EntryId,
      Model: "claude-haiku-5-5",
      RubricVersion: "pd-facts@1",
      InputTokens: 1,
      OutputTokens: 1,
      CostEur: 0.5,
      LatencyMs: 1,
      Outcome: "ok",
      GatewayLogId: null,
      CreatedAt: "2026-11-11T12:00:00.000Z",
    });
    return Promise.resolve({ Ok: true, Present: input.Facts.map(() => true) });
  };

  it("REQ-TEST-005: judge calls count against the round's budget and are kept in the checkpoint", async () => {
    const full = await runBenchmark(pdPlan, pdInputs, {
      ...deps([0, 1].map((i) => ({ Kind: "output" as const, Output: pdOutput(i) }))),
      Judge: judge,
    });
    const modelCost = full.Records.reduce((sum, r) => sum + r.Cost.Amount, 0);
    expect(full.JudgeRecords).toHaveLength(2);
    expect(full.TotalCostEur).toBeCloseTo(modelCost + 1, 9);
    expect(full.Summaries[0]?.Runs[0]).toMatchObject({
      PassRate: 1,
      FactsPresent: 4,
      FactsJudged: 4,
      JudgeErrors: 0,
    });
    expect(formatBenchmarkMarkdown(full, pdPlan)).toContain(
      "Judge calls: 2, EUR 1.0000, rubric pd-facts@1.",
    );
  });

  it("REQ-TEST-005: a resumed round counts the judge cost of its finished runs without new calls", async () => {
    const checkpoints: RunCheckpoint[] = [];
    const full = await runBenchmark(pdPlan, pdInputs, {
      ...deps([0, 1].map((i) => ({ Kind: "output" as const, Output: pdOutput(i) }))),
      Judge: judge,
      OnRunComplete: (c) => {
        checkpoints.push(c);
      },
    });
    expect(checkpoints[0]?.JudgeRecords).toHaveLength(2);
    const ai = deps([]);
    const resumed = await runBenchmark(pdPlan, pdInputs, {
      ...ai,
      Judge: judge,
      Resume: checkpoints,
    });
    expect(ai.Ai.Calls).toHaveLength(0);
    expect(resumed.TotalCostEur).toBeCloseTo(full.TotalCostEur, 9);
    expect(resumed.JudgeRecords).toHaveLength(2);
  });

  it("REQ-NFR-005: the judge is refused once the budget is spent", async () => {
    let allowed: boolean | undefined;
    const spy: (context: JudgeContext) => FactJudge = (context) => (input) => {
      allowed = context.Budget.allows();
      return Promise.resolve({ Ok: true, Present: input.Facts.map(() => true) });
    };
    await runBenchmark({ ...pdPlan, BudgetEur: 0.0000001 }, pdInputs, {
      ...deps([0, 1].map((i) => ({ Kind: "output" as const, Output: pdOutput(i) }))),
      Judge: spy,
    });
    expect(allowed).toBe(false);
  });

  it("REQ-TEST-005: a plan step without its golden set, or Problem Discovery without a judge, is refused", async () => {
    await expect(runBenchmark(pdPlan, {}, { ...deps([]), Judge: judge })).rejects.toThrow(
      /no golden set/,
    );
    await expect(
      runBenchmark(pdPlan, pdInputs, deps([{ Kind: "output", Output: pdOutput(0) }])),
    ).rejects.toThrow(/needs a fact judge/);
  });

  it("REQ-TEST-005: --step analysis selects the three analysis agents with the analysis round's candidates", () => {
    expect(parseBenchmarkArgs(["--step", "analysis"])?.Steps).toEqual([
      "research-analyst",
      "problem-discovery",
      "relevance",
    ]);
    expect(parseBenchmarkArgs(["--step", "relevance"])?.Steps).toEqual(["relevance"]);
    expect(parseBenchmarkArgs(["--step", "scoring"])).toBeNull();
    expect(ANALYSIS_ROUND["relevance"]).toEqual([
      "@cf/google/gemma-4-26b-a4b-it+reasoning=off",
      "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
    ]);
  });
});

describe("REQ-AGENT-005: the Startup Generator step of the benchmark (ADR 0138)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("REQ-AGENT-005: a dry run passes every entry on the labels and reports the brief criteria", async () => {
    const out = mkdtempSync(join(tmpdir(), "roi-bench-"));
    dirs.push(out);
    const args = parseBenchmarkArgs([
      "--dry-run",
      "--step",
      "startup-generator",
      "--runs",
      "1",
      "--out",
      out,
    ])!;
    expect(args.Steps).toEqual(["startup-generator"]);
    const result = await runBenchmarkCommand(
      args,
      {},
      { Now: () => new Date("2026-12-05T12:00:00Z") },
    );
    expect(result.Summaries.map((s) => [s.Model, s.MeanPassRate])).toEqual(
      (STARTUP_ROUND["startup-generator"] ?? []).map((model) => [model, 1]),
    );
    expect(STARTUP_ROUND["startup-generator"]).toEqual(ANALYSIS_ROUND["relevance"]);
    const entries = loadStartupGeneratorSet().length;
    expect(result.Summaries[0]?.Runs[0]).toMatchObject({
      CriteriaPassed: entries * 7,
      CriteriaJudged: entries * 7,
      JudgeErrors: 0,
    });
    const report = readFileSync(join(out, result.BenchmarkId, "report.md"), "utf8");
    expect(report).toContain("## Startup Generator brief criteria (judge)");
    expect(report).toContain("the code checks decide pass or fail (ADR 0138)");
  });

  it("REQ-AGENT-005: the step needs its golden set and the brief judge", async () => {
    const plan: BenchmarkPlan = {
      BenchmarkId: "bench-sg",
      Steps: ["startup-generator"],
      Models: { "startup-generator": [MODEL] },
      Runs: 1,
      OutputMode: "json-schema",
      BudgetEur: 1,
    };
    const deps = {
      Ai: new FakeWorkersAi([]),
      GatewayId: "roi-evals",
      Prices: prices,
      MaxAttempts: 1,
      NewId: () => "id",
      Now: () => new Date("2026-12-05T12:00:00Z"),
      Sleep: () => Promise.resolve(),
    };
    const inputs = {
      StartupGenerator: {
        Entries: loadStartupGeneratorSet().slice(0, 1),
        Threshold: loadStartupThreshold(),
      },
    };
    await expect(runBenchmark(plan, inputs, deps)).rejects.toThrow(/needs a brief judge/);
    await expect(
      runBenchmark(
        plan,
        {},
        { ...deps, BriefJudge: () => () => Promise.resolve({ Ok: false, Error: "x" }) },
      ),
    ).rejects.toThrow(/no golden set/);
  });
});

describe("REQ-AGENT-003, REQ-AGENT-004: the Market Analysis and Competition steps of the benchmark (ADR 0179)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("REQ-AGENT-003: --step market, market-analysis, and competition parse to the market steps", () => {
    expect(parseBenchmarkArgs(["--step", "market"])?.Steps).toEqual([
      "market-analysis",
      "competition",
    ]);
    expect(parseBenchmarkArgs(["--step", "market-analysis"])?.Steps).toEqual(["market-analysis"]);
    expect(parseBenchmarkArgs(["--step", "competition"])?.Steps).toEqual(["competition"]);
    expect(MARKET_ROUND["market-analysis"]).toEqual(ANALYSIS_ROUND["relevance"]);
    expect(MARKET_ROUND.competition).toEqual(ANALYSIS_ROUND["relevance"]);
  });

  it("REQ-AGENT-004: a dry run passes every entry of both sets on the labels, with no recording", async () => {
    const out = mkdtempSync(join(tmpdir(), "roi-bench-"));
    dirs.push(out);
    const args = parseBenchmarkArgs([
      "--dry-run",
      "--step",
      "market",
      "--runs",
      "1",
      "--out",
      out,
    ])!;
    // An empty store would refuse every recording: a dry run must not read it.
    const result = await runBenchmarkCommand(
      args,
      {},
      { Now: () => new Date("2026-12-16T12:00:00Z"), Recordings: new MemoryRecordingStore() },
    );
    expect(result.Summaries.map((s) => [s.Step, s.Model, s.MeanPassRate])).toEqual([
      ...(MARKET_ROUND["market-analysis"] ?? []).map((m) => ["market-analysis", m, 1]),
      ...(MARKET_ROUND.competition ?? []).map((m) => ["competition", m, 1]),
    ]);
    expect(result.Summaries[0]?.Runs[0]?.FailureCounts).toEqual({});
    const report = readFileSync(join(out, result.BenchmarkId, "report.md"), "utf8");
    expect(report).toContain("## Market Analysis and Competition checks");
    expect(report).toContain("| market-analysis |");
  });

  it("REQ-AGENT-013: AC5 a live run without the recorded results stops before any model call", async () => {
    const out = mkdtempSync(join(tmpdir(), "roi-bench-"));
    dirs.push(out);
    const args = parseBenchmarkArgs(["--step", "competition", "--runs", "1", "--out", out])!;
    await expect(
      runBenchmarkCommand(args, {}, { Recordings: new MemoryRecordingStore() }),
    ).rejects.toThrow(/is not in the store: set CLOUDFLARE_ACCOUNT_ID/);
  });

  it("REQ-AGENT-003: the round counts the entries that fail each check", async () => {
    const entries = (await loadMarketAnalysisSet(await loadManifests(), null)).slice(0, 3);
    const outputs = entries.map((entry, index) => {
      const output = labelledMarketAnalysisOutput(entry);
      // The first two grow far out of range; the third keeps its labels.
      return index < 2
        ? { ...output, GrowthRate: { ...output.GrowthRate, CagrPercent: 95 } }
        : output;
    });
    const result = await runBenchmark(
      plan({
        BenchmarkId: "bench-market",
        Steps: ["market-analysis"],
        Models: { "market-analysis": [MODEL] },
      }),
      {
        MarketAnalysis: { Entries: entries, Threshold: loadMarketThreshold("market-analysis") },
      },
      {
        Ai: new FakeWorkersAi(outputs.map((Output): FakeReply => ({ Kind: "output", Output }))),
        GatewayId: "roi-evals",
        Prices: prices,
        MaxAttempts: 1,
        NewId: () => "id",
        Now: () => new Date("2026-12-16T12:00:00Z"),
        Sleep: () => Promise.resolve(),
      },
    );
    expect(result.Summaries[0]?.Runs[0]).toMatchObject({
      PassRate: 1 / 3,
      ThresholdPassed: false,
      FailureCounts: { growth: 2 },
    });
    expect(formatBenchmarkMarkdown(result, plan({ Steps: ["market-analysis"] }))).toContain(
      "growth 2",
    );
  });
});

describe("REQ-TEST-004: the gate of the pull-request eval job (ADR 0143)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("REQ-TEST-004: AC2 --gate and --no-judge parse and default off", () => {
    expect(parseBenchmarkArgs([])).toMatchObject({ Gate: false, NoJudge: false });
    expect(parseBenchmarkArgs(["--gate", "--no-judge"])).toMatchObject({
      Gate: true,
      NoJudge: true,
    });
    // Neither changes the plan, so a resumed round may take them.
    expect(parseBenchmarkArgs(["--resume", "bench-1", "--gate"])).toMatchObject({ Gate: true });
  });

  it("REQ-TEST-004: AC2 a run below its threshold, a step without a run, or a spent budget fails the gate", () => {
    const run = (Run: number, PassRate: number, ThresholdPassed: boolean) => ({
      Run,
      PassRate,
      ThresholdPassed,
      LatencyMsP95: 0,
      CostEur: 0,
      CostPerStepEur: 0,
    });
    const summary = (Step: "triage" | "extraction", runs: ReturnType<typeof run>[]) => ({
      Step,
      Model: "@cf/a/b",
      Runs: runs,
      MeanPassRate: 0,
      MinPassRate: 0,
      Stability: 1,
      Steps: 0,
      FirstAttemptValid: 1,
      RepairRate: 0,
      FailedAfterMaxAttempts: 0,
      BudgetRefused: 0,
      ProviderErrors: 0,
      LatencyMsP50: 0,
      LatencyMsP95: 0,
      CostEur: 0,
      CostPerStepEur: 0,
    });
    const passing = [summary("triage", [run(1, 0.879, true), run(2, 0.879, true)])];
    expect(gateFailures({ Summaries: passing, BudgetReached: false }, ["triage"])).toEqual([]);

    const below = [summary("extraction", [run(1, 0.846, true), run(2, 0.79, false)])];
    expect(gateFailures({ Summaries: below, BudgetReached: false }, ["extraction"])).toEqual([
      "extraction on @cf/a/b: run 2 passed 79.0 %, below its threshold",
    ]);
    expect(
      gateFailures({ Summaries: passing, BudgetReached: false }, ["triage", "extraction"]),
    ).toEqual(["extraction: no finished run"]);
    expect(gateFailures({ Summaries: passing, BudgetReached: true }, ["triage"])).toEqual([
      "the budget stopped the round before it finished",
    ]);
  });

  it("REQ-TEST-004: --no-judge skips the report-only judges and leaves every pass unchanged", async () => {
    const out = mkdtempSync(join(tmpdir(), "roi-bench-"));
    dirs.push(out);
    const args = parseBenchmarkArgs([
      "--dry-run",
      "--no-judge",
      "--step",
      "startup-generator",
      "--models",
      "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
      "--runs",
      "1",
      "--out",
      out,
    ])!;
    const result = await runBenchmarkCommand(
      args,
      {},
      { Now: () => new Date("2026-12-06T12:00:00Z") },
    );
    const entries = loadStartupGeneratorSet().length;
    expect(result.Summaries.map((s) => s.MeanPassRate)).toEqual([1]);
    expect(result.Summaries[0]?.Runs[0]).toMatchObject({ CriteriaJudged: 0, JudgeErrors: entries });
    expect(result.JudgeRecords).toEqual([]);
    expect(gateFailures(result, args.Steps)).toEqual([]);
  });
});
