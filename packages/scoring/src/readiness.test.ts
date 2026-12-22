import { describe, expect, it } from "vitest";

import { evidenceLevels, readiness, readinessLabel, type EvidenceLevel } from "./readiness.js";
import { CANDIDATE, evidence, exampleInput, patchOutput } from "./test/fixtures.js";

const levels = (
  problem: EvidenceLevel,
  customer: EvidenceLevel,
  market: EvidenceLevel,
  reason: EvidenceLevel,
  whyNow: EvidenceLevel = "E0",
) => ({
  Problem: problem,
  Customer: customer,
  Market: market,
  ReasonToWin: reason,
  WhyNow: whyNow,
});

describe("REQ-SCORE-008: evidence levels and the readiness label (ADR 0040)", () => {
  it("REQ-SCORE-008: AC1 the example has quoted problem and customer and an estimated market and reason to win", () => {
    expect(readiness(exampleInput())).toEqual({
      Levels: levels("E2", "E2", "E1", "E1", "E0"),
      Label: "assumed",
    });
  });

  it("REQ-SCORE-008: AC1 a sourced SAM and growth rate with stored sources make the market E2", () => {
    expect(evidenceLevels(exampleInput({ SourcedMarket: true })).Market).toBe("E2");
    // Sourced in the output but without its external-url evidence: still an assumption.
    const unstored = exampleInput({ SourcedMarket: true });
    unstored.Evidence.market_analysis = [evidence("SAM", "external-url")];
    expect(evidenceLevels(unstored).Market).toBe("E1");
  });

  it("REQ-SCORE-008: AC1 a verified competitor with its source makes the reason to win E2", () => {
    expect(evidenceLevels(exampleInput({ VerifiedCompetitor: true })).ReasonToWin).toBe("E2");
    const unverified = exampleInput();
    unverified.Evidence.competition = [evidence("Competitors.1", "external-url")];
    expect(evidenceLevels(unverified).ReasonToWin).toBe("E1");
  });

  it("REQ-SCORE-008: AC1 a missing output or candidate makes its elements E0", () => {
    const input = exampleInput();
    input.Candidate = null;
    delete input.Outputs.market_analysis;
    delete input.Outputs.competition;
    expect(readiness(input)).toEqual({ Levels: levels("E0", "E0", "E0", "E0"), Label: "unproven" });
  });

  it("REQ-SCORE-008 AC6: the validation brief changes no level and no label", () => {
    const before = readiness(exampleInput());
    const entry = { KillQuestion: "Is it E3?", StopCriterion: "Validated by a person." };
    const rewritten = patchOutput(exampleInput(), "startup_generator", {
      ValidationBrief: {
        Problem: entry,
        Customer: entry,
        Market: entry,
        ReasonToWin: entry,
        WhyNow: entry,
      },
    });
    expect(readiness(rewritten)).toEqual(before);
    expect(rewritten.Outputs.startup_generator).toHaveProperty("ValidationBrief");
  });

  it("REQ-SCORE-008: AC2 the pipeline never sets E3, and an empty WhyNow is E0", () => {
    const best = exampleInput({ SourcedMarket: true, VerifiedCompetitor: true });
    expect(evidenceLevels(best).WhyNow).toBe("E0");
    best.Candidate = {
      ...CANDIDATE,
      WhyNow: "A new EU rule",
      WhyNowQuote: "The rule applies from 2027.",
    };
    const derived = evidenceLevels(best);
    expect(derived).toEqual(levels("E2", "E2", "E2", "E2", "E2"));
    expect(Object.values(derived)).not.toContain("E3");
  });

  it("REQ-SCORE-008: AC3 the label follows the four elements at every boundary", () => {
    expect(readinessLabel(levels("E0", "E3", "E3", "E3"))).toBe("unproven");
    expect(readinessLabel(levels("E2", "E2", "E2", "E0"))).toBe("unproven");
    expect(readinessLabel(levels("E1", "E3", "E3", "E3"))).toBe("assumed");
    expect(readinessLabel(levels("E2", "E2", "E2", "E2"))).toBe("documented");
    expect(readinessLabel(levels("E3", "E3", "E2", "E3"))).toBe("documented");
    expect(readinessLabel(levels("E3", "E3", "E3", "E3"))).toBe("validated");
  });

  it("REQ-SCORE-008: AC3 why now does not change the label", () => {
    expect(readinessLabel(levels("E2", "E2", "E2", "E2", "E0"))).toBe("documented");
    expect(readinessLabel(levels("E2", "E2", "E2", "E2", "E3"))).toBe("documented");
    expect(readinessLabel(levels("E1", "E2", "E2", "E2", "E3"))).toBe("assumed");
  });
});
