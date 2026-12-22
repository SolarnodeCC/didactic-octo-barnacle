import { describe, expect, it } from "vitest";

import { assertValidModel, SCORE_MODEL_V1, type ScoreModelDefinition } from "./model.js";
import { scoreOpportunity, type ScoringResult } from "./score.js";
import { CANDIDATE, evidence, exampleInput, patchOutput, samFigure } from "./test/fixtures.js";
import { bandOf, weigh } from "./weigh.js";

function scored(result: ScoringResult) {
  if (!result.Complete) {
    throw new Error(`expected a score, got missing ${JSON.stringify(result.Missing)}`);
  }
  return result.Score;
}

function missing(result: ScoringResult) {
  if (result.Complete) {
    throw new Error("expected an incomplete opportunity");
  }
  return result.Missing;
}

const all = (value: number) => ({
  ScientificNovelty: value,
  MarketPotential: value,
  CompetitiveGap: value,
  TechnicalFeasibility: value,
  StrategicRelevance: value,
});

describe("REQ-SCORE-001: score model version 1", () => {
  it("REQ-SCORE-001: AC1 the weights of v1 sum to 100 and match the scoring document", () => {
    expect(SCORE_MODEL_V1.Weights).toEqual({
      ScientificNovelty: 20,
      MarketPotential: 25,
      CompetitiveGap: 20,
      TechnicalFeasibility: 15,
      StrategicRelevance: 20,
    });
    expect(() => assertValidModel(SCORE_MODEL_V1)).not.toThrow();
  });

  it("REQ-SCORE-001: AC1 a model whose weights do not sum to 100 or are not whole percentages is rejected", () => {
    const off: ScoreModelDefinition = {
      ...SCORE_MODEL_V1,
      Weights: { ...SCORE_MODEL_V1.Weights, MarketPotential: 30 },
    };
    expect(() => assertValidModel(off)).toThrow(/sum to 105/);
    const fraction: ScoreModelDefinition = {
      ...SCORE_MODEL_V1,
      Weights: { ...SCORE_MODEL_V1.Weights, MarketPotential: 24.5, TechnicalFeasibility: 15.5 },
    };
    expect(() => assertValidModel(fraction)).toThrow(/weight of MarketPotential/);
    const rate: ScoreModelDefinition = { ...SCORE_MODEL_V1, CurrencyRates: { EUR: 0 } };
    expect(() => assertValidModel(rate)).toThrow(/rate of EUR/);
  });
});

describe("REQ-SCORE-001 to REQ-SCORE-005: the scoring engine", () => {
  it("REQ-SCORE-001: AC2 the example scores the weighted sum of its categories, rounded half up", () => {
    const score = scored(scoreOpportunity(exampleInput(), SCORE_MODEL_V1));
    expect(score.Categories).toEqual({
      ScientificNovelty: 60,
      MarketPotential: 76.11,
      CompetitiveGap: 50,
      TechnicalFeasibility: 80,
      StrategicRelevance: 90,
    });
    // 60 x 20 + 76.11 x 25 + 50 x 20 + 80 x 15 + 90 x 20 = 7102.75 hundredths of a percent.
    expect(score.WeightedSum).toBe(71.0275);
    expect(score.FinalScore).toBe(71);
    expect(score.Band).toBe("High");
  });

  it("REQ-SCORE-001: AC3 the same inputs always give the same score", () => {
    const first = scoreOpportunity(exampleInput(), SCORE_MODEL_V1);
    for (let run = 0; run < 5; run += 1) {
      expect(scoreOpportunity(exampleInput(), SCORE_MODEL_V1)).toEqual(first);
    }
  });

  it("REQ-SCORE-003 AC3: a changed weight is a new model version, and the earlier score keeps its version", () => {
    const first = scored(scoreOpportunity(exampleInput(), SCORE_MODEL_V1));
    const next: ScoreModelDefinition = {
      ...SCORE_MODEL_V1,
      Version: "v2",
      Weights: {
        ScientificNovelty: 25,
        MarketPotential: 20,
        CompetitiveGap: 20,
        TechnicalFeasibility: 15,
        StrategicRelevance: 20,
      },
    };
    const second = scored(scoreOpportunity(exampleInput(), next));
    expect(first.ModelVersion).toBe("v1");
    expect(second.ModelVersion).toBe("v2");
    expect(second.FinalScore).not.toBe(first.FinalScore);
    expect(scored(scoreOpportunity(exampleInput(), SCORE_MODEL_V1)).ModelVersion).toBe("v1");
  });

  it("REQ-SCORE-001: AC4 the score keeps the five category values and the score model version", () => {
    const score = scored(scoreOpportunity(exampleInput(), SCORE_MODEL_V1));
    expect(score.ModelVersion).toBe("v1");
    expect(Object.keys(score.Categories)).toEqual([
      "ScientificNovelty",
      "MarketPotential",
      "CompetitiveGap",
      "TechnicalFeasibility",
      "StrategicRelevance",
    ]);
  });

  it("REQ-SCORE-002: AC1 AC2 the band follows the rounded score at every boundary, and 69.5 is High", () => {
    expect([0, 39, 40, 69, 70, 89, 90, 100].map(bandOf)).toEqual([
      "Low",
      "Low",
      "Medium",
      "Medium",
      "High",
      "High",
      "Exceptional",
      "Exceptional",
    ]);
    const half = weigh(all(6950), SCORE_MODEL_V1);
    expect(half.WeightedSum).toBe(69.5);
    expect(half.FinalScore).toBe(70);
    expect(half.Band).toBe("High");
    const below = weigh(all(6949), SCORE_MODEL_V1);
    expect(below.FinalScore).toBe(69);
    expect(below.Band).toBe("Medium");
  });

  it("REQ-SCORE-002: AC3 a score outside 0 to 100 or not a whole number is rejected", () => {
    expect(() => bandOf(-1)).toThrow(RangeError);
    expect(() => bandOf(101)).toThrow(RangeError);
    expect(() => bandOf(50.5)).toThrow(RangeError);
    expect(() => weigh(all(10_001), SCORE_MODEL_V1)).toThrow(RangeError);
  });

  it("REQ-SCORE-004: AC1 each category keeps the agent fields it read and their evidence", () => {
    const score = scored(scoreOpportunity(exampleInput(), SCORE_MODEL_V1));
    const fields = (key: keyof typeof score.Explanation) =>
      score.Explanation[key].Fields.map((field) => `${field.Step}.${field.Field}`);
    expect(fields("ScientificNovelty")).toEqual(["research_analyst.Novelty"]);
    expect(fields("MarketPotential")).toEqual([
      "market_analysis.SAM",
      "market_analysis.GrowthRate",
      "problem_discovery.PainLevel",
    ]);
    expect(fields("CompetitiveGap")).toEqual([
      "competition.Saturation",
      "competition.GapStrength",
      "competition.Competitors",
      "competition.Gap",
    ]);
    expect(fields("TechnicalFeasibility")).toEqual(["relevance.TechnicalFeasibility"]);
    expect(fields("StrategicRelevance")).toEqual(["relevance.IndustryFit", "relevance.FocusMatch"]);
    const competitors = score.Explanation.CompetitiveGap.Fields.find(
      (field) => field.Field === "Competitors",
    );
    expect(competitors?.Evidence).toEqual([evidence("Competitors", "none-found")]);
    expect(score.Explanation.MarketPotential.Value).toBe(76.11);
  });

  it("REQ-SCORE-004: AC3 the score is estimate-based while the SAM or the growth rate is estimated", () => {
    expect(scored(scoreOpportunity(exampleInput(), SCORE_MODEL_V1)).Labels).toEqual([
      "estimate-based",
    ]);
    const sourced = scored(scoreOpportunity(exampleInput({ SourcedMarket: true }), SCORE_MODEL_V1));
    expect(sourced.Labels).toEqual([]);
    // The label does not change the arithmetic (ADR 0005).
    expect(sourced.FinalScore).toBe(71);
  });

  it("REQ-SCORE-005: AC1 a missing agent output leaves the opportunity incomplete and names every category it misses", () => {
    const input = exampleInput();
    delete input.Outputs.relevance;
    expect(missing(scoreOpportunity(input, SCORE_MODEL_V1))).toEqual([
      {
        Category: "TechnicalFeasibility",
        Reason: "the relevance output is missing or does not match its contract",
      },
      {
        Category: "StrategicRelevance",
        Reason: "the relevance output is missing or does not match its contract",
      },
    ]);
  });

  it("REQ-SCORE-005: AC1 an output that breaks its contract counts as missing, never as a default", () => {
    const input = exampleInput();
    input.Outputs.research_analyst = { Novelty: 140 };
    expect(missing(scoreOpportunity(input, SCORE_MODEL_V1)).map((m) => m.Category)).toEqual([
      "ScientificNovelty",
    ]);
  });

  it("REQ-SCORE-005: AC1 a SAM of zero or in a currency without a rate leaves Market Potential missing", () => {
    const zero = patchOutput(exampleInput(), "market_analysis", { SAM: samFigure(0, 0) });
    expect(missing(scoreOpportunity(zero, SCORE_MODEL_V1)).map((m) => m.Category)).toEqual([
      "MarketPotential",
    ]);
    const yen = patchOutput(exampleInput(), "market_analysis", {
      TAM: samFigure(8e11, 1e12, "JPY"),
      SAM: samFigure(2e11, 4e11, "JPY"),
    });
    expect(missing(scoreOpportunity(yen, SCORE_MODEL_V1))).toEqual([
      {
        Category: "MarketPotential",
        Reason: "the SAM cannot be converted to a positive amount in EUR (JPY)",
      },
    ]);
  });

  it("REQ-SCORE-008: AC4 the evidence levels and the label never change the score", () => {
    const plain = scored(scoreOpportunity(exampleInput(), SCORE_MODEL_V1));
    const withWhyNow = exampleInput();
    withWhyNow.Candidate = { ...CANDIDATE, WhyNow: "New rules", WhyNowQuote: "New rules apply." };
    const verified = scoreOpportunity(
      {
        ...withWhyNow,
        ...exampleInput({ VerifiedCompetitor: true }),
        Candidate: withWhyNow.Candidate,
      },
      SCORE_MODEL_V1,
    );
    expect(verified.Readiness).not.toEqual(
      scoreOpportunity(exampleInput(), SCORE_MODEL_V1).Readiness,
    );
    const other = scored(verified);
    expect([other.FinalScore, other.Band, other.Categories]).toEqual([
      plain.FinalScore,
      plain.Band,
      plain.Categories,
    ]);
  });
});
