import { describe, expect, it } from "vitest";

import {
  bandDistribution,
  CALIBRATION_MIN_SIZE,
  CalibrationSetSchema,
  calibrationReport,
  midRanks,
  spearman,
  spearmanInterval,
  type CalibrationScore,
  type CalibrationSet,
} from "./calibration.js";
import { bandOf } from "./weigh.js";

/** A set of n opportunities ranked 1..n, best first. */
function rankedSet(n: number): CalibrationSet {
  return CalibrationSetSchema.parse({
    SetId: "cal-test",
    RankedBy: "@SolarnodeCC",
    RankedOn: "2026-12-14",
    Blind: true,
    Entries: Array.from({ length: n }, (_, i) => ({ OpportunityId: `opp_${i + 1}`, Rank: i + 1 })),
  });
}

function scored(id: string, finalScore: number, modelVersion = "v1"): CalibrationScore {
  return {
    OpportunityId: id,
    ModelVersion: modelVersion,
    FinalScore: finalScore,
    Band: bandOf(finalScore),
  };
}

describe("REQ-SCORE-006: Spearman's rank correlation", () => {
  it("REQ-SCORE-006: AC2 matches the classic formula when there are no ties", () => {
    const x = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const y = [1, 3, 2, 5, 4, 7, 6, 9, 8, 10];
    // 1 - 6 * sum(d^2) / (n (n^2 - 1)) = 1 - 6 * 8 / 990
    expect(spearman(x, y)).toBeCloseTo(1 - 48 / 990, 12);
  });

  it("REQ-SCORE-006: AC2 gives tied values their mid-rank", () => {
    expect(midRanks([1, 2, 2, 3, 4, 4, 4, 5])).toEqual([1, 2.5, 2.5, 4, 6, 6, 6, 8]);
    expect(spearman([1, 2, 2, 3, 4, 4, 4, 5], [2, 1, 3, 3, 5, 4, 6, 6])).toBeCloseTo(
      0.9007775105401477,
      12,
    );
  });

  it("REQ-SCORE-006: AC2 is 1 and -1 for the same and the reversed order", () => {
    expect(spearman([1, 2, 3, 4], [5, 6, 7, 8])).toBeCloseTo(1, 12);
    expect(spearman([1, 2, 3, 4], [8, 7, 6, 5])).toBeCloseTo(-1, 12);
  });

  it("REQ-SCORE-006: AC2 is undefined without variation and refuses unpaired lists", () => {
    expect(spearman([3, 3, 3], [1, 2, 3])).toBeNull();
    expect(spearman([1], [1])).toBeNull();
    expect(() => spearman([1, 2], [1])).toThrow(RangeError);
  });
});

describe("REQ-SCORE-006: the 95 % confidence interval", () => {
  it("REQ-SCORE-006: AC2 uses the Fisher transform with the Bonett-Wright error", () => {
    const interval = spearmanInterval(0.7, 60);
    expect(interval.Lower).toBeCloseTo(0.5209450910775242, 10);
    expect(interval.Upper).toBeCloseTo(0.8200483501639351, 10);
  });

  it("REQ-SCORE-006: AC2 narrows as the set grows and stays inside -1 to 1", () => {
    const small = spearmanInterval(0.6, 20);
    const large = spearmanInterval(0.6, 200);
    expect(large.Upper - large.Lower).toBeLessThan(small.Upper - small.Lower);
    const perfect = spearmanInterval(1, 60);
    expect(perfect.Lower).toBeLessThanOrEqual(1);
    expect(perfect.Upper).toBeLessThanOrEqual(1);
  });

  it("REQ-SCORE-006: AC2 refuses fewer than four pairs and a rho outside -1 to 1", () => {
    expect(() => spearmanInterval(0.5, 3)).toThrow(RangeError);
    expect(() => spearmanInterval(1.2, 60)).toThrow(RangeError);
  });
});

describe("REQ-SCORE-006: the calibration set", () => {
  it("REQ-SCORE-006: AC1 stores the owner's blind ranking", () => {
    expect(rankedSet(3).Entries).toHaveLength(3);
  });

  it("REQ-SCORE-006: AC1 refuses a ranking made with the scores in view", () => {
    const result = CalibrationSetSchema.safeParse({ ...rankedSet(3), Blind: false });
    expect(result.success).toBe(false);
  });

  it("REQ-SCORE-006: AC1 refuses an opportunity ranked twice and a rank above the set size", () => {
    const twice = CalibrationSetSchema.safeParse({
      ...rankedSet(2),
      Entries: [
        { OpportunityId: "opp_1", Rank: 1 },
        { OpportunityId: "opp_1", Rank: 2 },
      ],
    });
    expect(twice.success).toBe(false);
    const above = CalibrationSetSchema.safeParse({
      ...rankedSet(2),
      Entries: [
        { OpportunityId: "opp_1", Rank: 1 },
        { OpportunityId: "opp_2", Rank: 3 },
      ],
    });
    expect(above.success).toBe(false);
  });
});

describe("REQ-SCORE-006: the calibration report", () => {
  it("REQ-SCORE-006: AC2 passes when the scores follow the owner's ranking", () => {
    const set = rankedSet(CALIBRATION_MIN_SIZE);
    // Rank 1 is best, so it gets the highest score; neighbours are swapped in pairs as noise.
    const scores = set.Entries.map((entry) => {
      const swapped = entry.Rank % 2 === 0 ? entry.Rank - 1 : entry.Rank + 1;
      return scored(entry.OpportunityId, Math.max(0, 100 - Math.min(swapped, 60)));
    });
    const report = calibrationReport(set, scores, "v1");
    expect(report.N).toBe(60);
    expect(report.Rho).toBeGreaterThan(0.99);
    expect(report.Interval?.Lower).toBeGreaterThan(0.6);
    expect(report.Failures).toEqual([]);
    expect(report.Passes).toBe(true);
  });

  it("REQ-SCORE-006: AC2 fails below the threshold and names why", () => {
    const set = rankedSet(CALIBRATION_MIN_SIZE);
    // Scores run against the ranking: the owner's best gets the lowest score.
    const scores = set.Entries.map((entry) => scored(entry.OpportunityId, 30 + (entry.Rank % 61)));
    const report = calibrationReport(set, scores, "v1");
    expect(report.Rho).toBeLessThan(0);
    expect(report.Passes).toBe(false);
    expect(report.Failures[0]).toMatch(/below 0.6/);
  });

  it("REQ-SCORE-006: AC1 fails a set with fewer than 60 scored opportunities and lists the unscored ones", () => {
    const set = rankedSet(CALIBRATION_MIN_SIZE);
    const scores = set.Entries.slice(0, 50).map((entry) =>
      scored(entry.OpportunityId, 100 - entry.Rank),
    );
    const report = calibrationReport(set, scores, "v1");
    expect(report.N).toBe(50);
    expect(report.Unscored).toHaveLength(10);
    expect(report.Unscored[0]).toBe("opp_51");
    expect(report.Passes).toBe(false);
    expect(report.Failures[0]).toMatch(/fewer than the 60/);
  });

  it("REQ-SCORE-006: AC2 compares one score model version and ignores the others", () => {
    const set = rankedSet(4);
    const scores = [
      ...set.Entries.map((entry) => scored(entry.OpportunityId, 100 - entry.Rank * 10)),
      ...set.Entries.map((entry) => scored(entry.OpportunityId, entry.Rank * 10, "v2")),
    ];
    expect(calibrationReport(set, scores, "v1", { minSize: 4 }).Rho).toBeCloseTo(1, 12);
    expect(calibrationReport(set, scores, "v2", { minSize: 4 }).Rho).toBeCloseTo(-1, 12);
    expect(() =>
      calibrationReport(set, [...scores, scored("opp_1", 50)], "v1", { minSize: 4 }),
    ).toThrow(/two scores/);
  });

  it("REQ-SCORE-006: AC2 fails when every score is the same", () => {
    const set = rankedSet(5);
    const report = calibrationReport(
      set,
      set.Entries.map((entry) => scored(entry.OpportunityId, 55)),
      "v1",
      { minSize: 5 },
    );
    expect(report.Rho).toBeNull();
    expect(report.Interval).toBeNull();
    expect(report.Failures).toEqual([
      "the scores or the ranking have no variation, so rho is undefined",
    ]);
  });

  it("REQ-SCORE-006: AC3 reports the band distribution of the scored set", () => {
    expect(
      bandDistribution([scored("a", 10), scored("b", 45), scored("c", 69), scored("d", 95)]),
    ).toEqual({
      Low: 1,
      Medium: 2,
      High: 0,
      Exceptional: 1,
    });
    const set = rankedSet(4);
    const report = calibrationReport(
      set,
      set.Entries.map((entry) => scored(entry.OpportunityId, 100 - entry.Rank * 20)),
      "v1",
      { minSize: 4 },
    );
    expect(report.BandDistribution).toEqual({ Low: 1, Medium: 2, High: 1, Exceptional: 0 });
  });
});
