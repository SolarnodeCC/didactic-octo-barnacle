import type { ModelConfig } from "@roi/models";

import type { AgentModels } from "./candidate/agents/common.js";

/**
 * The configured model and prompt version of every model-backed step (REQ-AGENT-014). A change
 * here runs the evals of the steps whose values changed (REQ-TEST-004, ADR 0204), so settings
 * that no eval reads, such as limits, belong in `processing-config.ts`.
 *
 * The eval planner also loads this file as it is on the base commit, on its own and without a
 * build. Keep every import a type import, and keep the file free of code that TypeScript cannot
 * strip; when it cannot be loaded, every step is evaluated.
 */
const DEEPSEEK = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
const GEMMA = "@cf/google/gemma-4-26b-a4b-it";

export type StepModels = {
  TriageModel: ModelConfig;
  ExtractionModel: ModelConfig;
  AgentModels: AgentModels;
};

export const MODEL_CONFIG: StepModels = {
  TriageModel: {
    Model: GEMMA,
    PromptVersion: "triage@3",
    OutputMode: "json-schema",
    Reasoning: { Thinking: false },
  },
  ExtractionModel: {
    Model: DEEPSEEK,
    PromptVersion: "extraction@4",
    OutputMode: "json-schema",
  },
  AgentModels: {
    research_analyst: {
      Model: DEEPSEEK,
      PromptVersion: "research-analyst@3",
      OutputMode: "json-schema",
    },
    problem_discovery: {
      Model: GEMMA,
      PromptVersion: "problem-discovery@1",
      OutputMode: "json-schema",
      Reasoning: { Thinking: false },
    },
    // Better and cheaper without reasoning (ADR 0205); also the query step of the agent.
    market_analysis: {
      Model: DEEPSEEK,
      PromptVersion: "market-analysis@2",
      OutputMode: "json-schema",
      Reasoning: { Thinking: false },
    },
    // Chosen by WP4 round four on competition@4 (ADR 0185, OQ-036).
    competition: {
      Model: GEMMA,
      PromptVersion: "competition@4",
      OutputMode: "json-schema",
      Reasoning: { Thinking: false },
    },
    // Better and cheaper without reasoning (ADR 0205).
    relevance: {
      Model: DEEPSEEK,
      PromptVersion: "relevance@5",
      OutputMode: "json-schema",
      Reasoning: { Thinking: false },
    },
    // Chosen by the WP5 benchmark round (ADR 0192, OQ-036).
    startup_generator: {
      Model: GEMMA,
      PromptVersion: "startup-generator@1",
      OutputMode: "json-schema",
      Reasoning: { Thinking: false },
    },
  },
};
