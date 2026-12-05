import { describe, expect, it } from "vitest";

import { modelConfig } from "./prompt.js";
import {
  STARTUP_GENERATOR_CONTRACT,
  STARTUP_GENERATOR_PROMPT_VERSION,
  STARTUP_GENERATOR_SAMPLING,
  STARTUP_GENERATOR_SYSTEM,
  buildStartupGeneratorPrompt,
  type StartupGeneratorInput,
} from "./startup-generator.js";
import { TEST_MODEL, always, runStep } from "./test/harness.js";

const input: StartupGeneratorInput = {
  Candidate: {
    Finding: "Grid operators lose capacity to transformer outages.",
    Customer: "grid operators",
    WhyNow: "EU grid code requires outage reporting from 2027.",
    WhyNowQuote: "from 2027 operators must report",
    CurrentAlternative: null,
    AlternativeQuote: null,
  },
  ResearchAnalyst: {
    Maturity: "prototype",
    Industry: ["energy-utilities"],
    Technology: ["anomaly detection"],
  },
  ProblemDiscovery: {
    Problem: "Outages cost capacity.",
    CustomerIndustry: "energy-utilities",
    PainLevel: "3 to 4",
  },
  MarketAnalysis: {
    SamLow: { Amount: 50_000_000, Currency: "EUR" },
    SamHigh: { Amount: 100_000_000, Currency: "EUR" },
    Geography: "EU",
    CagrPercent: 9,
  },
  Competition: {
    Competitors: ["GridWatch"],
    Saturation: 3,
    Gap: "No tool predicts outages for small operators.",
    Differentiation: "Prediction, not only monitoring.",
  },
  Relevance: {
    BestIndustry: "energy-utilities",
    ImplementationEffort: "L",
    Constraints: ["SCADA data access needs operator consent"],
  },
};

const brief = (subject: string) => ({
  KillQuestion: `Would ${subject} fail a test with five operators?`,
  StopCriterion: `Fewer than two of five operators confirm ${subject}.`,
});

const output = {
  StartupName: "OutageSense",
  OpportunityType: "saas",
  ValueProposition:
    "Predicts transformer outages a week ahead so small grid operators keep capacity.",
  TargetCustomer: "Asset managers at small EU grid operators",
  BusinessModel: "subscription",
  Pricing: {
    Model: "tiered",
    Price: { Amount: 1500, Currency: "EUR" },
    Unit: "substation per month",
  },
  USP: "Prediction, not only monitoring, sized for small operators that GridWatch does not serve.",
  MvpFeatures: ["Outage risk score", "Weekly alert", "SCADA import"],
  NextSteps: [
    "Interview five asset managers about outage costs",
    "Ask two operators for SCADA data access under consent",
    "Back-test the model on one year of outages",
  ],
  BusinessCase: {
    Summary: "Small operators lack prediction; a subscription per substation fits their budgets.",
    KeyAssumptions: ["Operators share SCADA data", "A week of warning changes maintenance plans"],
    KeyRisks: ["SCADA data access needs consent", "Long utility sales cycles"],
  },
  ValidationBrief: {
    Problem: brief("the outage cost"),
    Customer: brief("the asset manager as buyer"),
    Market: brief("the EU SAM"),
    ReasonToWin: brief("prediction over monitoring"),
    WhyNow: brief("the 2027 reporting duty"),
  },
  Confidence: 0.5,
  Notes: null,
};

describe("REQ-AGENT-005: the startup-generator@1 prompt", () => {
  it("REQ-AGENT-005: AC1 a valid output passes callModel and an output without NextSteps fails", async () => {
    expect(STARTUP_GENERATOR_PROMPT_VERSION).toBe("startup-generator@1");
    const config = modelConfig(
      TEST_MODEL,
      STARTUP_GENERATOR_PROMPT_VERSION,
      STARTUP_GENERATOR_SAMPLING,
    );
    const prompt = buildStartupGeneratorPrompt(input).Prompt;
    const ok = await runStep({
      Replies: always(output),
      Config: config,
      Prompt: prompt,
      Contract: STARTUP_GENERATOR_CONTRACT,
      StepName: "startup_generator",
    });
    expect(ok.Result).toMatchObject({ Ok: true, PromptVersion: "startup-generator@1" });
    const bad = await runStep({
      Replies: always({ ...output, NextSteps: [] }),
      Config: config,
      Prompt: prompt,
      Contract: STARTUP_GENERATOR_CONTRACT,
      StepName: "startup_generator",
    });
    expect(bad.Result).toMatchObject({ Ok: false, Reason: "invalid-output" });
  });

  it("REQ-AGENT-005: the prompt carries every earlier output, the constraints rule, and EUR prices", () => {
    const user = buildStartupGeneratorPrompt(input).Prompt.User;
    expect(user).toContain("Problem Discovery: problem: Outages cost capacity.");
    expect(user).toContain("Market Analysis: SAM 50,000,000 EUR to 100,000,000 EUR, EU");
    expect(user).toContain("Competition: competitors GridWatch; saturation 3 of 5.");
    expect(user).toContain("Gap: No tool predicts outages for small operators.");
    expect(user).toContain("Constraints: SCADA data access needs operator consent");
    expect(STARTUP_GENERATOR_SYSTEM).toContain(
      "The Relevance constraints and implementation effort shape KeyRisks and NextSteps",
    );
    expect(STARTUP_GENERATOR_SYSTEM).toContain("Prices are in EUR and above zero.");
  });
});

describe("REQ-AGENT-015: the validation brief of startup-generator@1", () => {
  it("REQ-AGENT-015: AC1 the brief needs all five entries, each with a kill question and a stop criterion", async () => {
    const config = modelConfig(
      TEST_MODEL,
      STARTUP_GENERATOR_PROMPT_VERSION,
      STARTUP_GENERATOR_SAMPLING,
    );
    const { WhyNow: _dropped, ...fourEntries } = output.ValidationBrief;
    const bad = await runStep({
      Replies: always({ ...output, ValidationBrief: fourEntries }),
      Config: config,
      Prompt: buildStartupGeneratorPrompt(input).Prompt,
      Contract: STARTUP_GENERATOR_CONTRACT,
      StepName: "startup_generator",
    });
    expect(bad.Result).toMatchObject({ Ok: false, Reason: "invalid-output" });
  });

  it("REQ-AGENT-015: AC2 the prompt calls the brief a plan for testing and forbids claims of validation", () => {
    expect(STARTUP_GENERATOR_SYSTEM).toContain("The brief is a plan for testing, not evidence.");
    expect(STARTUP_GENERATOR_SYSTEM).toContain(
      "Never state or imply that an element has been validated, proven, or confirmed.",
    );
  });

  it("REQ-AGENT-015: AC3 the why-now entry starts from the candidate's trigger, or says none is named", () => {
    expect(STARTUP_GENERATOR_SYSTEM).toContain("the WhyNow entry starts from that trigger");
    expect(STARTUP_GENERATOR_SYSTEM).toContain("says that the publication names no trigger");
    const withTrigger = buildStartupGeneratorPrompt(input).QuoteText;
    expect(withTrigger).toContain("Why now: EU grid code requires outage reporting from 2027.");
    const without = buildStartupGeneratorPrompt({
      ...input,
      Candidate: { ...input.Candidate, WhyNow: null, WhyNowQuote: null },
    }).QuoteText;
    expect(without).toContain("Why now: not named");
  });
});
