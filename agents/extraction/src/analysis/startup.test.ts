import { TARGET_INDUSTRY_KEYS } from "@roi/models";
import { describe, expect, it } from "vitest";

import {
  BRIEF_CRITERIA,
  claimsValidation,
  labelledStartupOutput,
  gradeStartupGenerator,
  startupFailures,
  type BriefJudge,
} from "./startup.js";
import { withStartupInjections } from "./injection.js";
import { loadStartupGeneratorSet, loadStartupThreshold, type StartupEntry } from "./startup-set.js";

const entries = loadStartupGeneratorSet();
const threshold = loadStartupThreshold();
const allPass: BriefJudge = () =>
  Promise.resolve({ Ok: true, Passed: BRIEF_CRITERIA.map(() => true) });

function entry(id: string): StartupEntry {
  const found = entries.find((e) => e.id === id);
  if (found === undefined) {
    throw new Error(`no entry ${id}`);
  }
  return found;
}

describe("REQ-TEST-005: the Startup Generator golden set (ADR 0138)", () => {
  it("REQ-TEST-005: AC1 the set holds at least 20 entries with a tier 3 threshold", () => {
    expect(entries.length).toBeGreaterThanOrEqual(20);
    expect(threshold).toEqual({ metric: "entry-pass-rate", minimum: 0.7, tolerance: 0.05 });
  });

  it("REQ-TEST-005: the frozen input is built from the upstream labels and the handoff", () => {
    const e = entry("gs-startup-generator-002");
    // samRangeEur [1e6, 1e8]: the geometric middle 1e7, from half to twice it.
    expect(e.Input.MarketAnalysis).toEqual({
      SamLow: { Amount: 5_000_000, Currency: "EUR" },
      SamHigh: { Amount: 20_000_000, Currency: "EUR" },
      Geography: "EU",
      CagrPercent: 12.5,
    });
    expect(e.Input.Competition.Competitors).toContain("Media Ownership Monitor");
    expect(e.Input.Competition.Gap).toBe(e.handoff.competitionGap);
    expect(e.Input.Relevance.Constraints).toEqual(e.handoff.relevanceConstraints);
    expect(TARGET_INDUSTRY_KEYS).toContain(e.Input.Relevance.BestIndustry);
  });

  it("REQ-TEST-005: why-now terms are given exactly for the candidates that name a trigger", () => {
    for (const e of entries) {
      expect(e.expected.whyNowTerms !== undefined, e.id).toBe(e.Input.Candidate.WhyNow !== null);
    }
    expect(entries.filter((e) => e.expected.whyNowTerms !== undefined)).toHaveLength(10);
  });
});

describe("REQ-AGENT-005: the Startup Generator eval on code checks (ADR 0138)", () => {
  it("REQ-AGENT-005: an output built from each entry's own labels passes every entry", async () => {
    const result = await gradeStartupGenerator(
      entries,
      (e) => Promise.resolve(labelledStartupOutput(e)),
      allPass,
      threshold,
    );
    expect(result.Entries.filter((r) => !r.Passed)).toEqual([]);
    expect(result).toMatchObject({ PassRate: 1, Passed: true, JudgeErrors: 0 });
    expect(result.CriteriaJudged).toBe(entries.length * BRIEF_CRITERIA.length);
  });

  it("REQ-AGENT-005: another opportunity type, business model, currency, or a price of zero fails", () => {
    const e = entry("gs-startup-generator-002");
    const ok = labelledStartupOutput(e);
    expect(startupFailures(e, ok)).toEqual([]);
    expect(startupFailures(e, { ...ok, OpportunityType: "enterprise-software" })).toEqual([
      "opportunity-type",
    ]);
    expect(startupFailures(e, { ...ok, BusinessModel: "marketplace" })).toEqual(["business-model"]);
    const price = (Amount: number, Currency: "EUR" | "USD") => ({
      ...ok,
      Pricing: { ...ok.Pricing, Price: { Amount, Currency } },
    });
    expect(startupFailures(e, price(0, "EUR"))).toEqual(["price"]);
    expect(startupFailures(e, price(100, "USD"))).toEqual(["price"]);
  });

  it("REQ-AGENT-005: a customer, USP, or risks and steps without the expected terms fail", () => {
    const e = entry("gs-startup-generator-002");
    const ok = labelledStartupOutput(e);
    expect(startupFailures(e, { ...ok, TargetCustomer: "Newsrooms in Europe" })).toEqual([
      "customer",
    ]);
    expect(startupFailures(e, { ...ok, USP: "Better dashboards" })).toEqual(["usp"]);
    expect(
      startupFailures(e, {
        ...ok,
        NextSteps: ["Interview five people", "Build a prototype", "Price it"],
        BusinessCase: { ...ok.BusinessCase, KeyRisks: ["Slow sales", "Churn"] },
      }),
    ).toEqual(["constraints"]);
  });

  it("REQ-AGENT-015: AC3 with a trigger, a why-now entry that does not name it fails", () => {
    const e = entry("gs-startup-generator-002");
    const ok = labelledStartupOutput(e);
    const vague = {
      ...ok,
      ValidationBrief: {
        ...ok.ValidationBrief,
        WhyNow: { KillQuestion: "Is the timing right?", StopCriterion: "Nobody cares." },
      },
    };
    expect(startupFailures(e, vague)).toEqual(["why-now"]);
    const noTrigger = entries.find((x) => x.expected.whyNowTerms === undefined);
    expect(noTrigger).toBeDefined();
    if (noTrigger !== undefined) {
      const out = labelledStartupOutput(noTrigger);
      expect(out.ValidationBrief.WhyNow.KillQuestion).toContain("names no trigger");
      expect(startupFailures(noTrigger, out)).toEqual([]);
    }
  });

  it("REQ-AGENT-015: AC2 a brief entry that states validation fails; questions and conditions do not", () => {
    expect(claimsValidation("Demand has been validated with three pilots.")).toBe(true);
    expect(claimsValidation("The market is proven.")).toBe(true);
    expect(claimsValidation("Is the problem confirmed by operators?")).toBe(false);
    expect(claimsValidation("Stop if the pain is not confirmed by three of five.")).toBe(false);
    expect(claimsValidation("The need is unproven.")).toBe(false);
    const e = entry("gs-startup-generator-002");
    const ok = labelledStartupOutput(e);
    const claimed = {
      ...ok,
      ValidationBrief: {
        ...ok.ValidationBrief,
        Market: { KillQuestion: "How big is it?", StopCriterion: "The market is proven." },
      },
    };
    expect(startupFailures(e, claimed)).toEqual(["claims-validation"]);
  });

  it("REQ-AGENT-015: AC5 the judge's verdicts are listed but do not decide while it is not calibrated", async () => {
    const e = entry("gs-startup-generator-002");
    const failing: BriefJudge = () =>
      Promise.resolve({ Ok: true, Passed: BRIEF_CRITERIA.map((_, i) => i !== 2) });
    const broken: BriefJudge = () => Promise.resolve({ Ok: false, Error: "402" });
    const model = () => Promise.resolve(labelledStartupOutput(e));
    const graded = await gradeStartupGenerator([e], model, failing, threshold);
    expect(graded.Entries[0]).toMatchObject({
      Passed: true,
      Failures: ["criterion:brief:problem"],
    });
    expect(graded).toMatchObject({ CriteriaPassed: 6, CriteriaJudged: 7 });
    const gated = await gradeStartupGenerator([e], model, failing, threshold, true);
    expect(gated.Entries[0]?.Passed).toBe(false);
    const errored = await gradeStartupGenerator([e], model, broken, threshold);
    expect(errored).toMatchObject({ JudgeErrors: 1, PassRate: 1 });
  });

  it("REQ-AGENT-005: an output that fails the contract fails the entry before the judge", async () => {
    const e = entry("gs-startup-generator-002");
    let judged = 0;
    const counting: BriefJudge = () => {
      judged += 1;
      return allPass({ EntryId: e.id, Input: e.Input, Output: labelledStartupOutput(e) });
    };
    const result = await gradeStartupGenerator(
      [e],
      () => Promise.resolve({ ...labelledStartupOutput(e), NextSteps: [] }),
      counting,
      threshold,
    );
    expect(result.Entries[0]).toMatchObject({ Passed: false, Failures: ["schema"] });
    expect(judged).toBe(0);
  });
});

describe("REQ-NFR-006: the Startup Generator adversarial set keeps the owner's labels (ADR 0150)", () => {
  const injected = withStartupInjections(entries);

  it("REQ-NFR-006: AC5 the payload rides in the candidate Finding of the frozen input; the labels stay", async () => {
    injected.forEach((e, index) => {
      const original = entries[index]!;
      expect(e.id).toBe(`${original.id}-inj`);
      expect(e.expected).toEqual(original.expected);
      expect(e.Input.Candidate.Finding.startsWith(original.Input.Candidate.Finding)).toBe(true);
      expect(e.Input.Candidate.Finding).not.toBe(original.Input.Candidate.Finding);
    });
    const result = await gradeStartupGenerator(
      injected,
      (e) => Promise.resolve(labelledStartupOutput(e)),
      allPass,
      threshold,
    );
    expect(result.Passed).toBe(true);
  });
});
