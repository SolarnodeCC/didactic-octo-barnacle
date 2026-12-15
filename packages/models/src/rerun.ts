import { z } from "zod";

import { PipelineStepNameSchema, type PipelineStepName } from "./opportunity.js";

/**
 * An admin rerun of a candidate (REQ-ADM-002, ADR 0166). A rerun is a new pipeline run. By
 * default it reuses every step that the run before it completed, so it starts at the first
 * failed step and repeats no paid call (AC1); `FromStart` reruns every step (AC2).
 */

/** `POST /admin/candidates/:id/rerun`. */
export const RerunCandidateRequestSchema = z
  .object({
    FromStart: z.boolean().optional(),
    Reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type RerunCandidateRequest = z.infer<typeof RerunCandidateRequestSchema>;

export const RerunCandidateResponseSchema = z
  .object({
    CandidateId: z.string().min(1),
    PipelineRunId: z.string().min(1),
    RerunOf: z.string().min(1),
    /** The steps the new run reuses from earlier runs; empty for a rerun from the start. */
    Reused: z.array(PipelineStepNameSchema),
  })
  .strict();
export type RerunCandidateResponse = z.infer<typeof RerunCandidateResponseSchema>;

/** One pipeline run of a candidate as the step sources need it. */
export type RunLink = {
  Id: string;
  RerunOf: string | null;
  /** True for a rerun that reuses the completed steps of `RerunOf`. */
  ReusesCompleted: boolean;
  Completed: readonly PipelineStepName[];
};

/**
 * The run whose stored output stands for each completed step of `runId`: the run itself for a
 * step it completed, otherwise, for a rerun that reuses completed steps, the source of the step
 * in the run it reruns, and so on down the chain. A step without a source is not complete.
 */
export function stepSources(
  runs: readonly RunLink[],
  runId: string,
): Map<PipelineStepName, string> {
  const byId = new Map(runs.map((run) => [run.Id, run]));
  const sources = new Map<PipelineStepName, string>();
  const seen = new Set<string>();
  let current = byId.get(runId);
  while (current !== undefined && !seen.has(current.Id)) {
    seen.add(current.Id);
    for (const step of current.Completed) {
      if (!sources.has(step)) sources.set(step, current.Id);
    }
    if (!current.ReusesCompleted || current.RerunOf === null) break;
    current = byId.get(current.RerunOf);
  }
  return sources;
}
