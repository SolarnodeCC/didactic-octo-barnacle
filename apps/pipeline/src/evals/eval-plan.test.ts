import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { DEFAULT_PROCESSING_CONFIG } from "../processing-config.js";

import {
  VIEW_SCHEMA_FILES,
  affectedEvalSteps,
  benchmarkModel,
  planEvals,
  stepsForPath,
} from "./eval-plan.js";

const MODELS_SRC = new URL("../../../../packages/models/src/", import.meta.url);

describe("REQ-TEST-004: the evals a pull request needs (ADR 0143)", () => {
  it("REQ-TEST-004: AC1 a prompt change runs the evals of its step only", () => {
    expect(affectedEvalSteps(["packages/prompts/src/triage.ts"])).toEqual(["triage"]);
    expect(affectedEvalSteps(["packages/prompts/src/relevance.ts"])).toEqual(["relevance"]);
    expect(affectedEvalSteps(["packages/prompts/src/search-queries.ts"])).toEqual([
      "market-analysis",
      "competition",
    ]);
    // A shared prompt file reaches every step.
    expect(affectedEvalSteps(["packages/prompts/src/delimiters.ts"])).toHaveLength(8);
  });

  it("REQ-TEST-004: AC1 model configuration, contracts, and the eval runners run every step", () => {
    for (const path of [
      "apps/pipeline/src/processing-config.ts",
      "packages/models/src/agents.ts",
      "agents/extraction/src/eval.ts",
    ]) {
      expect(affectedEvalSteps([path])).toHaveLength(8);
    }
  });

  it("REQ-TEST-004: AC1 a view schema of the API, the dashboard, or the review tool runs no eval", () => {
    expect(
      affectedEvalSteps([
        "packages/models/src/auth.ts",
        "packages/models/src/data-api.ts",
        "packages/models/src/home.ts",
        "packages/models/src/index.ts",
        "packages/models/src/rescore.ts",
      ]),
    ).toEqual([]);
    // A file the steps read, or one not listed yet, still runs every step.
    expect(affectedEvalSteps(["packages/models/src/opportunity.ts"])).toHaveLength(8);
    expect(affectedEvalSteps(["packages/models/src/new-contract.ts"])).toHaveLength(8);
    expect(
      affectedEvalSteps(["packages/models/src/data-api.ts", "packages/models/src/agents.ts"]),
    ).toHaveLength(8);
  });

  it("REQ-TEST-004: AC1 no other file of packages/models imports a view schema", () => {
    const views = new Set(VIEW_SCHEMA_FILES);
    const offenders: string[] = [];
    for (const file of readdirSync(MODELS_SRC)) {
      const name = file.replace(/\.ts$/u, "");
      if (!file.endsWith(".ts") || file.includes(".test.") || views.has(name)) {
        continue;
      }
      const source = readFileSync(new URL(file, MODELS_SRC), "utf8");
      for (const match of source.matchAll(/from\s+"\.\/([\w-]+)\.js"/gu)) {
        if (views.has(match[1] ?? "")) {
          offenders.push(file + " imports " + (match[1] ?? ""));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("REQ-TEST-004: AC1 a golden-set change runs its step and the steps built on its labels", () => {
    expect(affectedEvalSteps(["agents/extraction/evals/triage/gs-triage-001.yaml"])).toEqual([
      "triage",
    ]);
    expect(affectedEvalSteps(["agents/extraction/evals/triage.threshold.json"])).toEqual([
      "triage",
    ]);
    expect(affectedEvalSteps(["agents/analysis/evals/relevance/gs-relevance-001.yaml"])).toEqual([
      "relevance",
      "startup-generator",
    ]);
    expect(affectedEvalSteps(["agents/market/evals/competition/gs-competition-001.yaml"])).toEqual([
      "competition",
      "startup-generator",
    ]);
    expect(affectedEvalSteps(["agents/startup/evals/startup-generator.threshold.json"])).toEqual([
      "startup-generator",
    ]);
  });

  it("REQ-TEST-004: tests, documents, and unrelated code run no eval", () => {
    expect(
      affectedEvalSteps([
        "packages/prompts/src/triage.contract.test.ts",
        "packages/models/src/agents.test.ts",
        "docs/kt/test/ai-evals.md",
        "apps/review/src/app.ts",
        "apps/pipeline/src/worker.ts",
      ]),
    ).toEqual([]);
    expect(stepsForPath("agents/extraction/src/eval.test.ts")).toEqual([]);
  });

  it("REQ-TEST-004: AC1 a change of a candidate agent runs that agent's evals", () => {
    expect(affectedEvalSteps(["apps/pipeline/src/candidate/agents/startup.ts"])).toEqual([
      "startup-generator",
    ]);
    expect(affectedEvalSteps(["apps/pipeline/src/candidate/agents/market.ts"])).toEqual([
      "market-analysis",
      "competition",
      "startup-generator",
    ]);
    expect(affectedEvalSteps(["apps/pipeline/src/candidate/agents/analysis.ts"])).toEqual([
      "research-analyst",
      "problem-discovery",
      "relevance",
      "startup-generator",
    ]);
  });

  it("REQ-TEST-004: AC1 each step runs on its configured model, Market Analysis and Competition included (ADR 0179)", () => {
    const plan = planEvals(
      ["packages/prompts/src/triage.ts", "packages/prompts/src/competition.ts"],
      DEFAULT_PROCESSING_CONFIG,
    );
    expect(plan).toEqual([
      {
        Step: "triage",
        Model: "@cf/google/gemma-4-26b-a4b-it+reasoning=off",
        PromptVersion: "triage@3",
        Runnable: true,
      },
      {
        Step: "competition",
        Model: "@cf/google/gemma-4-26b-a4b-it+reasoning=off",
        PromptVersion: "competition@4",
        Runnable: true,
      },
    ]);
    expect(
      benchmarkModel({ Model: "@cf/a/b", PromptVersion: null, OutputMode: "json-schema" }),
    ).toBe("@cf/a/b");
    expect(
      benchmarkModel({
        Model: "@cf/a/b",
        PromptVersion: null,
        OutputMode: "json-schema",
        Reasoning: { Effort: "low" },
      }),
    ).toBe("@cf/a/b+reasoning=low");
  });
});
