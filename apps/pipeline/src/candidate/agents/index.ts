import { stubStep, type CandidateSteps } from "../steps.js";

import {
  problemDiscoveryStep,
  relevanceStep,
  researchAnalystStep,
  type AnalysisStepDeps,
} from "./analysis.js";
import { competitionStep, marketAnalysisStep, type MarketStepDeps } from "./market.js";

export {
  MODEL_BACKED_STEPS,
  stepVersions,
  type AgentModels,
  type ModelBackedStep,
} from "./common.js";
export { MAX_RELATED, type NeighbourSearch } from "./analysis.js";

export type AgentStepDeps = AnalysisStepDeps & MarketStepDeps;

/**
 * The candidate steps of phase 3 (WP2, ADR 0134): every agent with a prompt is real; the
 * Startup Generator stays the stub until its prompt exists (WP5). The registry has the same
 * shape as the stubs, so the pipeline does not change (REQ-PROC-007 AC4).
 */
export function createAgentSteps(deps: AgentStepDeps): CandidateSteps {
  return {
    research_analyst: researchAnalystStep(deps),
    problem_discovery: problemDiscoveryStep(deps),
    market_analysis: marketAnalysisStep(deps),
    competition: competitionStep(deps),
    relevance: relevanceStep(deps),
    startup_generator: stubStep("startup_generator"),
  };
}
