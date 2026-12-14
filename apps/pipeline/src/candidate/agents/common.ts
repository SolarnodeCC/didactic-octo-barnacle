import {
  AGENT_STEPS,
  callModel,
  plantedInstructionChecks,
  type AgentStepName,
  type CallModelDeps,
  type ModelConfig,
  type ModelPrompt,
} from "@roi/models";
import { SEARCH_QUERIES_PROMPT_VERSION, modelConfig, type Sampling } from "@roi/prompts";
import { type z } from "zod";

import { StepFailure, type AgentStepInput } from "../steps.js";
import { type SqlDatabase } from "../../store/sql.js";

/** The agent steps with a real agent: every step since WP5 (ADR 0138). */
export type ModelBackedStep = AgentStepName;

export const MODEL_BACKED_STEPS: readonly ModelBackedStep[] = AGENT_STEPS;

/** `model.<agent>` of each model-backed step (docs/kt/architecture/defaults.md, REQ-AGENT-014). */
export type AgentModels = Record<ModelBackedStep, ModelConfig>;

/** A successful call of one prompt, with what the envelope records. */
export type StepCall<T> = {
  Output: T;
  Model: string;
  OutputMode: "json-schema" | "prompt-only";
  Attempts: number;
  Repairs: Array<"unwrapped-json-string" | "stripped-code-fence">;
};

/**
 * One prompt of a candidate step through `callModel` (REQ-AGENT-009, -010, -011): the step's
 * pinned model and reasoning with the prompt's version and sampling, `RunKind: "pipeline"`, and
 * the Workflow step as the gateway's step name. Every output also goes through
 * `plantedInstructionChecks`, so an agent that repeats a data delimiter from its input is retried
 * (ADR 0150). A call that ends without an output throws a `StepFailure` with its reason, which
 * the pipeline records for the re-drive.
 */
export async function callStep<S extends z.ZodObject>(
  call: CallModelDeps,
  model: ModelConfig,
  step: ModelBackedStep,
  input: AgentStepInput,
  prompt: {
    Version: string;
    Sampling: Sampling;
    Contract: S;
    Prompt: ModelPrompt;
    ItemChecks?: (output: z.infer<S>) => string[];
  },
): Promise<StepCall<z.infer<S>>> {
  const config: ModelConfig = {
    ...modelConfig(model.Model, prompt.Version, prompt.Sampling, model.OutputMode),
    ...(model.Reasoning ? { Reasoning: model.Reasoning } : {}),
  };
  const result = await callModel(call, {
    RunKind: "pipeline",
    RunId: input.PipelineRunId,
    StepName: step,
    Agent: step,
    PublicationId: input.PublicationId,
    CandidateId: input.CandidateId,
    Config: config,
    Prompt: prompt.Prompt,
    Contract: prompt.Contract,
    ItemChecks: (output: z.infer<S>) => [
      ...plantedInstructionChecks(output),
      ...(prompt.ItemChecks ? prompt.ItemChecks(output) : []),
    ],
  });
  if (!result.Ok) {
    throw new StepFailure(
      result.Reason,
      result.Reason === "budget-exhausted" ? [] : result.Errors,
      model.Model,
      prompt.Version,
    );
  }
  return {
    Output: result.Output,
    Model: result.Model,
    OutputMode: result.OutputMode,
    Attempts: result.Attempts,
    Repairs: result.Repairs,
  };
}

/** The configured prompt must be the one this pipeline builds, as for triage and extraction. */
export function checkPromptVersion(step: ModelBackedStep, model: ModelConfig, version: string) {
  if (model.PromptVersion !== version) {
    throw new Error(
      `model.${step} names prompt ${String(model.PromptVersion)}, but the pipeline has ${version}`,
    );
  }
}

/** A stored output of an earlier step, checked against its contract. */
export function previous<S extends z.ZodType>(
  input: AgentStepInput,
  step: AgentStepName,
  schema: S,
): z.infer<S> {
  const parsed = schema.safeParse(input.Previous[step]);
  if (!parsed.success) {
    throw new Error(`the ${step} output this step reads is missing or invalid`);
  }
  return parsed.data;
}

export type PublicationText = { Title: string; Abstract: string };

/** Title and abstract of the run's publication; the prompts remove LaTeX markup. */
export async function loadPublicationText(
  db: SqlDatabase,
  publicationId: string,
): Promise<PublicationText> {
  const row = await db
    .prepare("SELECT title, abstract FROM publication WHERE id = ?")
    .bind(publicationId)
    .first<{ title: string; abstract: string | null }>();
  if (row === null) {
    throw new Error(`no publication ${publicationId}`);
  }
  return { Title: row.title, Abstract: row.abstract ?? "" };
}

/**
 * The model and prompt versions each step calls, for the re-drive's change check
 * (REQ-PROC-010 AC2). Market Analysis and Competition also call `search-queries@1` (ADR 0129).
 */
export function stepVersions(
  models: AgentModels,
): Record<ModelBackedStep, { Model: string; PromptVersions: string[] }> {
  const versions = (step: ModelBackedStep, extra: string[] = []) => ({
    Model: models[step].Model,
    PromptVersions: [String(models[step].PromptVersion), ...extra],
  });
  return {
    research_analyst: versions("research_analyst"),
    problem_discovery: versions("problem_discovery"),
    market_analysis: versions("market_analysis", [SEARCH_QUERIES_PROMPT_VERSION]),
    competition: versions("competition", [SEARCH_QUERIES_PROMPT_VERSION]),
    relevance: versions("relevance"),
    startup_generator: versions("startup_generator"),
  };
}
