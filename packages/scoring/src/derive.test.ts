import { describe, expect, it } from "vitest";

import { deriveCategories, lin, samInEur } from "./derive.js";
import { SCORE_MODEL_V1 } from "./model.js";
import { exampleInput, INDUSTRY_FIT, patchOutput, samFigure } from "./test/fixtures.js";

function value(
  input: ReturnType<typeof exampleInput>,
  key: keyof ReturnType<typeof deriveCategories>,
) {
  const category = deriveCategories(input, SCORE_MODEL_V1)[key];
  if (!category.Ok) {
    throw new Error(category.Reason);
  }
  return category.Value;
}

describe("REQ-SCORE-003: category derivation of score model version 1 (ADR 0005)", () => {
  it("REQ-SCORE-003: AC1 lin maps a..b to 0..100 and clamps outside it", () => {
    expect(lin(6, 6, 10)).toBe(0);
    expect(lin(8, 6, 10)).toBe(50);
    expect(lin(10, 6, 10)).toBe(100);
    expect(lin(4, 6, 10)).toBe(0);
    expect(lin(12, 6, 10)).toBe(100);
  });

  it("REQ-SCORE-003: AC1 Scientific Novelty is the Research Analyst Novelty", () => {
    expect(value(exampleInput(), "ScientificNovelty")).toBe(6000);
  });

  it("REQ-SCORE-003: AC1 Market Potential weighs the SAM, the growth rate, and the pain level 60/20/20", () => {
    // SAM EUR 10 billion (100), CAGR 30 % (100), pain 5 (100).
    const top = patchOutput(exampleInput(), "market_analysis", {
      TAM: samFigure(1e10, 2e10),
      SAM: samFigure(1e10, 1e10),
      GrowthRate: { CagrPercent: 30, Period: "2026-2031", Basis: "estimated" },
    });
    patchOutput(top, "problem_discovery", { PainLevel: 5 });
    expect(value(top, "MarketPotential")).toBe(10_000);
    // SAM EUR 1 million (0), CAGR 0 % (0), pain 1 (0).
    const bottom = patchOutput(exampleInput(), "market_analysis", {
      SAM: samFigure(1e6, 1e6),
      GrowthRate: { CagrPercent: 0, Period: "2026-2031", Basis: "estimated" },
    });
    patchOutput(bottom, "problem_discovery", { PainLevel: 1 });
    expect(value(bottom, "MarketPotential")).toBe(0);
    // SAM EUR 100 million (50 x 0.6), CAGR 15 % (50 x 0.2), pain 3 (50 x 0.2).
    const middle = patchOutput(exampleInput(), "market_analysis", {
      SAM: samFigure(1e8, 1e8),
      GrowthRate: { CagrPercent: 15, Period: "2026-2031", Basis: "estimated" },
    });
    patchOutput(middle, "problem_discovery", { PainLevel: 3 });
    expect(value(middle, "MarketPotential")).toBe(5000);
  });

  it("REQ-SCORE-003: AC1 the SAM is the geometric mean of its range, converted to EUR with the model's rates", () => {
    expect(samInEur(samFigure(1e8, 1e10), SCORE_MODEL_V1.CurrencyRates)).toBeCloseTo(1e9, 0);
    expect(samInEur(samFigure(1e9, 1e9, "USD"), SCORE_MODEL_V1.CurrencyRates)).toBeCloseTo(
      9.1e8,
      0,
    );
    expect(samInEur(samFigure(1e9, 1e9, "JPY"), SCORE_MODEL_V1.CurrencyRates)).toBeNull();
    expect(samInEur(samFigure(-1, 1e9), SCORE_MODEL_V1.CurrencyRates)).toBeNull();
  });

  it("REQ-SCORE-003: AC1 Competitive Gap weighs inverted Saturation and GapStrength equally", () => {
    expect(
      value(
        patchOutput(exampleInput(), "competition", {
          Saturation: 1,
          GapStrength: 5,
          Competitors: [],
        }),
        "CompetitiveGap",
      ),
    ).toBe(10_000);
    expect(
      value(
        patchOutput(exampleInput(), "competition", { Saturation: 5, GapStrength: 1 }),
        "CompetitiveGap",
      ),
    ).toBe(0);
    expect(
      value(
        patchOutput(exampleInput(), "competition", { Saturation: 2, GapStrength: 2 }),
        "CompetitiveGap",
      ),
    ).toBe(5000);
  });

  it("REQ-SCORE-003: AC1 Technical Feasibility and Strategic Relevance come from Relevance", () => {
    expect(value(exampleInput(), "TechnicalFeasibility")).toBe(8000);
    // The best IndustryFit (80, public-sector) plus the bonus of its clear FocusMatch (10).
    expect(value(exampleInput(), "StrategicRelevance")).toBe(9000);
    const capped = patchOutput(exampleInput(), "relevance", {
      IndustryFit: { ...INDUSTRY_FIT, "public-sector": 95 },
    });
    expect(value(capped, "StrategicRelevance")).toBe(10_000);
  });

  it("REQ-SCORE-003: AC2 category values are whole hundredths, so the weighted sum is exact in integers", () => {
    const categories = deriveCategories(exampleInput(), SCORE_MODEL_V1);
    for (const category of Object.values(categories)) {
      expect(category.Ok && Number.isInteger(category.Value)).toBe(true);
    }
  });
});
