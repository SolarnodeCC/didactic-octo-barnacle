import {
  CompetitionOutputSchema,
  MarketAnalysisOutputSchema,
  RelevanceModelOutputSchema,
  StartupGeneratorOutputSchema,
  bestIndustries,
  type CallModelDeps,
} from "@roi/models";
import {
  STARTUP_GENERATOR_CONTRACT,
  STARTUP_GENERATOR_PROMPT_VERSION,
  STARTUP_GENERATOR_SAMPLING,
  buildStartupGeneratorPrompt,
  type StartupGeneratorInput,
} from "@roi/prompts";

import { laterAgentContext } from "./analysis.js";
import { callStep, checkPromptVersion, previous, type AgentModels } from "./common.js";
import { type AgentStep, type AgentStepInput } from "../steps.js";

export type StartupStepDeps = { Call: CallModelDeps; Models: AgentModels };

/** The outputs of the five earlier agents, as the prompt reads them (docs/kt/agents/startup-generator.md). */
export function startupInput(input: AgentStepInput): StartupGeneratorInput {
  const market = previous(input, "market_analysis", MarketAnalysisOutputSchema);
  const competition = previous(input, "competition", CompetitionOutputSchema);
  const relevance = previous(input, "relevance", RelevanceModelOutputSchema);
  return {
    ...laterAgentContext(input),
    MarketAnalysis: {
      SamLow: market.SAM.Low,
      SamHigh: market.SAM.High,
      Geography: market.SAM.Geography,
      CagrPercent: market.GrowthRate.CagrPercent,
    },
    Competition: {
      Competitors: competition.Competitors.map((c) => c.Name),
      Saturation: competition.Saturation,
      Gap: competition.Gap,
      Differentiation: competition.Differentiation,
    },
    Relevance: {
      BestIndustry: bestIndustries(relevance).join(", "),
      ImplementationEffort: relevance.ImplementationEffort,
      Constraints: relevance.Constraints,
    },
  };
}

/**
 * Startup Generator (REQ-AGENT-005, REQ-AGENT-015, `startup-generator@1`): a concept, a short
 * business case, and the validation brief, from the outputs of the earlier agents. The brief is
 * generated text with no evidence and is never scored, so the step stores no evidence items
 * (REQ-AGENT-015 AC2, ADR 0040).
 */
export function startupGeneratorStep(deps: StartupStepDeps): AgentStep {
  const model = deps.Models.startup_generator;
  checkPromptVersion("startup_generator", model, STARTUP_GENERATOR_PROMPT_VERSION);
  return {
    Name: "startup_generator",
    Agent: "StartupGenerator",
    async run(input) {
      const built = buildStartupGeneratorPrompt(startupInput(input));
      const called = await callStep(deps.Call, model, "startup_generator", input, {
        Version: STARTUP_GENERATOR_PROMPT_VERSION,
        Sampling: STARTUP_GENERATOR_SAMPLING,
        Contract: STARTUP_GENERATOR_CONTRACT,
        Prompt: built.Prompt,
      });
      return {
        ...called,
        PromptVersion: STARTUP_GENERATOR_PROMPT_VERSION,
        Output: StartupGeneratorOutputSchema.parse(called.Output),
        Evidence: [],
        InputMode: built.InputMode,
      };
    },
  };
}
