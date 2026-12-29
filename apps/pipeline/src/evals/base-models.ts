import { pathToFileURL } from "node:url";

import { z } from "zod";

const Config = z.looseObject({ Model: z.string() });

/** The part of a base commit's `model-config.ts` that the planner compares. */
const BaseModule = z.object({
  MODEL_CONFIG: z.object({
    TriageModel: Config,
    ExtractionModel: Config,
    AgentModels: z.record(z.string(), Config),
  }),
});

export type BaseModels = z.infer<typeof BaseModule>["MODEL_CONFIG"];

/**
 * Loads the `model-config.ts` of the base commit, which Node 24 runs without a build. Null when
 * the file is missing, does not load, or has another shape: the caller then evaluates every step.
 */
export async function loadBaseModels(file: string): Promise<BaseModels | null> {
  try {
    const loaded: unknown = await import(pathToFileURL(file).href);
    const parsed = BaseModule.safeParse({ ...z.looseObject({}).parse(loaded) });
    return parsed.success ? parsed.data.MODEL_CONFIG : null;
  } catch {
    return null;
  }
}
