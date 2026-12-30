import { ModelCallRecordSchema, TriageSignalsSchema } from "@roi/models";
import { z } from "zod";

import { type JudgeCallRecord } from "../analysis/judge.js";
import { type BenchmarkPlan, type RunCheckpoint } from "./run.js";

/**
 * Schemas of the files a round leaves behind for `--resume`: `run.json` with the plan, and one
 * `checkpoint.jsonl` line per finished run (REQ-TEST-006, REQ-NFR-021 AC15). They are read back
 * through these schemas, never cast. Each schema is typed as the type it reads, so a field
 * added to the type without the schema fails the typecheck; the round-trip test in
 * `stored-run.test.ts` catches a field the schema would drop.
 */

const BenchmarkStepSchema = z.enum([
  "triage",
  "extraction",
  "research-analyst",
  "problem-discovery",
  "relevance",
  "market-analysis",
  "competition",
  "startup-generator",
]);

const ratio = z.number().min(0).max(1);
const count = z.number().int().nonnegative();
const SignalFiguresSchema = z.record(TriageSignalsSchema.keyof(), z.number());

const TriageConfusionSchema = z.object({
  TruePositive: count,
  FalsePositive: count,
  FalseNegative: count,
  TrueNegative: count,
  Invalid: count,
});

const TriageMetricsSchema = z.object({
  Entries: count,
  Confusion: TriageConfusionSchema,
  Accuracy: z.number(),
  Precision: z.number(),
  Recall: z.number(),
  F1: z.number(),
  SignalAgreement: SignalFiguresSchema,
});

const TriagePredictionSchema = z
  .object({ Accepted: z.boolean(), Signals: TriageSignalsSchema })
  .nullable();

const ExtractionFiguresSchema = z.object({
  Matching: z.object({
    TruePositive: count,
    Returned: count,
    Expected: count,
    Precision: z.number(),
    Recall: z.number(),
    F1: z.number(),
  }),
  EmptyEntryAccuracy: z.number().nullable(),
  Quotes: z.object({
    FirstAttempt: z.number().nullable(),
    NormalisedOnly: z.number().nullable(),
    Dropped: z.number().nullable(),
    Positions: z.array(z.number()),
  }),
  Brier: z.number().nullable(),
  TopThirdAtLeastBottom: z.boolean().nullable(),
  Counts: z.array(z.object({ Id: z.string(), CandidateCount: count.nullable() })),
});

const RunSummarySchema = z.object({
  Run: z.number().int().positive(),
  PassRate: ratio,
  ThresholdPassed: z.boolean(),
  SignalAgreement: SignalFiguresSchema.exactOptional(),
  Precision: z.number().exactOptional(),
  Recall: z.number().exactOptional(),
  Accuracy: z.number().exactOptional(),
  F1: z.number().exactOptional(),
  Confusion: TriageConfusionSchema.exactOptional(),
  ByIndustry: z.record(z.string(), TriageMetricsSchema).exactOptional(),
  TriagePredictions: z
    .array(z.object({ Id: z.string(), Predicted: TriagePredictionSchema }))
    .exactOptional(),
  Extraction: ExtractionFiguresSchema.exactOptional(),
  FactsPresent: count.exactOptional(),
  FactsJudged: count.exactOptional(),
  JudgeErrors: count.exactOptional(),
  CriteriaPassed: count.exactOptional(),
  CriteriaJudged: count.exactOptional(),
  FailureCounts: z.record(z.string(), count).exactOptional(),
  TamArithmetic: z.object({ Consistent: count, TooHigh: count, Unreadable: count }).exactOptional(),
});

const JudgeCallRecordSchema: z.ZodType<JudgeCallRecord> = z.object({
  Id: z.string(),
  RunId: z.string(),
  EntryId: z.string(),
  Model: z.string(),
  RubricVersion: z.string(),
  InputTokens: count,
  OutputTokens: count,
  CostEur: z.number().nonnegative(),
  LatencyMs: z.number().nonnegative(),
  Outcome: z.enum(["ok", "refusal", "invalid-output", "provider-error"]),
  GatewayLogId: z.string().nullable(),
  CreatedAt: z.string(),
});

export const RunCheckpointSchema: z.ZodType<RunCheckpoint> = z.object({
  BenchmarkId: z.string().min(1),
  Step: BenchmarkStepSchema,
  Model: z.string().min(1),
  Run: z.number().int().positive(),
  Summary: RunSummarySchema,
  EntryPassed: z.record(z.string(), z.boolean()),
  Outcomes: z.array(
    z.object({
      Ok: z.boolean(),
      FirstAttempt: z.boolean(),
      Repaired: z.boolean(),
      BudgetExhausted: z.boolean(),
    }),
  ),
  BudgetRefused: count,
  Records: z.array(ModelCallRecordSchema),
  Raw: z.array(
    z.object({
      BenchmarkId: z.string(),
      Step: BenchmarkStepSchema,
      Model: z.string(),
      Run: z.number().int().positive(),
      PublicationId: z.string(),
      Call: count,
      GatewayLogId: z.string().nullable(),
      Response: z.unknown(),
      Error: z.string().nullable(),
    }),
  ),
  JudgeRecords: z.array(JudgeCallRecordSchema).exactOptional(),
});

const BenchmarkPlanSchema: z.ZodType<BenchmarkPlan> = z.object({
  BenchmarkId: z.string().min(1),
  Steps: z.array(BenchmarkStepSchema).min(1),
  Models: z.partialRecord(BenchmarkStepSchema, z.array(z.string())),
  Runs: z.number().int().positive(),
  OutputMode: z.enum(["json-schema", "prompt-only"]),
  BudgetEur: z.number().positive(),
});

/** The plan of a round as stored next to its checkpoints, so `--resume` can continue it. */
export const StoredRunSchema = z.object({
  Plan: BenchmarkPlanSchema,
  Limit: z.number().int().positive().nullable(),
  PriceTableVersion: z.string().min(1),
  /** Absent in rounds stored before ADR 0122, which ran on the plain sets. */
  Injection: z.boolean().exactOptional(),
});
export type StoredRun = z.infer<typeof StoredRunSchema>;
