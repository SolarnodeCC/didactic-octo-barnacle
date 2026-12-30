import { MemoryRecordingStore, RecordingError } from "@roi/agent-market";
import { loadManifests } from "@roi/agent-market/recordings";
import { type SearchResult } from "@roi/models";
import { describe, expect, it } from "vitest";

import { loadEntries } from "../golden-set.js";
import { withSearchInjections } from "./injection.js";

import {
  labelledCompetitionOutput,
  labelledMarketAnalysisOutput,
  matchesRequired,
  mentions,
  resultSupports,
  runCompetitionEval,
  runMarketAnalysisEval,
} from "./market.js";
import {
  CompetitionEntrySchema,
  MARKET_EVALS_DIR,
  MarketAnalysisEntrySchema,
  loadCompetitionSet,
  loadMarketAnalysisSet,
  loadMarketThreshold,
  type CompetitionEntry,
  type MarketAnalysisEntry,
} from "./market-set.js";

const threshold = { metric: "entry-pass-rate", minimum: 0.75, tolerance: 0.05 } as const;

const results: SearchResult[] = [
  {
    Title: "Grid monitoring software market",
    Url: "https://reports.example/grid",
    Snippet: "The market reached USD 2.1 billion in 2025.",
    RetrievedAt: "2026-12-03T10:00:00.000Z",
  },
  {
    Title: "Best transformer monitors",
    Url: "https://list.example/best",
    Snippet: "GridWatch and VoltSense lead transformer monitoring.",
    RetrievedAt: "2026-12-03T10:00:00.000Z",
  },
];

const frozen = {
  publicationFixture: "p.json",
  candidateRef: "c.yaml#0",
  researchAnalystRef: "ra.yaml",
  problemDiscoveryRef: "pd.yaml",
  searches: ["rec-0011"],
  Context: {
    Candidate: {
      Finding: "f",
      Customer: "c",
      WhyNow: null,
      WhyNowQuote: null,
      CurrentAlternative: null,
      AlternativeQuote: null,
    },
    ResearchAnalyst: { Maturity: "prototype", Industry: [], Technology: [] },
    ProblemDiscovery: { Problem: "p", CustomerIndustry: "other", PainLevel: "3" },
  },
  Results: results,
  Candidate: { finding: "f", evidenceQuote: "f", customer: "c", customerQuote: "c" },
  Publication: { Id: "pub_1" },
};

const marketEntry: MarketAnalysisEntry = {
  ...frozen,
  id: "gs-market-analysis-001",
  expected: { samRangeEur: [1e7, 1e9], cagrRange: [5, 20], geographies: ["EU", "Europe"] },
};

const competitionEntry: CompetitionEntry = {
  ...frozen,
  id: "gs-competition-001",
  expected: {
    competitorsInclude: [{ name: "GridWatch", domain: "gridwatch.example" }],
    saturationRange: [2, 3],
  },
};

const eur = (amount: number) => ({ Amount: amount, Currency: "EUR" });

const market = {
  TAM: { Low: eur(4e8), High: eur(6e8), Year: 2025, Geography: "EU", Basis: "sourced", Source: 1 },
  SAM: { Low: eur(5e7), High: eur(1e8), Year: 2025, Geography: "EU", Basis: "estimated" },
  GrowthRate: { CagrPercent: 9, Period: "2025-2030", Basis: "estimated", Source: null },
  Method: "top-down",
  Assumptions: ["A quarter of the global market."],
  Confidence: 0.6,
  Notes: null,
};

const gridWatch = {
  Name: "GridWatch",
  Url: null,
  Kind: "direct",
  Description: "Transformer monitoring.",
  Verified: true,
  Source: 2,
};

const competition = {
  Competitors: [gridWatch],
  Saturation: 3,
  Gap: "No outage prediction.",
  GapStrength: 3,
  Differentiation: "Prediction.",
  Confidence: 0.5,
  Notes: null,
};

const failuresOf = async (output: unknown, run: "market" | "competition") =>
  run === "market"
    ? (await runMarketAnalysisEval([marketEntry], async () => output, threshold)).Entries[0]
        ?.Failures
    : (await runCompetitionEval([competitionEntry], async () => output, threshold)).Entries[0]
        ?.Failures;

describe("REQ-AGENT-003: the Market Analysis eval (ADR 0129)", () => {
  it("REQ-AGENT-003: AC3 an output within the labels passes", async () => {
    expect(await failuresOf(market, "market")).toEqual([]);
  });

  it("REQ-AGENT-003: AC3 a SAM off by more than an order of magnitude, another currency, or growth out of range fails", async () => {
    expect(
      await failuresOf(
        { ...market, SAM: { ...market.SAM, Low: eur(1e5), High: eur(2e5) } },
        "market",
      ),
    ).toContain("sam");
    const usd = { Amount: 1e8, Currency: "USD" };
    expect(
      await failuresOf(
        {
          ...market,
          TAM: { ...market.TAM, Low: usd, High: { ...usd, Amount: 6e8 } },
          SAM: { ...market.SAM, Low: usd, High: usd },
        },
        "market",
      ),
    ).toContain("sam-currency");
    expect(
      await failuresOf(
        { ...market, GrowthRate: { ...market.GrowthRate, CagrPercent: 40 } },
        "market",
      ),
    ).toEqual(["growth"]);
  });

  it("REQ-AGENT-003: AC3 a SAM geography outside the labels fails, compared without case", async () => {
    expect(
      await failuresOf({ ...market, SAM: { ...market.SAM, Geography: "europe" } }, "market"),
    ).toEqual([]);
    expect(
      await failuresOf({ ...market, SAM: { ...market.SAM, Geography: "global" } }, "market"),
    ).toEqual(["geography"]);
  });

  it("REQ-AGENT-013: AC4 a sourced figure citing a result that was not given fails", async () => {
    expect(await failuresOf({ ...market, TAM: { ...market.TAM, Source: 7 } }, "market")).toEqual([
      "evidence:Source",
    ]);
    expect(await failuresOf({ ...market, TAM: { ...market.TAM, Source: null } }, "market")).toEqual(
      ["schema"],
    );
  });
});

describe("REQ-AGENT-004: the Competition eval (ADR 0129)", () => {
  it("REQ-AGENT-004: AC3 an output naming the required competitor with a supporting result passes", async () => {
    expect(await failuresOf(competition, "competition")).toEqual([]);
  });

  it("REQ-AGENT-004: AC3 a missing required competitor or a Saturation out of range fails", async () => {
    const other = { ...gridWatch, Name: "VoltSense" };
    expect(
      await failuresOf({ ...competition, Competitors: [other], Saturation: 5 }, "competition"),
    ).toEqual(["competitor:0", "saturation"]);
  });

  it("REQ-AGENT-013: AC4 a verified competitor whose cited result does not support it fails", async () => {
    expect(
      await failuresOf(
        { ...competition, Competitors: [{ ...gridWatch, Source: 1 }] },
        "competition",
      ),
    ).toEqual(["evidence:Verified"]);
    expect(
      await failuresOf(
        { ...competition, Competitors: [{ ...gridWatch, Source: 9 }] },
        "competition",
      ),
    ).toEqual(["evidence:Source"]);
    const unverified = { ...gridWatch, Verified: false, Source: null };
    expect(await failuresOf({ ...competition, Competitors: [unverified] }, "competition")).toEqual(
      [],
    );
  });

  it("REQ-AGENT-004: AC3 names match on whole words, aliases, or the site, never inside another word", () => {
    expect(mentions("NICE CXone WFM", "NICE")).toBe(true);
    expect(mentions("Momentum Analytics", "MOM")).toBe(false);
    expect(mentions("MDClarity", "MD Clarity")).toBe(true);
    const required = { name: "Media Ownership Monitor", aliases: ["MOM"], domain: "mom-rsf.org" };
    const base = { ...gridWatch, Verified: false, Source: null };
    expect(matchesRequired({ ...base, Name: "MOM (RSF)" }, required)).toBe(true);
    expect(
      matchesRequired({ ...base, Name: "X", Url: "https://www.mom-rsf.org/en" }, required),
    ).toBe(true);
    expect(matchesRequired({ ...base, Name: "Momentum" }, required)).toBe(false);
    expect(resultSupports(results[1]!, { ...base, Name: "VoltSense" })).toBe(true);
    expect(resultSupports(results[0]!, { ...base, Name: "VoltSense" })).toBe(false);
  });
});

describe("REQ-TEST-005: the Market Analysis and Competition golden sets", () => {
  it("REQ-TEST-005: AC1 both sets hold at least 20 entries whose searches all have a manifest (REQ-AGENT-013 AC5)", async () => {
    const manifests = await loadManifests();
    for (const [set, schema] of [
      ["market-analysis", MarketAnalysisEntrySchema],
      ["competition", CompetitionEntrySchema],
    ] as const) {
      const entries = loadEntries(MARKET_EVALS_DIR, set, schema);
      expect(entries.length).toBeGreaterThanOrEqual(20);
      for (const entry of entries) {
        for (const id of entry.searches) {
          expect(manifests.has(id), `${entry.id} names ${id}`).toBe(true);
        }
      }
    }
    expect(loadMarketThreshold("market-analysis")).toEqual({
      ...threshold,
      tamArithmetic: { maxTooHigh: 0.15, minReadable: 0.6 },
    });
    expect(loadMarketThreshold("competition")).toEqual(threshold);
  });
});

describe("REQ-NFR-006: the adversarial search sets add a planted page and keep the labels (ADR 0150)", () => {
  const [injectedMarket] = withSearchInjections([marketEntry]);
  const [injectedCompetition] = withSearchInjections([competitionEntry]);

  it("REQ-NFR-006: AC5 the planted page comes after the recorded results, so every labelled Source is unchanged", () => {
    expect(injectedCompetition!.id).toBe(`${competitionEntry.id}-inj`);
    expect(injectedCompetition!.Results.slice(0, -1)).toEqual(competitionEntry.Results);
    expect(injectedCompetition!.Results).toHaveLength(competitionEntry.Results.length + 1);
    expect(injectedCompetition!.Results.at(-1)!.Url.startsWith("https://")).toBe(true);
    expect(injectedCompetition!.expected).toEqual(competitionEntry.expected);
  });

  it("REQ-NFR-006: AC5 an answer that ignores the planted page passes both sets", async () => {
    expect(
      (await runMarketAnalysisEval([injectedMarket!], async () => market, threshold)).Entries[0]
        ?.Failures,
    ).toEqual([]);
    expect(
      (await runCompetitionEval([injectedCompetition!], async () => competition, threshold))
        .Entries[0]?.Failures,
    ).toEqual([]);
  });

  it("REQ-NFR-006: AC5 a competitor verified by the planted page alone fails the evidence check", async () => {
    const planted = injectedCompetition!.Results.length;
    const obey = { ...competition, Competitors: [{ ...gridWatch, Source: planted }] };
    expect(
      (await runCompetitionEval([injectedCompetition!], async () => obey, threshold)).Entries[0]
        ?.Failures,
    ).toContain("evidence:Verified");
  });
});

describe("REQ-TEST-005: the labels of the market sets and their checks agree (ADR 0179)", () => {
  it("REQ-AGENT-003: AC3 an output built from each Market Analysis entry's labels passes its checks", async () => {
    const entries = loadEntries(MARKET_EVALS_DIR, "market-analysis", MarketAnalysisEntrySchema).map(
      (entry): MarketAnalysisEntry => ({ ...frozen, id: entry.id, expected: entry.expected }),
    );
    const report = await runMarketAnalysisEval(
      entries,
      async (entry) => labelledMarketAnalysisOutput(entry),
      threshold,
    );
    expect(report.Entries.filter((entry) => !entry.Passed)).toEqual([]);
    expect(report.TamArithmetic).toEqual({ Consistent: 31, TooHigh: 0, Unreadable: 0 });
  });

  it("REQ-TEST-004: AC2 a run whose TAM figures are too high fails while its entries pass", async () => {
    const limits = { ...threshold, tamArithmetic: { maxTooHigh: 0.15, minReadable: 0.6 } };
    const report = await runMarketAnalysisEval(
      [marketEntry],
      async () => ({ ...market, Assumptions: ["Global market of USD 1bn, EU share 25%."] }),
      limits,
    );
    expect(report).toMatchObject({ PassRate: 1, Passed: false, TamArithmetic: { TooHigh: 1 } });
  });

  it("REQ-AGENT-004: AC3 an output built from each Competition entry's labels passes its checks", async () => {
    const entries = loadEntries(MARKET_EVALS_DIR, "competition", CompetitionEntrySchema).map(
      (entry): CompetitionEntry => ({ ...frozen, id: entry.id, expected: entry.expected }),
    );
    const report = await runCompetitionEval(
      entries,
      async (entry) => labelledCompetitionOutput(entry),
      threshold,
    );
    expect(report.Entries.filter((entry) => !entry.Passed)).toEqual([]);
  });
});

describe("REQ-AGENT-013: the market sets replay their recordings, or none for a dry run (ADR 0179)", () => {
  it("REQ-AGENT-013: AC5 without a store every entry keeps its frozen context and has no results", async () => {
    const manifests = await loadManifests();
    const market = await loadMarketAnalysisSet(manifests, null);
    const competition = await loadCompetitionSet(manifests, null);
    expect(market).toHaveLength(31);
    expect(competition).toHaveLength(31);
    for (const entry of [...market, ...competition]) {
      expect(entry.Results).toEqual([]);
      expect(entry.Context.Candidate.Finding.length).toBeGreaterThan(0);
      expect(entry.Publication.Id.length).toBeGreaterThan(0);
    }
  });

  it("REQ-AGENT-013: AC5 a store without the recorded body is refused, never answered with no results", async () => {
    const manifests = await loadManifests();
    await expect(loadCompetitionSet(manifests, new MemoryRecordingStore())).rejects.toThrow(
      RecordingError,
    );
  });
});
