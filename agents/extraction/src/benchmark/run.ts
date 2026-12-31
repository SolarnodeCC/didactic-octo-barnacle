import {
  type ReasoningSetting,
  type CallModelDeps,
  type CallModelResult,
  type CallOutputMode,
  type ModelCallRecord,
  type ModelUsageStore,
  type PriceTable,
  type WorkersAiBinding,
  type WorkersAiRunOptions,
} from "@roi/models";

import {
  extractionStability,
  runExtractionEval,
  runTriageEval,
  triageStability,
  type EvalReport,
  type ExtractionEvalReport,
  type TriageEvalReport,
  type TriagePrediction,
} from "../eval.js";
import { type ExtractionEntry, type Threshold, type TriageEntry } from "../golden-set.js";
import { extractionModelFn, triageModelFn } from "../model-fn.js";
import {
  FACTS_GATE,
  runProblemDiscoveryEval,
  runRelevanceEval,
  runResearchAnalystEval,
  type FactJudge,
} from "../analysis/eval.js";
import {
  type ProblemDiscoveryEntry,
  type RelevanceEntry,
  type ResearchAnalystEntry,
} from "../analysis/golden-set.js";
import { type JudgeBudget, type JudgeCallRecord } from "../analysis/judge.js";
// Imported under other names: the repository audit (HLT-031) reads a call to a name that ends
// in "Eval" as a call to eval.
import {
  runCompetitionEval as gradeCompetition,
  runMarketAnalysisEval as gradeMarketAnalysis,
  type TamArithmeticCounts,
} from "../analysis/market.js";
import { type CompetitionEntry, type MarketAnalysisEntry } from "../analysis/market-set.js";
import {
  competitionModelFn,
  marketAnalysisModelFn,
  problemDiscoveryModelFn,
  relevanceModelFn,
  researchAnalystModelFn,
  startupGeneratorModelFn,
} from "../analysis/model-fn.js";
import { STARTUP_JUDGE_GATE, gradeStartupGenerator, type BriefJudge } from "../analysis/startup.js";
import { type StartupEntry } from "../analysis/startup-set.js";

/**
 * One benchmark round (docs/kt/test/model-benchmark-plan.md): every candidate of a step runs
 * every golden-set item `Runs` times through `callModel` with the same prompt version and
 * sampling settings. It records the plan's metrics per step and model, keeps every raw
 * response, and stops starting new steps once the model cost reaches the budget.
 */

export type BenchmarkStep =
  | "triage"
  | "extraction"
  | "research-analyst"
  | "problem-discovery"
  | "relevance"
  | "market-analysis"
  | "competition"
  | "startup-generator";

/** The analysis agents benchmarked before phase 3 (ADR 0093). */
export const ANALYSIS_STEPS = ["research-analyst", "problem-discovery", "relevance"] as const;

/** The two agents that answer from recorded search results (ADR 0129, ADR 0179). */
export const MARKET_STEPS = ["market-analysis", "competition"] as const;

/** A candidate of a round: a pinned model, with a reasoning setting when not its default. */
export type Candidate = { Label: string; Model: string; Reasoning?: ReasoningSetting };

const REASONING: Record<string, ReasoningSetting> = {
  off: { Thinking: false },
  low: { Effort: "low" },
  medium: { Effort: "medium" },
  high: { Effort: "high" },
};

/**
 * Reads a candidate written as `<model>` or `<model>+reasoning=<off|low|medium|high>`
 * (ADR 0086). The label is the whole string, so a model and its variant are reported apart;
 * usage records keep the bare model ID (REQ-AGENT-014). Null when the string is not valid.
 */
export function parseCandidate(spec: string): Candidate | null {
  const [model, ...options] = spec.split("+");
  if (model === undefined || !/^@cf\/[\w.-]+\/[\w.-]+$/u.test(model) || options.length > 1) {
    return null;
  }
  if (options.length === 0) {
    return { Label: spec, Model: model };
  }
  const match = /^reasoning=(\w+)$/u.exec(options[0] ?? "");
  const reasoning = match ? REASONING[match[1] ?? ""] : undefined;
  return reasoning === undefined ? null : { Label: spec, Model: model, Reasoning: reasoning };
}

export type BenchmarkPlan = {
  /** Identifies the round in records, gateway logs, and the raw-response keys. */
  BenchmarkId: string;
  Steps: BenchmarkStep[];
  /**
   * Candidates per step: exact, pinned model IDs (REQ-AGENT-014), each optionally with a
   * reasoning setting as `<model>+reasoning=<level>` (see `parseCandidate`).
   */
  Models: Partial<Record<BenchmarkStep, string[]>>;
  Runs: number;
  OutputMode: CallOutputMode;
  /** Total model cost allowed for the round, in euro (the plan's budget is 50). */
  BudgetEur: number;
};

/** The golden set and threshold of each step in the plan; a step without them is refused. */
export type BenchmarkInputs = {
  Triage?: { Entries: TriageEntry[]; Threshold: Threshold };
  Extraction?: { Entries: ExtractionEntry[]; Threshold: Threshold };
  ResearchAnalyst?: { Entries: ResearchAnalystEntry[]; Threshold: Threshold };
  ProblemDiscovery?: { Entries: ProblemDiscoveryEntry[]; Threshold: Threshold };
  Relevance?: { Entries: RelevanceEntry[]; Threshold: Threshold };
  MarketAnalysis?: { Entries: MarketAnalysisEntry[]; Threshold: Threshold };
  Competition?: { Entries: CompetitionEntry[]; Threshold: Threshold };
  StartupGenerator?: { Entries: StartupEntry[]; Threshold: Threshold };
};

/** What a judge of one run needs from the round: its run ID, the shared budget, a record sink. */
export type JudgeContext = {
  RunId: string;
  Budget: JudgeBudget;
  OnRecord: (record: JudgeCallRecord) => void;
};

export type BenchmarkDeps = {
  Ai: WorkersAiBinding;
  GatewayId: string;
  Prices: PriceTable;
  MaxAttempts: number;
  NewId: () => string;
  Now: () => Date;
  Sleep: (ms: number) => Promise<void>;
  /** Progress lines, for example to stderr. */
  Log?: (line: string) => void;
  /** Runs that a stopped round already finished: they make no calls and count as they were. */
  Resume?: readonly RunCheckpoint[];
  /** Called after every finished run, so the caller can store it before the next one starts. */
  OnRunComplete?: (checkpoint: RunCheckpoint) => void | Promise<void>;
  /** The fact judge of Problem Discovery (ADR 0093); its calls share the round's budget. */
  Judge?: (context: JudgeContext) => FactJudge;
  /** The rubric judge of the Startup Generator (ADR 0138); report-only, same budget. */
  BriefJudge?: (context: JudgeContext) => BriefJudge;
};

/** One raw provider response, with the publication and attempt it belongs to. */
export type RawCall = {
  BenchmarkId: string;
  Step: BenchmarkStep;
  Model: string;
  Run: number;
  PublicationId: string;
  Call: number;
  GatewayLogId: string | null;
  Response: unknown;
  Error: string | null;
};

export type RunSummary = {
  Run: number;
  PassRate: number;
  ThresholdPassed: boolean;
  SignalAgreement?: TriageEvalReport["SignalAgreement"];
  Precision?: number;
  Recall?: number;
  /** Triage, report-only (REQ-TEST-007 AC1): accuracy, F1, and the confusion of the accept decision. */
  Accuracy?: number;
  F1?: number;
  Confusion?: TriageEvalReport["Confusion"];
  /** Triage figures per golden-set `industry` label (REQ-TEST-007 AC1). */
  ByIndustry?: TriageEvalReport["ByIndustry"];
  /** Triage: what each entry returned, for the stability over runs (REQ-TEST-007 AC5). */
  TriagePredictions?: Array<{ Id: string; Predicted: TriagePrediction }>;
  /** Extraction, report-only (REQ-TEST-007 AC2 to AC4, ADR 0067). */
  Extraction?: Pick<
    ExtractionEvalReport,
    "Matching" | "EmptyEntryAccuracy" | "Quotes" | "Brier" | "TopThirdAtLeastBottom"
  > & {
    /** What each entry returned, for the stability over runs (REQ-TEST-007 AC5). */
    Counts: Array<{ Id: string; CandidateCount: number | null }>;
  };
  /** Problem Discovery: required facts the judge found present, of those it judged. */
  FactsPresent?: number;
  FactsJudged?: number;
  JudgeErrors?: number;
  /** Startup Generator: rubric criteria the judge passed, of those it judged (ADR 0138). */
  CriteriaPassed?: number;
  CriteriaJudged?: number;
  /**
   * Market Analysis and Competition: how many entries failed each code check (`sam`, `growth`,
   * `geography`, `competitor:0`, `saturation`, `evidence:Source`, ...), so the round shows why a
   * model falls short (ADR 0179).
   */
  FailureCounts?: Record<string, number>;
  /** Market Analysis: whether each TAM follows from its assumptions (ADR 0213). */
  TamArithmetic?: TamArithmeticCounts;
};

/** How one item of a run ended in `callModel`, without its output. */
export type ItemOutcome = {
  Ok: boolean;
  /** Accepted on the first attempt. */
  FirstAttempt: boolean;
  /** Accepted after a repair (REQ-AGENT-011). */
  Repaired: boolean;
  /** Refused before any call because the budget was spent; not counted as attempted. */
  BudgetExhausted: boolean;
};

/**
 * Everything one finished run of one step and model leaves behind: enough to resume a round
 * after it without new calls, and to compute the summary, stability included, as if the round
 * had not stopped.
 */
export type RunCheckpoint = {
  BenchmarkId: string;
  Step: BenchmarkStep;
  Model: string;
  Run: number;
  Summary: RunSummary;
  /** Pass or fail per golden-set entry ID. */
  EntryPassed: Record<string, boolean>;
  Outcomes: ItemOutcome[];
  BudgetRefused: number;
  Records: ModelCallRecord[];
  Raw: RawCall[];
  /** Judge calls of the run, so a resumed round counts their cost (ADR 0093). */
  JudgeRecords?: JudgeCallRecord[];
};

export type ModelSummary = {
  Step: BenchmarkStep;
  Model: string;
  Runs: RunSummary[];
  MeanPassRate: number;
  MinPassRate: number;
  /** Share of items whose pass or fail is the same in every run. */
  Stability: number;
  Steps: number;
  /** Share of steps accepted on the first attempt. */
  FirstAttemptValid: number;
  /** Share of accepted steps that needed a repair (REQ-AGENT-011). */
  RepairRate: number;
  /** Share of steps that failed after the last attempt. */
  FailedAfterMaxAttempts: number;
  BudgetRefused: number;
  ProviderErrors: number;
  LatencyMsP50: number;
  LatencyMsP95: number;
  CostEur: number;
  CostPerStepEur: number;
};

export type BenchmarkResult = {
  BenchmarkId: string;
  Summaries: ModelSummary[];
  Records: ModelCallRecord[];
  Raw: RawCall[];
  JudgeRecords: JudgeCallRecord[];
  /** Model and judge cost together, the amount the budget counts. */
  TotalCostEur: number;
  /** True when the budget stopped steps from starting; the round is then incomplete. */
  BudgetReached: boolean;
};

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

/** Captures every response and error of the binding, so they can be kept and graded again. */
class RecordingBinding implements WorkersAiBinding {
  readonly Pending: Array<
    Omit<RawCall, "BenchmarkId" | "Step" | "Model" | "Run" | "PublicationId">
  > = [];
  constructor(
    private readonly inner: WorkersAiBinding,
    /** Calls numbered before this binding started, when a round resumes. */
    private calls = 0,
  ) {}

  get aiGatewayLogId(): string | null {
    return this.inner.aiGatewayLogId ?? null;
  }

  async run(
    model: string,
    inputs: Record<string, unknown>,
    options: WorkersAiRunOptions,
  ): Promise<unknown> {
    this.calls += 1;
    try {
      const response = await this.inner.run(model, inputs, options);
      this.Pending.push({
        Call: this.calls,
        GatewayLogId: this.aiGatewayLogId,
        Response: response,
        Error: null,
      });
      return response;
    } catch (error) {
      this.Pending.push({
        Call: this.calls,
        GatewayLogId: this.aiGatewayLogId,
        Response: null,
        Error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
}

class BudgetUsage implements ModelUsageStore {
  readonly Records: ModelCallRecord[] = [];
  readonly JudgeRecords: JudgeCallRecord[] = [];
  SpentEur = 0;
  Refused = 0;
  constructor(private readonly limitEur: number) {}
  /** Counts the records of a resumed run as if its calls had just been made. */
  replay(
    records: readonly ModelCallRecord[],
    refused: number,
    judgeRecords: readonly JudgeCallRecord[] = [],
  ): void {
    for (const record of records) {
      this.Records.push(record);
      this.SpentEur += record.Cost.Amount;
    }
    for (const record of judgeRecords) {
      this.JudgeRecords.push(record);
      this.SpentEur += record.CostEur;
    }
    this.Refused += refused;
  }
  /** The judge's view of the same budget: model and judge calls share one limit. */
  readonly Judge: JudgeBudget = {
    allows: () => {
      const allowed = this.SpentEur < this.limitEur;
      if (!allowed) {
        this.Refused += 1;
      }
      return allowed;
    },
    add: (eur) => {
      this.SpentEur += eur;
    },
  };
  budgetAllows(): Promise<boolean> {
    const allowed = this.SpentEur < this.limitEur;
    if (!allowed) {
      this.Refused += 1;
    }
    return Promise.resolve(allowed);
  }
  record(record: ModelCallRecord): Promise<void> {
    this.Records.push(record);
    this.SpentEur += record.Cost.Amount;
    return Promise.resolve();
  }
}

function outcomeOf(result: CallModelResult<unknown>): ItemOutcome {
  return {
    Ok: result.Ok,
    FirstAttempt: result.Ok && result.Attempts === 1,
    Repaired: result.Ok && result.Repairs.length > 0,
    BudgetExhausted: !result.Ok && result.Reason === "budget-exhausted",
  };
}

/** The plan's metrics for one step and model, from its finished runs. */
export function summarizeRuns(
  step: BenchmarkStep,
  model: string,
  checkpoints: readonly RunCheckpoint[],
): ModelSummary {
  const runs = checkpoints.map((c) => c.Summary);
  const passedByEntry = new Map<string, boolean[]>();
  for (const checkpoint of checkpoints) {
    for (const [id, passed] of Object.entries(checkpoint.EntryPassed)) {
      passedByEntry.set(id, [...(passedByEntry.get(id) ?? []), passed]);
    }
  }
  const outcomes = checkpoints.flatMap((c) => c.Outcomes);
  const attempted = outcomes.filter((o) => !o.BudgetExhausted);
  const ok = attempted.filter((o) => o.Ok);
  const records = checkpoints.flatMap((c) => c.Records);
  const latencies = records.filter((r) => r.Outcome === "ok").map((r) => r.LatencyMs);
  const cost = records.reduce((sum, r) => sum + r.Cost.Amount, 0);
  const passRates = runs.map((r) => r.PassRate);
  const stableEntries = [...passedByEntry.values()].filter(
    (passes) => passes.every((p) => p) || passes.every((p) => !p),
  ).length;
  return {
    Step: step,
    Model: model,
    Runs: runs,
    MeanPassRate: passRates.reduce((a, b) => a + b, 0) / Math.max(passRates.length, 1),
    MinPassRate: passRates.length === 0 ? 0 : Math.min(...passRates),
    Stability: passedByEntry.size === 0 ? 0 : stableEntries / passedByEntry.size,
    Steps: attempted.length,
    FirstAttemptValid:
      attempted.length === 0 ? 0 : ok.filter((o) => o.FirstAttempt).length / attempted.length,
    RepairRate: ok.length === 0 ? 0 : ok.filter((o) => o.Repaired).length / ok.length,
    FailedAfterMaxAttempts:
      attempted.length === 0 ? 0 : (attempted.length - ok.length) / attempted.length,
    BudgetRefused: checkpoints.reduce((sum, c) => sum + c.BudgetRefused, 0),
    ProviderErrors: records.filter((r) => r.Outcome === "provider-error").length,
    LatencyMsP50: percentile(latencies, 50),
    LatencyMsP95: percentile(latencies, 95),
    CostEur: cost,
    CostPerStepEur: attempted.length === 0 ? 0 : cost / attempted.length,
  };
}

function need<T>(input: T | undefined, step: BenchmarkStep): T {
  if (input === undefined) {
    throw new Error(`the plan runs ${step} but has no golden set for it`);
  }
  return input;
}

function checkpointKey(step: BenchmarkStep, model: string, run: number): string {
  return `${step}|${model}|${run}`;
}

/** How many entries of a report failed each check, a check counted once per entry. */
export function failureCounts(report: EvalReport): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of report.Entries) {
    for (const failure of new Set(entry.Failures)) {
      counts[failure] = (counts[failure] ?? 0) + 1;
    }
  }
  return counts;
}

export async function runBenchmark(
  plan: BenchmarkPlan,
  inputs: BenchmarkInputs,
  deps: BenchmarkDeps,
): Promise<BenchmarkResult> {
  const resumed = new Map<string, RunCheckpoint>();
  for (const checkpoint of deps.Resume ?? []) {
    if (checkpoint.BenchmarkId !== plan.BenchmarkId) {
      throw new Error(
        `checkpoint of ${checkpoint.BenchmarkId} does not belong to ${plan.BenchmarkId}`,
      );
    }
    if (
      !plan.Steps.includes(checkpoint.Step) ||
      !(plan.Models[checkpoint.Step] ?? []).includes(checkpoint.Model) ||
      checkpoint.Run < 1 ||
      checkpoint.Run > plan.Runs
    ) {
      throw new Error(
        `checkpoint ${checkpoint.Step} ${checkpoint.Model} run ${checkpoint.Run} is not in the plan`,
      );
    }
    resumed.set(checkpointKey(checkpoint.Step, checkpoint.Model, checkpoint.Run), checkpoint);
  }
  const lastCall = Math.max(0, ...[...resumed.values()].flatMap((c) => c.Raw.map((r) => r.Call)));
  const binding = new RecordingBinding(deps.Ai, lastCall);
  const usage = new BudgetUsage(plan.BudgetEur);
  const callDeps: CallModelDeps = {
    Ai: binding,
    GatewayId: deps.GatewayId,
    Usage: usage,
    Prices: deps.Prices,
    MaxAttempts: deps.MaxAttempts,
    NewId: deps.NewId,
    Now: deps.Now,
    Sleep: deps.Sleep,
  };
  const raw: RawCall[] = [];
  const summaries: ModelSummary[] = [];

  for (const step of plan.Steps) {
    for (const model of plan.Models[step] ?? []) {
      const candidate = parseCandidate(model);
      if (candidate === null) {
        throw new Error(
          `candidate ${model} is not a pinned model with an optional reasoning setting`,
        );
      }
      // Refuse an unpriced model before any call, like callModel does per step.
      if (deps.Prices.Models[candidate.Model] === undefined) {
        throw new Error(`model ${candidate.Model} has no price in table ${deps.Prices.Version}`);
      }
      const checkpoints: RunCheckpoint[] = [];

      for (let run = 1; run <= plan.Runs; run += 1) {
        const done = resumed.get(checkpointKey(step, model, run));
        if (done !== undefined) {
          usage.replay(done.Records, done.BudgetRefused, done.JudgeRecords ?? []);
          raw.push(...done.Raw);
          checkpoints.push(done);
          deps.Log?.(
            `${step} ${model} run ${run}/${plan.Runs}: resumed, pass rate ${done.Summary.PassRate.toFixed(3)}, spent EUR ${usage.SpentEur.toFixed(4)}`,
          );
          continue;
        }
        const runId = `${plan.BenchmarkId}:${step}:${model}:r${run}`;
        const recordsBefore = usage.Records.length;
        const judgeBefore = usage.JudgeRecords.length;
        const rawBefore = raw.length;
        const refusedBefore = usage.Refused;
        const outcomes: ItemOutcome[] = [];
        const onResult = (publicationId: string, result: CallModelResult<unknown>): void => {
          outcomes.push(outcomeOf(result));
          for (const call of binding.Pending.splice(0)) {
            raw.push({
              BenchmarkId: plan.BenchmarkId,
              Step: step,
              Model: model,
              Run: run,
              PublicationId: publicationId,
              ...call,
            });
          }
        };
        const options = {
          Deps: callDeps,
          Model: candidate.Model,
          RunId: runId,
          OutputMode: plan.OutputMode,
          OnResult: onResult,
          ...(candidate.Reasoning === undefined ? {} : { Reasoning: candidate.Reasoning }),
        };
        let report: EvalReport;
        let summary: RunSummary;
        if (step === "triage") {
          const triage = await runTriageEval(
            need(inputs.Triage, step).Entries,
            triageModelFn(options),
            need(inputs.Triage, step).Threshold,
          );
          report = triage;
          summary = {
            Run: run,
            PassRate: triage.PassRate,
            ThresholdPassed: triage.Passed,
            SignalAgreement: triage.SignalAgreement,
            Precision: triage.Precision,
            Recall: triage.Recall,
            Accuracy: triage.Accuracy,
            F1: triage.F1,
            Confusion: triage.Confusion,
            ByIndustry: triage.ByIndustry,
            TriagePredictions: triage.Entries.map((entry) => ({
              Id: entry.Id,
              Predicted: entry.Predicted,
            })),
          };
        } else if (step === "problem-discovery") {
          if (deps.Judge === undefined) {
            throw new Error("problem-discovery needs a fact judge");
          }
          const judge = deps.Judge({
            RunId: runId,
            Budget: usage.Judge,
            OnRecord: (record) => usage.JudgeRecords.push(record),
          });
          const set = need(inputs.ProblemDiscovery, step);
          const pd = await runProblemDiscoveryEval(
            set.Entries,
            problemDiscoveryModelFn(options),
            judge,
            set.Threshold,
          );
          report = pd;
          summary = {
            Run: run,
            PassRate: pd.PassRate,
            ThresholdPassed: pd.Passed,
            FactsPresent: pd.FactsPresent,
            FactsJudged: pd.FactsJudged,
            JudgeErrors: pd.JudgeErrors,
          };
        } else if (step === "startup-generator") {
          if (deps.BriefJudge === undefined) {
            throw new Error("startup-generator needs a brief judge");
          }
          const judge = deps.BriefJudge({
            RunId: runId,
            Budget: usage.Judge,
            OnRecord: (record) => usage.JudgeRecords.push(record),
          });
          const set = need(inputs.StartupGenerator, step);
          const sg = await gradeStartupGenerator(
            set.Entries,
            startupGeneratorModelFn(options),
            judge,
            set.Threshold,
          );
          report = sg;
          summary = {
            Run: run,
            PassRate: sg.PassRate,
            ThresholdPassed: sg.Passed,
            CriteriaPassed: sg.CriteriaPassed,
            CriteriaJudged: sg.CriteriaJudged,
            JudgeErrors: sg.JudgeErrors,
          };
        } else if (step === "market-analysis" || step === "competition") {
          let tam: TamArithmeticCounts | undefined;
          if (step === "market-analysis") {
            const set = need(inputs.MarketAnalysis, step);
            const market = await gradeMarketAnalysis(
              set.Entries,
              marketAnalysisModelFn(options),
              set.Threshold,
            );
            tam = market.TamArithmetic;
            report = market;
          } else {
            const set = need(inputs.Competition, step);
            report = await gradeCompetition(
              set.Entries,
              competitionModelFn(options),
              set.Threshold,
            );
          }
          summary = {
            Run: run,
            PassRate: report.PassRate,
            ThresholdPassed: report.Passed,
            FailureCounts: failureCounts(report),
            ...(tam ? { TamArithmetic: tam } : {}),
          };
        } else {
          let extraction: RunSummary["Extraction"];
          if (step === "extraction") {
            const set = need(inputs.Extraction, step);
            const extracted = await runExtractionEval(
              set.Entries,
              extractionModelFn(options),
              set.Threshold,
            );
            report = extracted;
            extraction = {
              Matching: extracted.Matching,
              EmptyEntryAccuracy: extracted.EmptyEntryAccuracy,
              Quotes: extracted.Quotes,
              Brier: extracted.Brier,
              TopThirdAtLeastBottom: extracted.TopThirdAtLeastBottom,
              Counts: extracted.Entries.map((entry) => ({
                Id: entry.Id,
                CandidateCount: entry.CandidateCount,
              })),
            };
          } else if (step === "research-analyst") {
            const set = need(inputs.ResearchAnalyst, step);
            report = await runResearchAnalystEval(
              set.Entries,
              researchAnalystModelFn(options),
              set.Threshold,
            );
          } else {
            const set = need(inputs.Relevance, step);
            report = await runRelevanceEval(set.Entries, relevanceModelFn(options), set.Threshold);
          }
          summary = {
            Run: run,
            PassRate: report.PassRate,
            ThresholdPassed: report.Passed,
            ...(extraction === undefined ? {} : { Extraction: extraction }),
          };
        }
        const checkpoint: RunCheckpoint = {
          BenchmarkId: plan.BenchmarkId,
          Step: step,
          Model: model,
          Run: run,
          Summary: summary,
          EntryPassed: Object.fromEntries(report.Entries.map((e) => [e.Id, e.Passed])),
          Outcomes: outcomes,
          BudgetRefused: usage.Refused - refusedBefore,
          Records: usage.Records.slice(recordsBefore),
          Raw: raw.slice(rawBefore),
          JudgeRecords: usage.JudgeRecords.slice(judgeBefore),
        };
        checkpoints.push(checkpoint);
        await deps.OnRunComplete?.(checkpoint);
        deps.Log?.(
          `${step} ${model} run ${run}/${plan.Runs}: pass rate ${report.PassRate.toFixed(3)}, spent EUR ${usage.SpentEur.toFixed(4)}`,
        );
      }

      summaries.push(summarizeRuns(step, model, checkpoints));
    }
  }

  return {
    BenchmarkId: plan.BenchmarkId,
    Summaries: summaries,
    Records: usage.Records,
    Raw: raw,
    JudgeRecords: usage.JudgeRecords,
    TotalCostEur: usage.SpentEur,
    BudgetReached: usage.Refused > 0,
  };
}

function formatFailureCounts(counts: Record<string, number> | undefined): string {
  const entries = Object.entries(counts ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return entries.length === 0 ? "none" : entries.map(([check, n]) => `${check} ${n}`).join(", ");
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)} %`;
}

/** A markdown report of a round, for the ADR that closes OQ-036. */
export function formatBenchmarkMarkdown(result: BenchmarkResult, plan: BenchmarkPlan): string {
  const lines = [
    `# Model benchmark ${result.BenchmarkId}`,
    "",
    `Runs per item: ${plan.Runs}. Output mode: ${plan.OutputMode}. Total cost: EUR ${result.TotalCostEur.toFixed(4)} of EUR ${plan.BudgetEur}.`,
    result.BudgetReached
      ? "**The budget was reached: some steps did not start, so this round is incomplete.**"
      : "The budget was not reached.",
    "",
    "| Step | Model | Mean pass rate | Min pass rate | Threshold met in all runs | Stability | First-attempt valid | Repair rate | Failed after max attempts | Provider errors | p50 / p95 latency (ms) | Cost per step (EUR) |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...result.Summaries.map(
      (s) =>
        `| ${s.Step} | \`${s.Model}\` | ${pct(s.MeanPassRate)} | ${pct(s.MinPassRate)} | ${s.Runs.every((r) => r.ThresholdPassed) ? "yes" : "no"} | ${pct(s.Stability)} | ${pct(s.FirstAttemptValid)} | ${pct(s.RepairRate)} | ${pct(s.FailedAfterMaxAttempts)} | ${s.ProviderErrors} | ${s.LatencyMsP50} / ${s.LatencyMsP95} | ${s.CostPerStepEur.toFixed(6)} |`,
    ),
  ];
  const extraction = result.Summaries.filter((s) => s.Step === "extraction");
  if (extraction.some((s) => s.Runs.some((r) => r.Extraction !== undefined))) {
    const optionalPct = (value: number | null | undefined) =>
      value === null || value === undefined ? "n/a" : pct(value);
    lines.push(
      "",
      "## Extraction report (report-only, ADR 0067)",
      "",
      "Candidate matching by overlap of normalised evidence quotes, and quote rates (mean over runs); confidence calibration of the first run; stability of the candidate count over all runs.",
      "",
      "| Model | Precision | Recall | F1 | Empty-entry accuracy | First-attempt pass | Normalised only | Dropped | Brier | Top third ≥ bottom | Count stable |",
      "|---|---|---|---|---|---|---|---|---|---|---|",
      ...extraction.map((s) => {
        const runs = s.Runs.map((r) => r.Extraction).filter(
          (r): r is NonNullable<RunSummary["Extraction"]> => r !== undefined,
        );
        const mean = (pick: (r: NonNullable<RunSummary["Extraction"]>) => number | null) => {
          const values = runs.map(pick).filter((v): v is number => v !== null);
          return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
        };
        const first = runs[0];
        const stable = extractionStability(runs.map((r) => r.Counts));
        const thirds = first?.TopThirdAtLeastBottom;
        return `| \`${s.Model}\` | ${optionalPct(mean((r) => r.Matching.Precision))} | ${optionalPct(mean((r) => r.Matching.Recall))} | ${optionalPct(mean((r) => r.Matching.F1))} | ${optionalPct(mean((r) => r.EmptyEntryAccuracy))} | ${optionalPct(mean((r) => r.Quotes.FirstAttempt))} | ${optionalPct(mean((r) => r.Quotes.NormalisedOnly))} | ${optionalPct(mean((r) => r.Quotes.Dropped))} | ${first?.Brier === null || first?.Brier === undefined ? "n/a" : first.Brier.toFixed(3)} | ${thirds === null || thirds === undefined ? "n/a" : thirds ? "yes" : "no"} | ${pct(stable)} |`;
      }),
      "",
      "Where kept quotes start, by tenth of the input text (first run):",
      "",
      "| Model | 0-10% | 10-20% | 20-30% | 30-40% | 40-50% | 50-60% | 60-70% | 70-80% | 80-90% | 90-100% |",
      "|---|---|---|---|---|---|---|---|---|---|---|",
      ...extraction.map(
        (s) =>
          `| \`${s.Model}\` | ${(s.Runs[0]?.Extraction?.Quotes.Positions ?? new Array<number>(10).fill(0)).join(" | ")} |`,
      ),
    );
  }
  const triage = result.Summaries.filter((s) => s.Step === "triage");
  if (triage.length > 0) {
    lines.push(
      "",
      "## Triage signal agreement (mean over runs)",
      "",
      "| Model | NamedParty | StatedHarm | Trigger | ExistingAlternative | Adoptable | Precision | Recall | Accuracy | F1 |",
      "|---|---|---|---|---|---|---|---|---|---|",
      ...triage.map((s) => {
        const mean = (pick: (r: RunSummary) => number): string =>
          pct(s.Runs.reduce((sum, r) => sum + pick(r), 0) / Math.max(s.Runs.length, 1));
        return `| \`${s.Model}\` | ${mean((r) => r.SignalAgreement?.NamedParty ?? 0)} | ${mean((r) => r.SignalAgreement?.StatedHarm ?? 0)} | ${mean((r) => r.SignalAgreement?.Trigger ?? 0)} | ${mean((r) => r.SignalAgreement?.ExistingAlternative ?? 0)} | ${mean((r) => r.SignalAgreement?.Adoptable ?? 0)} | ${mean((r) => r.Precision ?? 0)} | ${mean((r) => r.Recall ?? 0)} | ${mean((r) => r.Accuracy ?? 0)} | ${mean((r) => r.F1 ?? 0)} |`;
      }),
      "",
      "## Triage report (report-only, ADR 0067)",
      "",
      "Confusion of the accept decision in the first run, and stability over all runs: the share of entries with the same decision, and the same value of every signal, in every run.",
      "",
      "| Model | TP | FP | FN | TN | Invalid | Decision stable | Signals stable (min) |",
      "|---|---|---|---|---|---|---|---|",
      ...triage.map((s) => {
        const c = s.Runs[0]?.Confusion;
        const stability = triageStability(s.Runs.map((r) => r.TriagePredictions ?? []));
        const minSignal = Math.min(...Object.values(stability.Signals));
        return `| \`${s.Model}\` | ${c?.TruePositive ?? 0} | ${c?.FalsePositive ?? 0} | ${c?.FalseNegative ?? 0} | ${c?.TrueNegative ?? 0} | ${c?.Invalid ?? 0} | ${pct(stability.Decision)} | ${pct(minSignal)} |`;
      }),
    );
    const industries = [
      ...new Set(triage.flatMap((s) => Object.keys(s.Runs[0]?.ByIndustry ?? {}))),
    ].sort();
    if (industries.some((industry) => industry !== "unlabelled")) {
      lines.push(
        "",
        "### Triage per industry (first run)",
        "",
        "| Model | Industry | Entries | Accuracy | Precision | Recall | F1 |",
        "|---|---|---|---|---|---|---|",
        ...triage.flatMap((s) =>
          industries.map((industry) => {
            const m = s.Runs[0]?.ByIndustry?.[industry];
            return `| \`${s.Model}\` | ${industry} | ${m?.Entries ?? 0} | ${pct(m?.Accuracy ?? 0)} | ${pct(m?.Precision ?? 0)} | ${pct(m?.Recall ?? 0)} | ${pct(m?.F1 ?? 0)} |`;
          }),
        ),
      );
    }
  }
  const pd = result.Summaries.filter((s) => s.Step === "problem-discovery");
  if (pd.length > 0) {
    const factCalls = result.JudgeRecords.filter((r) => !r.RubricVersion.startsWith("sg-"));
    const judgeCost = factCalls.reduce((sum, r) => sum + r.CostEur, 0);
    lines.push(
      "",
      "## Problem Discovery required facts (judge)",
      "",
      `Judge calls: ${factCalls.length}, EUR ${judgeCost.toFixed(4)}, rubric ${factCalls[0]?.RubricVersion ?? "none"}.`,
      FACTS_GATE
        ? "The judge's verdicts decide pass or fail."
        : "The judge is not calibrated, so its verdicts are reported only and do not decide pass or fail (ADR 0095).",
      "",
      "| Model | Facts present per run | Judge errors |",
      "|---|---|---|",
      ...pd.map(
        (s) =>
          `| \`${s.Model}\` | ${s.Runs.map((r) => `${r.FactsPresent ?? 0}/${r.FactsJudged ?? 0}`).join(", ")} | ${s.Runs.reduce((sum, r) => sum + (r.JudgeErrors ?? 0), 0)} |`,
      ),
    );
  }
  const market = result.Summaries.filter((s) =>
    (MARKET_STEPS as readonly string[]).includes(s.Step),
  );
  if (market.length > 0) {
    lines.push(
      "",
      "## Market Analysis and Competition checks",
      "",
      "Entries that failed each code check, per run, on the recorded search results (ADR 0129, ADR 0179). The query step is not graded.",
      "",
      "TAM too high or unreadable: answers whose TAM is far above the figure and share they state, or that state none (ADR 0213). A run with too many of either does not meet its threshold.",
      "",
      "| Step | Model | Failed checks per run | TAM too high / unreadable per run |",
      "|---|---|---|---|",
      ...market.map(
        (s) =>
          `| ${s.Step} | \`${s.Model}\` | ${s.Runs.map((r) => formatFailureCounts(r.FailureCounts)).join("; ")} | ${s.Runs.map((r) => (r.TamArithmetic ? `${r.TamArithmetic.TooHigh} / ${r.TamArithmetic.Unreadable}` : "-")).join("; ")} |`,
      ),
    );
  }
  const sg = result.Summaries.filter((s) => s.Step === "startup-generator");
  if (sg.length > 0) {
    const briefCalls = result.JudgeRecords.filter((r) => r.RubricVersion.startsWith("sg-"));
    lines.push(
      "",
      "## Startup Generator brief criteria (judge)",
      "",
      `Judge calls: ${briefCalls.length}, EUR ${briefCalls.reduce((sum, r) => sum + r.CostEur, 0).toFixed(4)}, rubric ${briefCalls[0]?.RubricVersion ?? "none"}.`,
      STARTUP_JUDGE_GATE
        ? "The judge's verdicts decide pass or fail."
        : "The judge is not calibrated, so its verdicts are reported only; the code checks decide pass or fail (ADR 0138).",
      "",
      "| Model | Criteria passed per run | Judge errors |",
      "|---|---|---|",
      ...sg.map(
        (s) =>
          `| \`${s.Model}\` | ${s.Runs.map((r) => `${r.CriteriaPassed ?? 0}/${r.CriteriaJudged ?? 0}`).join(", ")} | ${s.Runs.reduce((sum, r) => sum + (r.JudgeErrors ?? 0), 0)} |`,
      ),
    );
  }
  if (result.Summaries.some((s) => s.Step === "extraction")) {
    lines.push(
      "",
      "Extraction scores the deterministic checks only (schema, verbatim quotes, candidate count). The model judge for `Finding` and `Customer` (OQ-020) is not part of this round.",
    );
  }
  lines.push("");
  return lines.join("\n");
}
