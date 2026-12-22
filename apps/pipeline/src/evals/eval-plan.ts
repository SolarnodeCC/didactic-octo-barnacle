import { type ModelConfig } from "@roi/models";

import { type ProcessingConfig } from "../processing-config.js";

/**
 * The model-backed steps of the golden sets, in pipeline order (REQ-TEST-004, REQ-TEST-005,
 * REQ-TEST-006). Every one has a benchmark step since Market Analysis and Competition got theirs
 * (ADR 0179); a step without one would be listed and not run (ADR 0143).
 */
export const EVAL_STEPS = [
  "triage",
  "extraction",
  "research-analyst",
  "problem-discovery",
  "relevance",
  "market-analysis",
  "competition",
  "startup-generator",
] as const;

export type EvalStep = (typeof EVAL_STEPS)[number];

/** The steps the benchmark command can run (`--step` of `roi-benchmark`). */
export const RUNNABLE_STEPS: readonly EvalStep[] = [
  "triage",
  "extraction",
  "research-analyst",
  "problem-discovery",
  "relevance",
  "market-analysis",
  "competition",
  "startup-generator",
];

const ALL: readonly EvalStep[] = EVAL_STEPS;

/** The prompt file of each step in `packages/prompts/src`, by file name without `.ts`. */
const PROMPT_FILES: Record<string, readonly EvalStep[]> = {
  triage: ["triage"],
  extraction: ["extraction"],
  "research-analyst": ["research-analyst"],
  "problem-discovery": ["problem-discovery"],
  relevance: ["relevance"],
  "market-analysis": ["market-analysis"],
  competition: ["competition"],
  "search-queries": ["market-analysis", "competition"],
  "search-results": ["market-analysis", "competition"],
  "market-context": ["market-analysis", "competition", "startup-generator"],
  "startup-generator": ["startup-generator"],
};

/**
 * Files of `packages/models/src`, without `.ts`, that hold only the schemas of API responses,
 * dashboard and review-tool views, and the account routes. No model-backed step reads them, so a
 * change to them runs no eval (ADR 0143, amended 2026-12-15). `index.ts` only re-exports. The
 * admin view schemas of phase 4 WP7 are listed before they land. Every other file of the package
 * still runs every step, including a new one, until it is listed here.
 */
export const VIEW_SCHEMA_FILES: readonly string[] = [
  "auth",
  "calibration-review",
  "data-api",
  "home",
  "index",
  "matrix",
  "pipeline-health",
  "rerun",
  "rescore",
  "review",
  "trends",
  "admin",
  "usage",
];

function isTest(path: string): boolean {
  return /\.(int\.)?test\.ts$|\.contract\.test\.ts$/u.test(path);
}

/** The eval steps one changed path affects (ADR 0143); empty when it affects none. */
export function stepsForPath(path: string): readonly EvalStep[] {
  if (isTest(path)) {
    return [];
  }
  const prompt = /^packages\/prompts\/src\/([\w-]+)\.ts$/u.exec(path);
  if (prompt) {
    // A shared file (delimiters, industries, the prompt builder) reaches every prompt.
    return PROMPT_FILES[prompt[1] ?? ""] ?? ALL;
  }
  if (path === "apps/pipeline/src/processing-config.ts") {
    // The configured models and prompt versions of every step live here.
    return ALL;
  }
  const modelsFile = /^packages\/models\/src\/(.+)\.ts$/u.exec(path);
  if (modelsFile) {
    // The contracts and `callModel` every step runs through; view schemas reach no step.
    return VIEW_SCHEMA_FILES.includes(modelsFile[1] ?? "") ? [] : ALL;
  }
  if (/^agents\/extraction\/src\/.+\.ts$/u.test(path)) {
    // The eval runners and the benchmark command.
    return ALL;
  }
  const extractionSet =
    /^agents\/extraction\/evals\/(triage|extraction)(\/|\.threshold\.json$)/u.exec(path);
  if (extractionSet) {
    const step: EvalStep = extractionSet[1] === "triage" ? "triage" : "extraction";
    // Extraction entries are the candidates of every later set.
    return step === "extraction" ? ALL.filter((s) => s !== "triage") : [step];
  }
  if (path.startsWith("agents/extraction/evals/fixtures/")) {
    return ALL;
  }
  const analysisSet =
    /^agents\/analysis\/evals\/(research-analyst|problem-discovery|relevance)(\/|\.)/u.exec(path);
  if (analysisSet) {
    const step = EVAL_STEPS.find((s) => s === analysisSet[1]);
    return step === undefined ? [] : [step, "startup-generator"];
  }
  if (path.startsWith("agents/analysis/evals/")) {
    // Shared analysis fixtures and notes.
    return ["research-analyst", "problem-discovery", "relevance", "startup-generator"];
  }
  const marketSet = /^agents\/market\/evals\/(market-analysis|competition)(\/|\.)/u.exec(path);
  if (marketSet) {
    const step: EvalStep = marketSet[1] === "competition" ? "competition" : "market-analysis";
    return [step, "startup-generator"];
  }
  if (path.startsWith("agents/market/")) {
    // The search tool, its recordings, and the shared market evals.
    return ["market-analysis", "competition", "startup-generator"];
  }
  if (path.startsWith("agents/startup/")) {
    return ["startup-generator"];
  }
  const candidateAgent = /^apps\/pipeline\/src\/candidate\/agents\/([\w-]+)\.ts$/u.exec(path);
  if (candidateAgent) {
    const file = candidateAgent[1] ?? "";
    if (file === "analysis") {
      return ["research-analyst", "problem-discovery", "relevance", "startup-generator"];
    }
    if (file === "market") {
      return ["market-analysis", "competition", "startup-generator"];
    }
    if (file === "startup") return ["startup-generator"];
    // Shared agent helpers and the step registry reach every candidate step.
    return EVAL_STEPS.filter((step) => step !== "triage" && step !== "extraction");
  }
  return [];
}

/** The affected steps of a change, in pipeline order and without repeats. */
export function affectedEvalSteps(paths: readonly string[]): EvalStep[] {
  const hit = new Set(paths.flatMap((path) => stepsForPath(path)));
  return EVAL_STEPS.filter((step) => hit.has(step));
}

export type PlannedEval = {
  Step: EvalStep;
  /** The configured model as `roi-benchmark --models` reads it, or null for no runner. */
  Model: string | null;
  PromptVersion: string | null;
  /** False for a step without a benchmark runner yet (WP4); the job lists it and skips it. */
  Runnable: boolean;
};

/** The configured model of a step, written as a benchmark candidate (`<model>+reasoning=<level>`). */
export function benchmarkModel(config: ModelConfig): string {
  const reasoning = config.Reasoning;
  if (reasoning === undefined) {
    return config.Model;
  }
  return "Thinking" in reasoning
    ? `${config.Model}+reasoning=off`
    : `${config.Model}+reasoning=${reasoning.Effort}`;
}

function modelConfig(config: ProcessingConfig, step: EvalStep): ModelConfig {
  switch (step) {
    case "triage":
      return config.TriageModel;
    case "extraction":
      return config.ExtractionModel;
    case "research-analyst":
      return config.AgentModels.research_analyst;
    case "problem-discovery":
      return config.AgentModels.problem_discovery;
    case "relevance":
      return config.AgentModels.relevance;
    case "market-analysis":
      return config.AgentModels.market_analysis;
    case "competition":
      return config.AgentModels.competition;
    case "startup-generator":
      return config.AgentModels.startup_generator;
  }
}

/** The evals a change needs, each on its configured model (REQ-TEST-004 AC1, ADR 0143). */
export function planEvals(paths: readonly string[], config: ProcessingConfig): PlannedEval[] {
  return affectedEvalSteps(paths).map((step) => {
    const model = modelConfig(config, step);
    const runnable = RUNNABLE_STEPS.includes(step);
    return {
      Step: step,
      Model: runnable ? benchmarkModel(model) : null,
      PromptVersion: model.PromptVersion,
      Runnable: runnable,
    };
  });
}
