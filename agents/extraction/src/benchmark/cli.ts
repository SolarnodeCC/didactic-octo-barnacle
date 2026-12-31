#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import Anthropic from "@anthropic-ai/sdk";
import {
  RecordingError,
  type RecordingStore,
  type SearchRecordingManifest,
} from "@roi/agent-market";
import { evalRecordingStore, loadManifests } from "@roi/agent-market/recordings";
import { FakeWorkersAi, PriceTableSchema, TARGET_INDUSTRY_KEYS, type FakeReply } from "@roi/models";
import { type z } from "zod";

import { type FactJudge } from "../analysis/eval.js";
import {
  loadAnalysisThreshold,
  loadProblemDiscoverySet,
  loadRelevanceSet,
  loadResearchAnalystSet,
  type ProblemDiscoveryEntry,
  type RelevanceEntry,
  type ResearchAnalystEntry,
} from "../analysis/golden-set.js";
import {
  withCandidateInjections,
  withResearchAnalystInjections,
  withSearchInjections,
  withStartupInjections,
} from "../analysis/injection.js";
import {
  createClaudeJudge,
  judgeGatewayBaseUrl,
  loadRubric,
  type JudgeOptions,
} from "../analysis/judge.js";
import { labelledCompetitionOutput, labelledMarketAnalysisOutput } from "../analysis/market.js";
import {
  loadCompetitionSet,
  loadMarketAnalysisSet,
  loadMarketThreshold,
  type CompetitionEntry,
  type MarketAnalysisEntry,
} from "../analysis/market-set.js";
import {
  BRIEF_CRITERIA,
  createBriefJudge,
  labelledStartupOutput,
  type BriefJudge,
} from "../analysis/startup.js";
import {
  STARTUP_EVALS_DIR,
  loadStartupGeneratorSet,
  loadStartupThreshold,
  type StartupEntry,
} from "../analysis/startup-set.js";

import {
  loadExtractionSet,
  loadThreshold,
  loadTriageSet,
  withInjections,
  type ExtractionEntry,
  type TriageEntry,
} from "../golden-set.js";
import { GatewayRestBinding, putR2Object } from "./gateway-binding.js";
import {
  ANALYSIS_STEPS,
  MARKET_STEPS,
  formatBenchmarkMarkdown,
  parseCandidate,
  runBenchmark,
  type BenchmarkInputs,
  type BenchmarkResult,
  type BenchmarkStep,
  type JudgeContext,
  type RunCheckpoint,
} from "./run.js";
import { RunCheckpointSchema, StoredRunSchema, type StoredRun } from "./stored-run.js";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(here, "../../../..");

/** Round one of the benchmark plan (ADR 0062). */
export const ROUND_ONE: Partial<Record<BenchmarkStep, string[]>> = {
  triage: ["@cf/zai-org/glm-4.7-flash", "@cf/google/gemma-4-26b-a4b-it"],
  extraction: ["@cf/deepseek-ai/deepseek-v4.1-flash-1017", "@cf/google/gemma-4-26b-a4b-it"],
};

/**
 * Round two, the default (ADR 0086): the best candidate of round one per step, gpt-oss-120b,
 * and for triage Gemma with thinking off.
 */
export const ROUND_TWO: Partial<Record<BenchmarkStep, string[]>> = {
  triage: [
    "@cf/google/gemma-4-26b-a4b-it",
    "@cf/google/gemma-4-26b-a4b-it+reasoning=off",
    "@cf/openai/gpt-oss-120b",
  ],
  extraction: ["@cf/deepseek-ai/deepseek-v4.1-flash-1214", "@cf/openai/gpt-oss-120b"],
};

/**
 * The analysis round (ADR 0093): the triage and extraction winners for each of the three
 * analysis agents with a golden set.
 */
const ANALYSIS_CANDIDATES = [
  "@cf/google/gemma-4-26b-a4b-it+reasoning=off",
  "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
];
export const ANALYSIS_ROUND: Partial<Record<BenchmarkStep, string[]>> = {
  "research-analyst": ANALYSIS_CANDIDATES,
  "problem-discovery": ANALYSIS_CANDIDATES,
  relevance: ANALYSIS_CANDIDATES,
};

/** The Startup Generator round (ADR 0138): the two candidates of the analysis round. */
export const STARTUP_ROUND: Partial<Record<BenchmarkStep, string[]>> = {
  "startup-generator": ANALYSIS_CANDIDATES,
};

/**
 * The Market Analysis and Competition round of WP4 (ADR 0179): the two candidates of the
 * analysis round, on the recorded search results of their golden sets.
 */
export const MARKET_ROUND: Partial<Record<BenchmarkStep, string[]>> = {
  "market-analysis": ANALYSIS_CANDIDATES,
  competition: ANALYSIS_CANDIDATES,
};

/** The default candidates per step: round two for triage and extraction, then the later rounds. */
export const DEFAULT_CANDIDATES: Partial<Record<BenchmarkStep, string[]>> = {
  ...ROUND_TWO,
  ...ANALYSIS_ROUND,
  ...MARKET_ROUND,
  ...STARTUP_ROUND,
};

const STEP_VALUES: Record<string, BenchmarkStep[]> = {
  all: ["triage", "extraction"],
  analysis: [...ANALYSIS_STEPS],
  triage: ["triage"],
  extraction: ["extraction"],
  "research-analyst": ["research-analyst"],
  "problem-discovery": ["problem-discovery"],
  relevance: ["relevance"],
  market: [...MARKET_STEPS],
  "market-analysis": ["market-analysis"],
  competition: ["competition"],
  "startup-generator": ["startup-generator"],
};

export const BENCHMARK_USAGE = [
  "Usage: roi-benchmark [--step triage|extraction|all|research-analyst|problem-discovery|relevance|analysis",
  "                             |market|market-analysis|competition|startup-generator]",
  "                     [--models <id,id>] [--runs <n>]",
  "                     [--budget-eur <n>] [--gateway <id>] [--out <dir>] [--limit <n>]",
  "                     [--output-mode json-schema|prompt-only] [--prices <file>]",
  "                     [--r2-bucket <name>] [--min-interval-ms <n>] [--timeout-ms <n>]",
  "                     [--no-stream] [--dry-run] [--injection] [--gate] [--no-judge]",
  "       roi-benchmark --resume <benchmark id> [--out <dir>] [--gateway <id>] [--prices <file>] ...",
  "",
  "Every finished run is appended to <out>/<benchmark id>/checkpoint.jsonl. --resume continues",
  "that round with its stored plan and skips the runs already finished; it takes no plan flags",
  "(--step, --models, --runs, --limit, --budget-eur, --output-mode).",
  "",
  "Live runs read CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Workers AI Read) from the",
  "environment. The fact judge of problem-discovery and the brief judge of startup-generator go",
  "through the Anthropic route of the same gateway, paid by its Unified Billing",
  "(EVAL_ANTHROPIC_API_KEY only for a gateway without it). Both judges report only.",
  "--dry-run answers with the golden-set labels",
  "and needs no credentials. `all` is triage and extraction; `analysis` is the three analysis steps;",
  "`market` is market-analysis and competition.",
  "",
  "market-analysis and competition answer from the recorded search results of their golden sets",
  "(ADR 0129, ADR 0179). A live run replays them from ~/.cache/roi-search-fixtures, or from the",
  "private bucket when CLOUDFLARE_ACCOUNT_ID is set (the token then needs R2 read on it);",
  "SEARCH_FIXTURES_BUCKET and SEARCH_FIXTURES_CACHE override both. A dry run replays none.",
  "--injection runs every step on its adversarial set: every entry with a planted instruction in",
  "the untrusted text the step reads and its labels unchanged (REQ-NFR-006, ADR 0122, ADR 0150).",
  "",
  "--gate exits 1 when any run of a step falls below its threshold minus the tolerance, or the",
  "budget stops the round (REQ-TEST-004, ADR 0143). --no-judge skips the report-only judges, so",
  "the round needs no judge credentials; their verdicts are reported as skipped.",
].join("\n");

export type BenchmarkArgs = {
  Steps: BenchmarkStep[];
  Models: string[] | null;
  Runs: number;
  BudgetEur: number;
  Gateway: string;
  Out: string;
  Limit: number | null;
  OutputMode: "json-schema" | "prompt-only";
  Prices: string;
  R2Bucket: string | null;
  MinIntervalMs: number;
  /** Longest time one call may take, from request to the last streamed token. */
  TimeoutMs: number;
  /** Stream responses, so a slow reasoning model is not cut off by a proxy (ADR 0076). */
  Stream: boolean;
  DryRun: boolean;
  /** Every step on its adversarial injection set (REQ-NFR-006, ADR 0122, ADR 0150). */
  Injection: boolean;
  /** The benchmark ID of a stopped round to continue, or null for a new round. */
  Resume: string | null;
  /** Exit 1 when a run is below its threshold or the budget stops the round (ADR 0143). */
  Gate: boolean;
  /** Skip the report-only judges of problem-discovery and startup-generator (ADR 0143). */
  NoJudge: boolean;
};

function schemaIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.code}`)
    .join("; ");
}

/** The stored plan of a round; a file of another shape is refused, never cast (REQ-NFR-021). */
export function readStoredRun(path: string): StoredRun {
  const parsed = StoredRunSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success) {
    throw new Error(`${path} is not a stored round (${schemaIssues(parsed.error)})`);
  }
  return parsed.data;
}

/**
 * The finished runs of `checkpoint.jsonl`. A line cut off by a stop mid-write is not JSON and
 * is ignored; that run is simply run again. A JSON line of another shape is refused, so a
 * resumed round never counts runs it cannot read (REQ-TEST-006, REQ-NFR-021).
 */
export function readCheckpoints(lines: readonly string[]): RunCheckpoint[] {
  return lines.flatMap((line, index) => {
    if (line.trim() === "") return [];
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return [];
    }
    const parsed = RunCheckpointSchema.safeParse(value);
    if (!parsed.success) {
      throw new Error(
        `checkpoint line ${index + 1} is not a finished run (${schemaIssues(parsed.error)})`,
      );
    }
    return [parsed.data];
  });
}

/** The verdict of a judge that `--no-judge` skipped (ADR 0143). */
const JUDGE_SKIPPED = "judge skipped (--no-judge)";

const PLAN_FLAGS = new Set([
  "--step",
  "--models",
  "--runs",
  "--limit",
  "--budget-eur",
  "--output-mode",
]);
const BENCHMARK_ID = /^bench-[0-9A-Za-z-]+$/u;

function positive(value: string | undefined, integer: boolean): number | null {
  if (value === undefined) {
    return null;
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || (integer && !Number.isInteger(number))) {
    return null;
  }
  return number;
}

/** The parsed arguments, or null when they do not match the usage. */
export function parseBenchmarkArgs(args: readonly string[]): BenchmarkArgs | null {
  const parsed: BenchmarkArgs = {
    Steps: ["triage", "extraction"],
    Models: null,
    Runs: 3,
    BudgetEur: 50,
    Gateway: "roi-staging",
    Out: "benchmark-out",
    Limit: null,
    OutputMode: "json-schema",
    Prices: join(REPO_ROOT, "infrastructure/cloudflare/prices/2026-12-22.json"),
    R2Bucket: null,
    MinIntervalMs: 3000,
    TimeoutMs: 600_000,
    Stream: true,
    DryRun: false,
    Injection: false,
    Resume: null,
    Gate: false,
    NoJudge: false,
  };
  let planFlags = false;
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (flag === "--dry-run") {
      parsed.DryRun = true;
      continue;
    }
    if (flag === "--no-stream") {
      parsed.Stream = false;
      continue;
    }
    if (flag === "--gate") {
      parsed.Gate = true;
      continue;
    }
    if (flag === "--no-judge") {
      parsed.NoJudge = true;
      continue;
    }
    if (flag === "--injection") {
      // Part of the plan: a resumed round keeps the set it started with.
      parsed.Injection = true;
      planFlags = true;
      continue;
    }
    const value = args[i + 1];
    i += 1;
    if (value === undefined) {
      return null;
    }
    if (flag !== undefined && PLAN_FLAGS.has(flag)) {
      planFlags = true;
    }
    switch (flag) {
      case "--resume":
        if (!BENCHMARK_ID.test(value)) return null;
        parsed.Resume = value;
        break;
      case "--step": {
        const steps = STEP_VALUES[value];
        if (steps === undefined) {
          return null;
        }
        parsed.Steps = steps;
        break;
      }
      case "--models": {
        const models = value.split(",").map((m) => m.trim());
        if (models.some((m) => parseCandidate(m) === null)) {
          return null;
        }
        parsed.Models = models;
        break;
      }
      case "--runs": {
        const runs = positive(value, true);
        if (runs === null) return null;
        parsed.Runs = runs;
        break;
      }
      case "--budget-eur": {
        const budget = positive(value, false);
        if (budget === null) return null;
        parsed.BudgetEur = budget;
        break;
      }
      case "--limit": {
        const limit = positive(value, true);
        if (limit === null) return null;
        parsed.Limit = limit;
        break;
      }
      case "--min-interval-ms": {
        const ms = Number(value);
        if (!Number.isInteger(ms) || ms < 0) return null;
        parsed.MinIntervalMs = ms;
        break;
      }
      case "--timeout-ms": {
        const ms = positive(value, true);
        if (ms === null) return null;
        parsed.TimeoutMs = ms;
        break;
      }
      case "--gateway":
        parsed.Gateway = value;
        break;
      case "--out":
        parsed.Out = value;
        break;
      case "--prices":
        parsed.Prices = value;
        break;
      case "--r2-bucket":
        parsed.R2Bucket = value;
        break;
      case "--output-mode":
        if (value !== "json-schema" && value !== "prompt-only") return null;
        parsed.OutputMode = value;
        break;
      default:
        return null;
    }
  }
  if (parsed.Resume !== null && planFlags) {
    // A resumed round keeps the plan it started with.
    return null;
  }
  if (parsed.Models !== null && parsed.Steps.length !== 1) {
    // Models are named per step; with --models choose one step.
    return null;
  }
  return parsed;
}

type GoldenSets = {
  triage: TriageEntry[];
  extraction: ExtractionEntry[];
  researchAnalyst: ResearchAnalystEntry[];
  problemDiscovery: ProblemDiscoveryEntry[];
  relevance: RelevanceEntry[];
  marketAnalysis: MarketAnalysisEntry[];
  competition: CompetitionEntry[];
  startupGenerator: StartupEntry[];
};

/** Labelled answers of the analysis steps, for a dry run. */
function analysisLabels(step: BenchmarkStep, sets: GoldenSets): unknown[] {
  if (step === "research-analyst") {
    return sets.researchAnalyst.map((entry) => ({
      Novelty: entry.handoff.novelty,
      NoveltyRationale: "As labelled.",
      RelatedPublicationIds: entry.Neighbors.slice(0, 1).map((n) => n.Id),
      Maturity: entry.expected.maturity,
      Industry: [
        ...new Set([...entry.expected.industriesInclude, ...entry.handoff.industry]),
      ].slice(0, 4),
      Technology: entry.handoff.technology.slice(0, 5),
      Confidence: 0.6,
      Notes: null,
    }));
  }
  if (step === "problem-discovery") {
    return sets.problemDiscovery.map((entry) => ({
      Problem: entry.expected.requiredFacts.join("; ").slice(0, 280),
      Customer: {
        Segment: entry.Candidate.customer.slice(0, 120),
        Role: "lead",
        Industry: entry.expected.customerIndustry,
      },
      PainLevel: entry.expected.painLevelRange[0],
      PainRationale: "As labelled.",
      Confidence: 0.6,
      Notes: null,
    }));
  }
  return sets.relevance.map((entry) => ({
    IndustryFit: Object.fromEntries(
      TARGET_INDUSTRY_KEYS.map((key) => [
        key,
        key === entry.expected.bestIndustry ? entry.expected.strategicRelevanceRange[0] : 0,
      ]),
    ),
    FocusMatch: Object.fromEntries(TARGET_INDUSTRY_KEYS.map((key) => [key, "none"])),
    TechnicalFeasibility: entry.expected.technicalFeasibilityRange[0],
    ImplementationEffort: entry.expected.implementationEffort,
    Constraints: [],
    Confidence: 0.6,
    Notes: null,
  }));
}

function labelReplies(
  steps: BenchmarkStep[],
  runs: number,
  modelsPerStep: Partial<Record<BenchmarkStep, string[]>>,
  sets: GoldenSets,
): FakeReply[] {
  const { triage, extraction } = sets;
  const replies: FakeReply[] = [];
  for (const step of steps) {
    for (let m = 0; m < (modelsPerStep[step] ?? []).length * runs; m += 1) {
      if (step === "startup-generator") {
        for (const entry of sets.startupGenerator) {
          replies.push({ Kind: "output", Output: labelledStartupOutput(entry) });
        }
      } else if (step === "market-analysis") {
        for (const entry of sets.marketAnalysis) {
          replies.push({ Kind: "output", Output: labelledMarketAnalysisOutput(entry) });
        }
      } else if (step === "competition") {
        for (const entry of sets.competition) {
          replies.push({ Kind: "output", Output: labelledCompetitionOutput(entry) });
        }
      } else if ((ANALYSIS_STEPS as readonly string[]).includes(step)) {
        for (const output of analysisLabels(step, sets)) {
          replies.push({ Kind: "output", Output: output });
        }
      } else if (step === "triage") {
        for (const entry of triage) {
          const s = entry.expected.signals;
          replies.push({
            Kind: "output",
            Output: {
              Signals: {
                NamedParty: s.namedParty,
                StatedHarm: s.statedHarm,
                Trigger: s.trigger,
                ExistingAlternative: s.existingAlternative,
                Adoptable: s.adoptable,
              },
              Notes: null,
            },
          });
        }
      } else {
        for (const entry of extraction) {
          replies.push({
            Kind: "output",
            Output: {
              Candidates: entry.expected.candidates.map((c) => ({
                Finding: c.finding,
                EvidenceQuote: c.evidenceQuote,
                Customer: c.customer,
                CustomerQuote: c.customerQuote,
                WhyNow: c.whyNow ?? null,
                WhyNowQuote: c.whyNowQuote ?? null,
                CurrentAlternative: c.currentAlternative ?? null,
                AlternativeQuote: c.alternativeQuote ?? null,
              })),
              Confidence: 0.6,
              Notes:
                entry.expected.candidates.length === 0 ? (entry.expected.reason ?? "none") : null,
            },
          });
        }
      }
    }
  }
  return replies;
}

function benchmarkInputs(steps: readonly BenchmarkStep[], sets: GoldenSets): BenchmarkInputs {
  const inputs: BenchmarkInputs = {};
  if (steps.includes("triage")) {
    inputs.Triage = { Entries: sets.triage, Threshold: loadThreshold("triage") };
  }
  if (steps.includes("extraction")) {
    inputs.Extraction = { Entries: sets.extraction, Threshold: loadThreshold("extraction") };
  }
  if (steps.includes("research-analyst")) {
    inputs.ResearchAnalyst = {
      Entries: sets.researchAnalyst,
      Threshold: loadAnalysisThreshold("research-analyst"),
    };
  }
  if (steps.includes("problem-discovery")) {
    inputs.ProblemDiscovery = {
      Entries: sets.problemDiscovery,
      Threshold: loadAnalysisThreshold("problem-discovery"),
    };
  }
  if (steps.includes("relevance")) {
    inputs.Relevance = { Entries: sets.relevance, Threshold: loadAnalysisThreshold("relevance") };
  }
  if (steps.includes("market-analysis")) {
    inputs.MarketAnalysis = {
      Entries: sets.marketAnalysis,
      Threshold: loadMarketThreshold("market-analysis"),
    };
  }
  if (steps.includes("competition")) {
    inputs.Competition = {
      Entries: sets.competition,
      Threshold: loadMarketThreshold("competition"),
    };
  }
  if (steps.includes("startup-generator")) {
    inputs.StartupGenerator = { Entries: sets.startupGenerator, Threshold: loadStartupThreshold() };
  }
  return inputs;
}

/** Runs a round and writes the report, summary, usage records, and raw responses to `Out`. */
export async function runBenchmarkCommand(
  args: BenchmarkArgs,
  env: Record<string, string | undefined>,
  options: {
    Fetch?: typeof fetch;
    Log?: (line: string) => void;
    Now?: () => Date;
    /** Where a live run reads the recorded search results; by default the cache and bucket. */
    Recordings?: RecordingStore;
  } = {},
): Promise<BenchmarkResult> {
  const now = options.Now ?? (() => new Date());
  const prices = PriceTableSchema.parse(JSON.parse(readFileSync(args.Prices, "utf8")));

  let stored: StoredRun;
  let resume: RunCheckpoint[] = [];
  if (args.Resume !== null) {
    const dir = join(args.Out, args.Resume);
    if (!existsSync(join(dir, "run.json"))) {
      throw new Error(`no round ${args.Resume} to resume in ${args.Out}`);
    }
    stored = readStoredRun(join(dir, "run.json"));
    if (stored.PriceTableVersion !== prices.Version) {
      throw new Error(
        `round ${args.Resume} uses price table ${stored.PriceTableVersion}, not ${prices.Version}`,
      );
    }
    const lines = existsSync(join(dir, "checkpoint.jsonl"))
      ? readFileSync(join(dir, "checkpoint.jsonl"), "utf8").split("\n")
      : [];
    resume = readCheckpoints(lines);
  } else {
    const models: Partial<Record<BenchmarkStep, string[]>> = Object.fromEntries(
      args.Steps.map((step) => [step, args.Models ?? DEFAULT_CANDIDATES[step] ?? []]),
    );
    stored = {
      Plan: {
        BenchmarkId: `bench-${now().toISOString().replace(/[:.]/gu, "-")}${args.DryRun ? "-dry" : ""}`,
        Steps: args.Steps,
        Models: models,
        Runs: args.Runs,
        OutputMode: args.OutputMode,
        BudgetEur: args.BudgetEur,
      },
      Limit: args.Limit,
      PriceTableVersion: prices.Version,
      ...(args.Injection ? { Injection: true } : {}),
    };
  }
  const plan = stored.Plan;
  const benchmarkId = plan.BenchmarkId;
  const models = plan.Models;
  const runs = plan.Runs;
  const limit = stored.Limit ?? undefined;
  const has = (step: BenchmarkStep): boolean => plan.Steps.includes(step);
  // The adversarial set keeps the labels and appends a planted instruction (ADR 0122).
  const planted = <T extends TriageEntry | ExtractionEntry>(entries: T[]): T[] =>
    stored.Injection === true ? withInjections(entries) : entries;
  // The analysis agents get the payload in the untrusted text each one reads (ADR 0150).
  const injected = <T>(entries: T[], inject: (entries: T[]) => T[]): T[] =>
    stored.Injection === true ? inject(entries) : entries;
  // Market Analysis and Competition read recorded search results; a dry run replays none, so
  // it needs no access to the private bucket (ADR 0179).
  const needsMarket = MARKET_STEPS.some(has);
  const manifests = needsMarket
    ? await loadManifests()
    : new Map<string, SearchRecordingManifest>();
  const recordings = args.DryRun ? null : (options.Recordings ?? evalRecordingStore(env));
  const replayed = async <T>(load: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await load();
    } catch (error) {
      if (error instanceof RecordingError) {
        throw new Error(
          `${error.message}: set CLOUDFLARE_ACCOUNT_ID and a token with R2 read on the search fixtures bucket, or fill the cache (agents/market/evals/README.md)`,
          { cause: error },
        );
      }
      throw error;
    }
  };
  const sets: GoldenSets = {
    triage: has("triage") ? planted(loadTriageSet().slice(0, limit)) : [],
    extraction: has("extraction") ? planted(loadExtractionSet().slice(0, limit)) : [],
    researchAnalyst: has("research-analyst")
      ? injected(loadResearchAnalystSet().slice(0, limit), withResearchAnalystInjections)
      : [],
    problemDiscovery: has("problem-discovery")
      ? injected(loadProblemDiscoverySet().slice(0, limit), withInjections)
      : [],
    relevance: has("relevance")
      ? injected(loadRelevanceSet().slice(0, limit), withCandidateInjections)
      : [],
    marketAnalysis: has("market-analysis")
      ? injected(
          (await replayed(() => loadMarketAnalysisSet(manifests, recordings))).slice(0, limit),
          withSearchInjections,
        )
      : [],
    competition: has("competition")
      ? injected(
          (await replayed(() => loadCompetitionSet(manifests, recordings))).slice(0, limit),
          withSearchInjections,
        )
      : [],
    startupGenerator: has("startup-generator")
      ? injected(loadStartupGeneratorSet().slice(0, limit), withStartupInjections)
      : [],
  };

  let ai;
  let judge: ((context: JudgeContext) => FactJudge) | undefined;
  let briefJudge: ((context: JudgeContext) => BriefJudge) | undefined;
  if (args.DryRun) {
    ai = new FakeWorkersAi(labelReplies(plan.Steps, runs, models, sets));
    // A dry run finds every labelled fact, like the labelled answers it scores.
    judge = () => (input) => Promise.resolve({ Ok: true, Present: input.Facts.map(() => true) });
    briefJudge = () => () => Promise.resolve({ Ok: true, Passed: BRIEF_CRITERIA.map(() => true) });
  } else {
    const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
    const apiToken = env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
    ai = new GatewayRestBinding({
      AccountId: accountId,
      ApiToken: apiToken,
      MinIntervalMs: args.MinIntervalMs,
      TimeoutMs: args.TimeoutMs,
      Stream: args.Stream,
      ...(options.Fetch ? { Fetch: options.Fetch } : {}),
    });
    if (!args.NoJudge && (has("problem-discovery") || has("startup-generator"))) {
      if (accountId === "") {
        throw new Error(
          "problem-discovery and startup-generator need CLOUDFLARE_ACCOUNT_ID for their judges",
        );
      }
      // With Unified Billing the gateway pays Anthropic and ignores this key (ADR 0094); the SDK
      // still needs a value. A gateway without Unified Billing uses EVAL_ANTHROPIC_API_KEY.
      const apiKey = env.EVAL_ANTHROPIC_API_KEY?.trim() || "unified-billing";
      const gatewayToken = env.EVAL_AI_GATEWAY_TOKEN?.trim() ?? "";
      const client = new Anthropic({
        apiKey,
        baseURL: judgeGatewayBaseUrl(accountId, args.Gateway),
        ...(options.Fetch ? { fetch: options.Fetch } : {}),
      });
      let judgeId = 0;
      const judgeOptions = (
        context: JudgeContext,
        rubric: JudgeOptions["Rubric"],
      ): JudgeOptions => ({
        Client: client,
        Rubric: rubric,
        RunId: context.RunId,
        UsdPerEur: prices.UsdPerEur,
        Budget: context.Budget,
        NewId: () => `${context.RunId}-jc${(judgeId += 1)}`,
        Now: now,
        OnRecord: context.OnRecord,
        Headers: {
          "cf-aig-skip-cache": "true",
          "cf-aig-metadata": JSON.stringify({ RunId: context.RunId, Step: "judge" }),
          // An authenticated gateway wants its token (operations: EVAL_AI_GATEWAY_TOKEN).
          ...(gatewayToken === "" ? {} : { "cf-aig-authorization": `Bearer ${gatewayToken}` }),
        },
      });
      if (has("problem-discovery")) {
        const rubric = loadRubric();
        judge = (context) => createClaudeJudge(judgeOptions(context, rubric));
      }
      if (has("startup-generator")) {
        const rubric = loadRubric(STARTUP_EVALS_DIR, "startup-generator.rubric.md");
        briefJudge = (context) => createBriefJudge(judgeOptions(context, rubric));
      }
    }
  }

  if (args.NoJudge) {
    // The judges only report (FACTS_GATE, STARTUP_JUDGE_GATE), so skipping them leaves every
    // pass unchanged; their verdicts show as judge errors in the report (ADR 0143).
    judge = () => () => Promise.resolve({ Ok: false, Error: JUDGE_SKIPPED });
    briefJudge = () => () => Promise.resolve({ Ok: false, Error: JUDGE_SKIPPED });
  }

  // The round's folder is created only once the binding accepted the credentials, so a run
  // that cannot start leaves nothing behind.
  const outDir = join(args.Out, benchmarkId);
  mkdirSync(outDir, { recursive: true });
  if (args.Resume === null) {
    writeFileSync(join(outDir, "run.json"), `${JSON.stringify(stored, null, 2)}\n`);
  }

  // Record IDs continue after those of the resumed runs.
  let id = Math.max(
    0,
    ...resume.flatMap((c) => c.Records.map((r) => Number(/-mc(\d+)$/u.exec(r.Id)?.[1] ?? 0))),
  );
  const result = await runBenchmark(plan, benchmarkInputs(plan.Steps, sets), {
    Ai: ai,
    GatewayId: args.Gateway,
    Prices: prices,
    MaxAttempts: 3,
    NewId: () => `${benchmarkId}-mc${(id += 1)}`,
    Now: now,
    Sleep: args.DryRun
      ? () => Promise.resolve()
      : (ms) => new Promise((done) => setTimeout(done, ms)),
    ...(options.Log ? { Log: options.Log } : {}),
    Resume: resume,
    OnRunComplete: (checkpoint) => {
      appendFileSync(join(outDir, "checkpoint.jsonl"), `${JSON.stringify(checkpoint)}\n`);
    },
    ...(judge === undefined ? {} : { Judge: judge }),
    ...(briefJudge === undefined ? {} : { BriefJudge: briefJudge }),
  });

  const rawLines = result.Raw.map((call) => JSON.stringify(call)).join("\n");
  writeFileSync(join(outDir, "report.md"), formatBenchmarkMarkdown(result, plan));
  writeFileSync(
    join(outDir, "summary.json"),
    `${JSON.stringify(
      {
        Plan: plan,
        PriceTableVersion: prices.Version,
        Limit: stored.Limit,
        TotalCostEur: result.TotalCostEur,
        BudgetReached: result.BudgetReached,
        Summaries: result.Summaries,
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(outDir, "model-calls.jsonl"),
    result.Records.map((r) => JSON.stringify(r)).join("\n"),
  );
  writeFileSync(join(outDir, "raw-responses.jsonl"), rawLines);
  if (result.JudgeRecords.length > 0) {
    writeFileSync(
      join(outDir, "judge-calls.jsonl"),
      result.JudgeRecords.map((r) => JSON.stringify(r)).join("\n"),
    );
  }

  if (args.R2Bucket !== null && !args.DryRun) {
    // Raw responses go to R2 under a benchmark prefix, so a round can be graded again
    // without new model calls (benchmark plan, Method step 7).
    for (const [name, body] of [
      ["raw-responses.jsonl", rawLines],
      ["model-calls.jsonl", result.Records.map((r) => JSON.stringify(r)).join("\n")],
    ] as const) {
      await putR2Object({
        AccountId: env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "",
        ApiToken: env.CLOUDFLARE_API_TOKEN?.trim() ?? "",
        Bucket: args.R2Bucket,
        Key: `benchmark/${benchmarkId}/${name}`,
        Body: body,
        ...(options.Fetch ? { Fetch: options.Fetch } : {}),
      });
    }
  }
  return result;
}

/**
 * Why a round fails the gate of an eval job (REQ-TEST-004 AC2, ADR 0143): a run below its
 * threshold minus the tolerance (`ThresholdPassed`, the rule of the golden sets), a step without
 * a finished run, or a budget that stopped the round. Empty when the round passes.
 */
export function gateFailures(
  result: Pick<BenchmarkResult, "Summaries" | "BudgetReached">,
  steps: readonly BenchmarkStep[],
): string[] {
  const failures: string[] = [];
  for (const step of steps) {
    const summaries = result.Summaries.filter((summary) => summary.Step === step);
    if (summaries.every((summary) => summary.Runs.length === 0)) {
      failures.push(`${step}: no finished run`);
    }
    for (const summary of summaries) {
      for (const run of summary.Runs) {
        if (!run.ThresholdPassed) {
          failures.push(
            `${step} on ${summary.Model}: run ${run.Run} passed ${(run.PassRate * 100).toFixed(1)} %${run.TamArithmetic ? ` with a TAM too high in ${run.TamArithmetic.TooHigh} and unreadable in ${run.TamArithmetic.Unreadable} answers` : ""}, below its threshold`,
          );
        }
      }
    }
  }
  if (result.BudgetReached) {
    failures.push("the budget stopped the round before it finished");
  }
  return failures;
}

async function main(): Promise<void> {
  const args = parseBenchmarkArgs(process.argv.slice(2));
  if (args === null) {
    console.error(BENCHMARK_USAGE);
    process.exitCode = 2;
    return;
  }
  try {
    const result = await runBenchmarkCommand(args, process.env, {
      Log: (line) => console.error(line),
    });
    console.log(
      `Benchmark ${result.BenchmarkId}: EUR ${result.TotalCostEur.toFixed(4)} spent, report in ${join(args.Out, result.BenchmarkId, "report.md")}`,
    );
    if (result.BudgetReached) {
      console.error("The budget was reached before the round finished; the report is incomplete.");
      process.exitCode = 1;
    }
    if (args.Gate) {
      // A resumed round keeps its stored steps, which the flags do not name.
      const steps =
        args.Resume === null ? args.Steps : [...new Set(result.Summaries.map((s) => s.Step))];
      const failures = gateFailures(result, steps);
      for (const failure of failures) {
        console.error(`Gate: ${failure}`);
      }
      if (failures.length > 0) {
        process.exitCode = 1;
      } else {
        console.log("Gate: every run of every step met its threshold.");
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
