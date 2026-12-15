import { z } from "zod";

import { IsoDateSchema, IsoDateTimeSchema, SourceNameSchema } from "./common.js";
import {
  IngestionRunCountsSchema,
  IngestionRunFailureSchema,
  IngestionRunStatusSchema,
} from "./ingestion-run.js";
import { ProcessingRunCountsSchema, ProcessingRunFailureSchema } from "./processing.js";

/**
 * `GET /admin/pipeline` (REQ-DASH-012, ADR 0169): the last ingestion run per source with its
 * counts and failures, the last daily processing run, the incomplete opportunities, the
 * candidates that failed for good, and the recent budget stops. It holds IDs, counts, and short
 * reasons, never publication text.
 */

/** At most this many failures of a run are listed; `FailureCount` counts them all. */
export const PIPELINE_FAILURES_SHOWN = 10;
/** Budget stops of this many days back are shown. */
export const PIPELINE_BUDGET_STOP_DAYS = 30;

export const PipelineHealthSchema = z
  .object({
    Sources: z.array(
      z
        .object({
          Source: SourceNameSchema,
          /** Null when the source never ran in this deployment. */
          LastRun: z
            .object({
              Id: z.string().min(1),
              Status: IngestionRunStatusSchema,
              StartedAt: IsoDateTimeSchema,
              EndedAt: IsoDateTimeSchema.nullable(),
              Counts: IngestionRunCountsSchema,
              FailureCount: z.number().int().min(0),
              Failures: z.array(IngestionRunFailureSchema).max(PIPELINE_FAILURES_SHOWN),
            })
            .strict()
            .nullable(),
        })
        .strict(),
    ),
    Processing: z
      .object({
        Id: z.string().min(1),
        Day: IsoDateSchema,
        Status: IngestionRunStatusSchema,
        StartedAt: IsoDateTimeSchema,
        EndedAt: IsoDateTimeSchema.nullable(),
        Counts: ProcessingRunCountsSchema,
        FailureCount: z.number().int().min(0),
        Failures: z.array(ProcessingRunFailureSchema).max(PIPELINE_FAILURES_SHOWN),
      })
      .strict()
      .nullable(),
    Opportunities: z
      .object({
        Incomplete: z.number().int().min(0),
        Running: z.number().int().min(0),
        /** Candidates whose re-drive gave up (`redrive.final`), so an admin may rerun them. */
        FailedForGood: z.number().int().min(0),
      })
      .strict(),
    BudgetStops: z.array(
      z
        .object({
          Day: IsoDateSchema,
          StoppedAt: IsoDateTimeSchema,
          Limit: z.number().min(0),
          Spent: z.number().min(0),
        })
        .strict(),
    ),
  })
  .strict();
export type PipelineHealth = z.infer<typeof PipelineHealthSchema>;
