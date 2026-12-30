import { describe, expect, it } from "vitest";

import { PRICE_TABLE } from "@roi/models";
import {
  DEFAULT_PROCESSING_CONFIG,
  checkPinnedModels,
  loadProcessingConfig,
} from "./processing-config.js";

describe("REQ-NFR-005: processing configuration", () => {
  it("REQ-NFR-005: processing is off unless an environment turns it on", () => {
    expect(loadProcessingConfig({}).Enabled).toBe(false);
    expect(loadProcessingConfig({ PROCESSING_ENABLED: "" }).Enabled).toBe(false);
    expect(loadProcessingConfig({ PROCESSING_ENABLED: "false" }).Enabled).toBe(false);
    expect(loadProcessingConfig({ PROCESSING_ENABLED: "true" }).Enabled).toBe(true);
  });

  it("REQ-NFR-005: an unrecognized flag value throws instead of turning processing on", () => {
    expect(() => loadProcessingConfig({ PROCESSING_ENABLED: "yes" })).toThrow(/PROCESSING_ENABLED/);
    expect(() => loadProcessingConfig({ PROCESSING_ENABLED: "1" })).toThrow(/PROCESSING_ENABLED/);
  });

  it("REQ-NFR-005: the expected daily volumes of the budget are set per environment", () => {
    const config = loadProcessingConfig({
      BUDGET_EXPECTED_DAILY_TRIAGED: "4634",
      BUDGET_EXPECTED_DAILY_EMBEDDINGS: " 4634 ",
    });
    expect(config.ExpectedDailyTriaged).toBe(4634);
    expect(config.ExpectedDailyEmbeddings).toBe(4634);
    expect(loadProcessingConfig({}).ExpectedDailyTriaged).toBe(100);
    expect(loadProcessingConfig({ CANDIDATE_DAILY_RUNS: "20" }).DailyCandidateRuns).toBe(20);
    expect(loadProcessingConfig({}).DailyCandidateRuns).toBe(0);
    expect(() => loadProcessingConfig({ CANDIDATE_DAILY_RUNS: "all" })).toThrow(
      /CANDIDATE_DAILY_RUNS/,
    );
    expect(() => loadProcessingConfig({ BUDGET_EXPECTED_DAILY_TRIAGED: "4,634" })).toThrow(
      /BUDGET_EXPECTED_DAILY_TRIAGED/,
    );
    expect(() => loadProcessingConfig({ BUDGET_EXPECTED_DAILY_EMBEDDINGS: "-1" })).toThrow(
      /BUDGET_EXPECTED_DAILY_EMBEDDINGS/,
    );
  });

  it("REQ-PROC-005: the daily extraction limit is set per environment", () => {
    expect(loadProcessingConfig({ EXTRACTION_DAILY_LIMIT: "50" }).DailyExtractionLimit).toBe(50);
    expect(loadProcessingConfig({}).DailyExtractionLimit).toBe(400);
    expect(() => loadProcessingConfig({ EXTRACTION_DAILY_LIMIT: "-1" })).toThrow(
      /EXTRACTION_DAILY_LIMIT/,
    );
  });

  it("REQ-NFR-005: the other keys hold the values of docs/kt/architecture/defaults.md", () => {
    expect(loadProcessingConfig({ PROCESSING_ENABLED: "true" })).toEqual({
      ...DEFAULT_PROCESSING_CONFIG,
      Enabled: true,
    });
    expect(DEFAULT_PROCESSING_CONFIG).toEqual({
      Enabled: false,
      AdmissionPoolDays: 7,
      FullTextMaxChars: 24_000,
      MaxCandidates: 3,
      GenericCustomerTerms: [
        "users",
        "end users",
        "people",
        "persons",
        "individuals",
        "humans",
        "everyone",
        "society",
        "the public",
      ],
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
      TriageModel: {
        Model: "@cf/google/gemma-4-26b-a4b-it",
        PromptVersion: "triage@3",
        OutputMode: "json-schema",
        Reasoning: { Thinking: false },
      },
      ExtractionModel: {
        Model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
        PromptVersion: "extraction@4",
        OutputMode: "json-schema",
      },
      AgentModels: {
        research_analyst: {
          Model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
          PromptVersion: "research-analyst@3",
          OutputMode: "json-schema",
        },
        problem_discovery: {
          Model: "@cf/google/gemma-4-26b-a4b-it",
          PromptVersion: "problem-discovery@1",
          OutputMode: "json-schema",
          Reasoning: { Thinking: false },
        },
        market_analysis: {
          Model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
          PromptVersion: "market-analysis@2",
          OutputMode: "json-schema",
          Reasoning: { Thinking: false },
        },
        competition: {
          Model: "@cf/google/gemma-4-26b-a4b-it",
          PromptVersion: "competition@4",
          OutputMode: "json-schema",
          Reasoning: { Thinking: false },
        },
        relevance: {
          Model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
          PromptVersion: "relevance@5",
          OutputMode: "json-schema",
          Reasoning: { Thinking: false },
        },
        startup_generator: {
          Model: "@cf/google/gemma-4-26b-a4b-it",
          PromptVersion: "startup-generator@1",
          OutputMode: "json-schema",
          Reasoning: { Thinking: false },
        },
      },
      JudgeModel: {
        Model: "@cf/openai/gpt-oss-120b",
        PromptVersion: "judge@1",
        OutputMode: "json-schema",
        Temperature: 0,
        MaxTokens: 4096,
      },
      JudgeDailyBudgetEur: 0.15,
      JudgeSampleTriage: 10,
      JudgeSampleCandidates: 10,
      JudgeSampleRuns: 5,
      JudgeCallsPerTrigger: 5,
      ReviewDailyCases: 5,
      PatternMinVerdicts: 3,
      PatternWindowDays: 14,
    });
  });

  it("REQ-AGENT-014: model.triage pins the model of benchmark round two with thinking off", () => {
    const { TriageModel } = DEFAULT_PROCESSING_CONFIG;
    expect(TriageModel.Model).toMatch(/^@cf\/[a-z0-9-]+\/[a-z0-9.-]+$/);
    expect(TriageModel.Reasoning).toEqual({ Thinking: false });
  });

  it("REQ-AGENT-014: model.extraction pins the model of benchmark round three at its default reasoning", () => {
    const { ExtractionModel } = DEFAULT_PROCESSING_CONFIG;
    expect(ExtractionModel.Model).toMatch(/^@cf\/[a-z0-9-]+\/[a-z0-9.-]+$/);
    expect(ExtractionModel.PromptVersion).toBe("extraction@4");
    expect(ExtractionModel.Reasoning).toBeUndefined();
  });

  it("REQ-AGENT-014: AC1 every configured model is an exact, priced model ID", () => {
    expect(
      checkPinnedModels(DEFAULT_PROCESSING_CONFIG, new Set(Object.keys(PRICE_TABLE.Models))),
    ).toEqual([]);
  });

  it("REQ-AGENT-014: AC1 the configuration check rejects floating aliases and unpriced models", () => {
    const priced = new Set(Object.keys(PRICE_TABLE.Models));
    const withModel = (model: string) => ({
      ...DEFAULT_PROCESSING_CONFIG,
      AgentModels: {
        ...DEFAULT_PROCESSING_CONFIG.AgentModels,
        competition: { ...DEFAULT_PROCESSING_CONFIG.AgentModels.competition, Model: model },
      },
    });
    expect(checkPinnedModels(withModel("@cf/deepseek-ai/deepseek-latest"), priced)).toEqual([
      "model.competition: @cf/deepseek-ai/deepseek-latest is not an exact model ID",
    ]);
    expect(checkPinnedModels(withModel("deepseek-v4.1-flash"), priced)).toEqual([
      "model.competition: deepseek-v4.1-flash is not an exact model ID",
    ]);
    expect(
      checkPinnedModels(withModel("@cf/meta/llama-3.3-70b-instruct-fp8-fast"), priced),
    ).toEqual([
      "model.competition: @cf/meta/llama-3.3-70b-instruct-fp8-fast has no price in the configured price table",
    ]);
  });
});
