import {
  DEFAULT_GENERIC_CUSTOMER_TERMS,
  DEFAULT_MAX_CANDIDATES,
  type ModelConfig,
} from "@roi/models";

import { type BudgetEstimate } from "./budget/daily-budget.js";
import { MODEL_BACKED_STEPS, type AgentModels } from "./candidate/agents/common.js";
import { JUDGE_RUBRIC_VERSION, JUDGE_SAMPLING } from "./judge/rubric.js";
import { MODEL_CONFIG } from "./model-config.js";

/**
 * Runtime configuration of phase 2 processing (docs/kt/phase-2/schema.md, defaults in
 * docs/kt/architecture/defaults.md). The text consumer of WP4 reads the `text.*` keys; the
 * consumers of WP5 to WP7 read the others. `Enabled` stays off until an environment turns it on.
 */
export type ProcessingConfig = {
  /** `processing.enabled`: turns the phase 2 consumers on per environment. */
  Enabled: boolean;
  /** `triage.admission_pool_days`: how long a passing publication waits for admission (ADR 0055). */
  AdmissionPoolDays: number;
  /** `extraction.full_text_max_chars`: cut before the call; the quote check uses the cut text. */
  FullTextMaxChars: number;
  /** `extraction.max_candidates_per_publication`: the hard cap on candidates (REQ-PROC-004 AC2). */
  MaxCandidates: number;
  /**
   * `extraction.generic_customer_terms`: parties that never count as `Customer` (REQ-PROC-009
   * AC4, ADR 0066). Changes by reviewed pull request.
   */
  GenericCustomerTerms: readonly string[];
  /** `embedding.batch_size`: messages per embedding call. */
  EmbeddingBatchSize: number;
  /** `retraction.lookback_days`: how far back the weekly retraction check looks (ADR 0061). */
  RetractionLookbackDays: number;
  /** `model.price_table_version`: price table used when the gateway gives no cost (REQ-NFR-011 AC2). */
  PriceTableVersion: string;
  /**
   * `text.max_pdf_bytes`: a stored PDF larger than this is not opened for its text, so one
   * file cannot exhaust the Worker's memory (ADR 0009, measured in WP4).
   */
  TextMaxPdfBytes: number;
  /** `text.max_pages`: a PDF with more pages is not read (ADR 0009, measured in WP4). */
  TextMaxPages: number;
  /** `text.min_chars`: less text than this means no usable text layer, as in a scan. */
  TextMinChars: number;
  /**
   * `text.backfill_per_run`: stored PDFs without text that each ingestion start queues for
   * extraction, so PDFs stored before WP4 get their text too.
   */
  TextBackfillPerRun: number;
  /** `triage.accept_score_cut`: the share of true signals a publication needs (REQ-PROC-008). */
  AcceptScoreCut: number;
  /**
   * `ingestion.daily_extraction_limit`: publications admitted to extraction a UTC day
   * (REQ-PROC-005), per environment (`EXTRACTION_DAILY_LIMIT`, ADR 0203).
   */
  DailyExtractionLimit: number;
  /**
   * `extraction.full_text_wait_hours`: how long the admission waits for a publication's full
   * text before it admits it on the abstract (ADR 0065, REQ-PROC-011).
   */
  FullTextWaitHours: number;
  /**
   * `budget.expected_daily_triaged`: triage calls a day in the budget formula, per environment
   * (`BUDGET_EXPECTED_DAILY_TRIAGED`). The largest measured day until a steady state is known
   * (ADR 0059).
   */
  ExpectedDailyTriaged: number;
  /** `budget.expected_daily_embeddings`: embeddings a day, per environment (`BUDGET_EXPECTED_DAILY_EMBEDDINGS`). */
  ExpectedDailyEmbeddings: number;
  /**
   * `candidate.daily_runs`: candidate runs started a UTC day, per environment
   * (`CANDIDATE_DAILY_RUNS`); 0 starts none. Also the volume of the budget's candidate part
   * (ADR 0196).
   */
  DailyCandidateRuns: number;
  /**
   * `candidate.runs_per_minute`: the pace of the starts. A run makes at least four calls to the
   * extraction model, whose limit is 20 requests a minute (ADR 0118, ADR 0196).
   */
  CandidateRunsPerMinute: number;
  /** `budget.phase2_multiplier`: the margin on the daily budget (ADR 0059). */
  BudgetMultiplier: number;
  /**
   * `budget.measured_cost_days` and `budget.measured_cost_min_items`: the measured cost per item
   * replaces the estimate once this many items over this many complete days are behind it
   * (ADR 0032).
   */
  BudgetMeasuredDays: number;
  BudgetMeasuredMinItems: number;
  /** The estimate behind the budget until a cost is measured (ADR 0032, ADR 0059). */
  BudgetEstimate: BudgetEstimate;
  /**
   * `monitor.baseline_days`, `monitor.drift_band`, `monitor.min_window_items`,
   * `monitor.min_expected_events`, and `monitor.near_duplicate_cosine`: the daily quality
   * section and its drift alert (ADR 0071, ADR 0147).
   */
  MonitorBaselineDays: number;
  /** `monitor.window_days` (ADR 0206). */
  MonitorWindowDays: number;
  MonitorDriftBand: number;
  MonitorMinWindowItems: number;
  MonitorMinExpectedEvents: number;
  /** `monitor.min_deviations` (ADR 0200). */
  MonitorMinDeviations: number;
  MonitorNearDuplicateCosine: number;
  /** `recovery.max_redrives`: re-drives of an item's failed step before it is failed-final (ADR 0063). */
  MaxRedrives: number;
  /** `recovery.max_redrives_per_day`: items re-driven a UTC day (ADR 0063). */
  MaxRedrivesPerDay: number;
  /** `recovery.dead_letter_replay_hours`: delay before a dead letter is replayed, at most twice (REQ-DATA-012). */
  DeadLetterReplayHours: number;
  /** `recovery.breaker_failure_share`: share of `provider-error` calls in an hour that pauses a step. */
  BreakerFailureShare: number;
  /**
   * `recovery.breaker_min_calls`: calls a step needs in the hour before the share is judged, so
   * one failed call at the start of a day does not pause the step (WP6).
   */
  BreakerMinCalls: number;
  /**
   * `model.extraction_requests_per_minute`: the pace of extraction messages, 18 a minute, below
   * the request limit of `model.extraction` on Workers AI (20 for a paid model), so retries after
   * a 429 fit too (REQ-NFR-010, ADR 0118, ADR 0142).
   */
  ExtractionRequestsPerMinute: number;
  /** `model.max_attempts`: attempts per step, including retries (REQ-AGENT-009). */
  ModelMaxAttempts: number;
  /**
   * `model.semaphore_max`: Workers AI calls in flight across the platform, held by the
   * `ModelLimiter` Durable Object (REQ-AGENT-012, ADR 0017).
   */
  ModelSemaphoreMax: number;
  /**
   * `model.semaphore_lease_ms`: how long a slot is held at most. Longer than any one provider
   * call, so only a crashed holder's slot expires.
   */
  ModelSemaphoreLeaseMs: number;
  /**
   * `model.triage`: the model of the triage step, chosen by benchmark round two (ADR 0088,
   * OQ-036). Temperature and output budget come with the prompt version (`TRIAGE_SAMPLING`).
   */
  TriageModel: ModelConfig;
  /**
   * `model.extraction`: the model of the extraction step, chosen by benchmark round three
   * (ADR 0091, OQ-036), at its default reasoning. Temperature and output budget come with the
   * prompt version (`EXTRACTION_SAMPLING`).
   */
  ExtractionModel: ModelConfig;
  /**
   * `model.<agent>` of the candidate steps (REQ-AGENT-014, ADR 0134). Temperature and output
   * budget come with each prompt version. Research Analyst, Market Analysis, and Competition are
   * provisional until a benchmark round settles them.
   */
  AgentModels: AgentModels;
  /**
   * `model.judge`: the live judge (REQ-REV-013, ADR 0209), of another family than every model it
   * judges. Not in `model-config.ts`, because no eval reads it.
   */
  JudgeModel: ModelConfig;
  /** `judge.daily_budget_eur`: the judge's own limit, apart from the daily model budget. */
  JudgeDailyBudgetEur: number;
  /** `judge.sample_triage`, `judge.sample_candidates`, `judge.sample_runs`. */
  JudgeSampleTriage: number;
  JudgeSampleCandidates: number;
  JudgeSampleRuns: number;
  /** `judge.calls_per_trigger`: outputs judged per half-hourly recovery trigger. */
  JudgeCallsPerTrigger: number;
  /** `review.daily_cases`: cases the owner is asked to review a day (REQ-REV-014). */
  ReviewDailyCases: number;
  /** `pattern.min_verdicts`, `pattern.window_days` (REQ-REV-015, ADR 0210). */
  PatternMinVerdicts: number;
  PatternWindowDays: number;
};

export const DEFAULT_PROCESSING_CONFIG: ProcessingConfig = {
  Enabled: false,
  AdmissionPoolDays: 7,
  FullTextMaxChars: 24_000,
  MaxCandidates: DEFAULT_MAX_CANDIDATES,
  GenericCustomerTerms: DEFAULT_GENERIC_CUSTOMER_TERMS,
  EmbeddingBatchSize: 50,
  RetractionLookbackDays: 30,
  PriceTableVersion: "2026-12-22",
  TextMaxPdfBytes: 20 * 1024 * 1024,
  TextMaxPages: 100,
  TextMinChars: 200,
  TextBackfillPerRun: 500,
  AcceptScoreCut: 0.55,
  DailyExtractionLimit: 400,
  FullTextWaitHours: 24,
  ExpectedDailyTriaged: 100,
  ExpectedDailyEmbeddings: 100,
  DailyCandidateRuns: 0,
  CandidateRunsPerMinute: 1,
  BudgetMultiplier: 1.5,
  BudgetMeasuredDays: 7,
  BudgetMeasuredMinItems: 20,
  BudgetEstimate: {
    TriageUsdPerItem: 0.0000876,
    ExtractionUsdPerItem: 0.002344,
    MeanAbstractTokens: 373,
    CharsPerToken: 4,
    EmbeddingInputTokens: 400,
    CandidateUsdPerItem: 0.063,
  },
  MonitorBaselineDays: 14,
  MonitorWindowDays: 7,
  MonitorDriftBand: 0.5,
  MonitorMinWindowItems: 20,
  MonitorMinExpectedEvents: 5,
  MonitorMinDeviations: 3,
  MonitorNearDuplicateCosine: 0.92,
  MaxRedrives: 3,
  MaxRedrivesPerDay: 20,
  DeadLetterReplayHours: 6,
  BreakerFailureShare: 0.5,
  BreakerMinCalls: 10,
  ExtractionRequestsPerMinute: 18,
  ModelMaxAttempts: 3,
  ModelSemaphoreMax: 8,
  ModelSemaphoreLeaseMs: 300_000,
  ...MODEL_CONFIG,
  JudgeModel: {
    Model: "@cf/openai/gpt-oss-120b",
    PromptVersion: JUDGE_RUBRIC_VERSION,
    OutputMode: "json-schema",
    Temperature: JUDGE_SAMPLING.Temperature,
    MaxTokens: JUDGE_SAMPLING.MaxTokens,
  },
  JudgeDailyBudgetEur: 0.15,
  JudgeSampleTriage: 10,
  JudgeSampleCandidates: 10,
  JudgeSampleRuns: 5,
  JudgeCallsPerTrigger: 5,
  ReviewDailyCases: 5,
  PatternMinVerdicts: 3,
  PatternWindowDays: 14,
};

/** A Workers AI model ID with its provider, name, and no floating suffix (REQ-AGENT-014 AC1). */
const PINNED_MODEL = /^@cf\/[a-z0-9-]+\/[a-z0-9][a-z0-9.-]*$/u;
const FLOATING = /(^|[-.])(latest|stable|preview|default)$/u;

/**
 * The configuration check of REQ-AGENT-014 AC1: every model of a model-backed step is an exact
 * Workers AI model ID, not a floating alias, and has a price in the configured price table, so
 * a version change is a reviewed price-table and configuration change. Returns the problems.
 */
export function checkPinnedModels(
  config: Pick<ProcessingConfig, "TriageModel" | "ExtractionModel" | "AgentModels" | "JudgeModel">,
  pricedModels: ReadonlySet<string>,
): string[] {
  const models: Array<[string, ModelConfig]> = [
    ["model.triage", config.TriageModel],
    ["model.extraction", config.ExtractionModel],
    ["model.judge", config.JudgeModel],
    ...MODEL_BACKED_STEPS.map((step): [string, ModelConfig] => [
      `model.${step}`,
      config.AgentModels[step],
    ]),
  ];
  return models.flatMap(([key, model]) => {
    if (!PINNED_MODEL.test(model.Model) || FLOATING.test(model.Model)) {
      return [`${key}: ${model.Model} is not an exact model ID`];
    }
    if (!pricedModels.has(model.Model)) {
      return [`${key}: ${model.Model} has no price in the configured price table`];
    }
    return [];
  });
}

/** The Worker variables the loader reads; every one is optional and falls back to the default. */
export type ProcessingVars = {
  PROCESSING_ENABLED?: string;
  BUDGET_EXPECTED_DAILY_TRIAGED?: string;
  BUDGET_EXPECTED_DAILY_EMBEDDINGS?: string;
  CANDIDATE_DAILY_RUNS?: string;
  EXTRACTION_DAILY_LIMIT?: string;
};

/**
 * The processing configuration for an environment. `processing.enabled`, the two expected
 * daily volumes of the budget, and the daily candidate runs vary per environment (`wrangler.toml` vars); the other keys
 * change by reviewed pull request. An unrecognized value throws, so a typo cannot turn
 * processing on or change the budget.
 */
export function loadProcessingConfig(vars: ProcessingVars): ProcessingConfig {
  return {
    ...DEFAULT_PROCESSING_CONFIG,
    Enabled: parseFlag(vars.PROCESSING_ENABLED),
    ExpectedDailyTriaged: parseCount(
      "BUDGET_EXPECTED_DAILY_TRIAGED",
      vars.BUDGET_EXPECTED_DAILY_TRIAGED,
      DEFAULT_PROCESSING_CONFIG.ExpectedDailyTriaged,
    ),
    ExpectedDailyEmbeddings: parseCount(
      "BUDGET_EXPECTED_DAILY_EMBEDDINGS",
      vars.BUDGET_EXPECTED_DAILY_EMBEDDINGS,
      DEFAULT_PROCESSING_CONFIG.ExpectedDailyEmbeddings,
    ),
    DailyExtractionLimit: parseCount(
      "EXTRACTION_DAILY_LIMIT",
      vars.EXTRACTION_DAILY_LIMIT,
      DEFAULT_PROCESSING_CONFIG.DailyExtractionLimit,
    ),
    DailyCandidateRuns: parseCount(
      "CANDIDATE_DAILY_RUNS",
      vars.CANDIDATE_DAILY_RUNS,
      DEFAULT_PROCESSING_CONFIG.DailyCandidateRuns,
    ),
  };
}

function parseCount(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const trimmed = value.trim();
  if (!/^\d+$/u.test(trimmed)) {
    throw new Error(`${name} must be a whole number, got "${value}"`);
  }
  return Number(trimmed);
}

function parseFlag(value: string | undefined): boolean {
  if (value === undefined || value.trim() === "") {
    return DEFAULT_PROCESSING_CONFIG.Enabled;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }
  throw new Error(`PROCESSING_ENABLED must be "true" or "false", got "${value}"`);
}
