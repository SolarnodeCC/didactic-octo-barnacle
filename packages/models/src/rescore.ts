import { z } from "zod";

import { IsoDateTimeSchema } from "./common.js";

/**
 * Rescore under a score model version and the active score model (REQ-ADM-003, ADR 0170).
 */

/** At most this many failures are kept in a job's report; `Failed` counts them all. */
export const RESCORE_FAILURES_KEPT = 100;

export const RescoreRequestSchema = z
  .object({ ScoreModelVersion: z.string().trim().min(1).max(50) })
  .strict();
export type RescoreRequest = z.infer<typeof RescoreRequestSchema>;

export const ActivateScoreModelRequestSchema = z
  .object({ Version: z.string().trim().min(1).max(50) })
  .strict();
export type ActivateScoreModelRequest = z.infer<typeof ActivateScoreModelRequestSchema>;

export const RescoreStartedResponseSchema = z.object({ JobId: z.string().min(1) }).strict();
export type RescoreStartedResponse = z.infer<typeof RescoreStartedResponseSchema>;

export const RescoreCountsSchema = z
  .object({
    /** Opportunities that got a new score under the job's model. */
    Rescored: z.number().int().min(0),
    /** Opportunities whose stored outputs miss a category, so no score was written. */
    Incomplete: z.number().int().min(0),
    /** Opportunities that could not be read or scored. */
    Failed: z.number().int().min(0),
  })
  .strict();
export type RescoreCounts = z.infer<typeof RescoreCountsSchema>;

export const RescoreFailureSchema = z
  .object({ OpportunityId: z.string().min(1), Reason: z.string().min(1).max(500) })
  .strict();
export type RescoreFailure = z.infer<typeof RescoreFailureSchema>;

export const RescoreJobSchema = z
  .object({
    Id: z.string().min(1),
    ScoreModelVersion: z.string().min(1),
    Status: z.enum(["running", "complete"]),
    CreatedAt: IsoDateTimeSchema,
    EndedAt: IsoDateTimeSchema.nullable(),
    Counts: RescoreCountsSchema,
    Failures: z.array(RescoreFailureSchema).max(RESCORE_FAILURES_KEPT),
  })
  .strict();
export type RescoreJob = z.infer<typeof RescoreJobSchema>;

export const ScoreModelsResponseSchema = z
  .object({
    /** Opportunities with a current score: the set a model must cover to become active. */
    Scored: z.number().int().min(0),
    Models: z.array(
      z
        .object({
          Version: z.string().min(1),
          Active: z.boolean(),
          /** Opportunities with a current score that also have a score under this model. */
          Covered: z.number().int().min(0),
        })
        .strict(),
    ),
    /** The latest jobs, newest first. */
    Jobs: z.array(RescoreJobSchema).max(10),
  })
  .strict();
export type ScoreModelsResponse = z.infer<typeof ScoreModelsResponseSchema>;
