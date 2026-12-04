import { describe, expect, it } from "vitest";

import {
  CompetitionOutputSchema,
  MarketAnalysisOutputSchema,
  type CompetitionOutput,
  type MarketAnalysisOutput,
} from "./agents.js";

const eur = (amount: number) => ({ Amount: amount, Currency: "EUR" });

const market: MarketAnalysisOutput = {
  TAM: {
    Low: eur(1e9),
    High: eur(3e9),
    Year: 2026,
    Geography: "EU",
    Basis: "sourced",
    Source: 1,
  },
  SAM: { Low: eur(1e8), High: eur(3e8), Year: 2026, Geography: "EU", Basis: "estimated" },
  GrowthRate: { CagrPercent: 12, Period: "2026-2031", Basis: "estimated", Source: null },
  Method: "top-down",
  Assumptions: ["A tenth of the TAM is reachable."],
  Confidence: 0.6,
  Notes: null,
};

const competition: CompetitionOutput = {
  Competitors: [
    {
      Name: "Vendor",
      Url: "https://vendor.example",
      Kind: "direct",
      Description: "Sells the thing.",
      Verified: true,
      Source: 2,
    },
  ],
  Saturation: 3,
  Gap: "No tool covers small operators.",
  GapStrength: 3,
  Differentiation: "Built for small operators.",
  Confidence: 0.5,
  Notes: null,
};

describe("REQ-AGENT-003: the Market Analysis contract cites its sources (ADR 0129)", () => {
  it("REQ-AGENT-003: AC2 a sourced figure without a Source fails, an estimated one passes without", () => {
    expect(MarketAnalysisOutputSchema.safeParse(market).success).toBe(true);
    const { Source: _dropped, ...tam } = market.TAM;
    expect(MarketAnalysisOutputSchema.safeParse({ ...market, TAM: tam }).success).toBe(false);
    expect(
      MarketAnalysisOutputSchema.safeParse({
        ...market,
        GrowthRate: { ...market.GrowthRate, Basis: "sourced" },
      }).success,
    ).toBe(false);
  });

  it("REQ-AGENT-003: AC2 confidence is at most 0.5 when no figure is sourced", () => {
    const estimated = { ...market, TAM: { ...market.TAM, Basis: "estimated" as const } };
    expect(MarketAnalysisOutputSchema.safeParse(estimated).success).toBe(false);
    expect(MarketAnalysisOutputSchema.safeParse({ ...estimated, Confidence: 0.5 }).success).toBe(
      true,
    );
  });
});

describe("REQ-AGENT-004: the Competition contract (ADR 0129)", () => {
  it("REQ-AGENT-004: AC2 a verified competitor cites its search result; an unverified one need not", () => {
    expect(CompetitionOutputSchema.safeParse(competition).success).toBe(true);
    const [first] = competition.Competitors;
    expect(
      CompetitionOutputSchema.safeParse({
        ...competition,
        Competitors: [{ ...first, Source: null }],
      }).success,
    ).toBe(false);
    expect(
      CompetitionOutputSchema.safeParse({
        ...competition,
        Competitors: [{ ...first, Verified: false, Source: null }],
      }).success,
    ).toBe(true);
  });

  it("REQ-AGENT-013: a competitor Url is an https address of bounded length, or null", () => {
    const [first] = competition.Competitors;
    const withUrl = (Url: string | null) =>
      CompetitionOutputSchema.safeParse({ ...competition, Competitors: [{ ...first, Url }] })
        .success;
    expect(withUrl(null)).toBe(true);
    expect(withUrl("https://vendor.example/product")).toBe(true);
    expect(withUrl("javascript:alert(1)")).toBe(false);
    expect(withUrl("http://vendor.example")).toBe(false);
    expect(withUrl(`https://vendor.example/${"a".repeat(2048)}`)).toBe(false);
  });

  it("REQ-AGENT-004: AC1 GapStrength 5 is invalid with a direct competitor", () => {
    expect(CompetitionOutputSchema.safeParse({ ...competition, GapStrength: 5 }).success).toBe(
      false,
    );
    const [first] = competition.Competitors;
    expect(
      CompetitionOutputSchema.safeParse({
        ...competition,
        GapStrength: 5,
        Competitors: [{ ...first, Kind: "substitute" }],
      }).success,
    ).toBe(true);
  });
});
