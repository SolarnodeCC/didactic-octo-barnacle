import { ScoreBandSchema, type ScoreBand } from "@roi/models";
import { z } from "zod";

/**
 * Score calibration (REQ-SCORE-006, ADR 0152). The owner ranks a set of opportunities without
 * seeing their scores (ADR 0072); the report compares that ranking with the scores of one score
 * model version by Spearman's rank correlation, with its 95 % confidence interval, and gives the
 * band distribution of the set.
 */

/** The smallest calibration set the report accepts (REQ-SCORE-006 AC1). */
export const CALIBRATION_MIN_SIZE = 60;

/** The provisional pass threshold on Spearman's rho (REQ-SCORE-006 AC2). */
export const CALIBRATION_MIN_RHO = 0.6;

/** The two-sided 97.5 % quantile of the standard normal distribution, for a 95 % interval. */
const Z_975 = 1.959963984540054;

/**
 * A calibration set as stored in `packages/scoring/evals/calibration/`: the owner's ranking of
 * opportunities, best first. Rank 1 is the opportunity the owner would pursue first. Equal ranks
 * are allowed for opportunities the owner cannot tell apart.
 */
export const CalibrationSetSchema = z
  .object({
    SetId: z.string().regex(/^cal-[a-z0-9-]+$/),
    RankedBy: z.string().min(1),
    RankedOn: z.iso.date(),
    /** True only when the owner ranked without seeing any score, band, or category value. */
    Blind: z.literal(true),
    Entries: z
      .array(
        z
          .object({
            OpportunityId: z.string().min(1),
            Rank: z.number().int().min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()
  .superRefine((set, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of set.Entries.entries()) {
      if (seen.has(entry.OpportunityId)) {
        ctx.addIssue({
          code: "custom",
          path: ["Entries", index, "OpportunityId"],
          message: `opportunity ${entry.OpportunityId} is ranked twice`,
        });
      }
      seen.add(entry.OpportunityId);
      if (entry.Rank > set.Entries.length) {
        ctx.addIssue({
          code: "custom",
          path: ["Entries", index, "Rank"],
          message: `rank ${entry.Rank} is above the set size ${set.Entries.length}`,
        });
      }
    }
  });
export type CalibrationSet = z.infer<typeof CalibrationSetSchema>;

/** The stored score of one opportunity under one score model version. */
export type CalibrationScore = {
  OpportunityId: string;
  ModelVersion: string;
  FinalScore: number;
  Band: ScoreBand;
};

/**
 * The ranks of a list of values, 1 for the smallest, with tied values sharing the mean of the
 * ranks they cover (the usual mid-rank rule of Spearman's rho with ties).
 */
export function midRanks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length).fill(0);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && order[end + 1]?.value === order[start]?.value) {
      end += 1;
    }
    const shared = (start + end) / 2 + 1;
    for (let k = start; k <= end; k += 1) {
      const item = order[k];
      if (item !== undefined) {
        ranks[item.index] = shared;
      }
    }
    start = end + 1;
  }
  return ranks;
}

/**
 * Spearman's rank correlation of two paired lists: the Pearson correlation of their mid-ranks,
 * which stays exact with ties. Null when either list has no variation.
 */
export function spearman(xs: readonly number[], ys: readonly number[]): number | null {
  if (xs.length !== ys.length) {
    throw new RangeError(`paired lists differ in length: ${xs.length} and ${ys.length}`);
  }
  const n = xs.length;
  if (n < 2) {
    return null;
  }
  const rx = midRanks(xs);
  const ry = midRanks(ys);
  const mean = (n + 1) / 2;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = (rx[i] ?? mean) - mean;
    const dy = (ry[i] ?? mean) - mean;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) {
    return null;
  }
  return sxy / Math.sqrt(sxx * syy);
}

export type Interval = { Lower: number; Upper: number };

/**
 * The 95 % confidence interval of Spearman's rho by the Fisher transform, with the standard error
 * of Bonett and Wright (2000), sqrt((1 + rho^2 / 2) / (n - 3)), which holds the stated coverage for
 * Spearman's rho better than the Pearson error 1 / sqrt(n - 3). Needs n of at least 4.
 */
export function spearmanInterval(rho: number, n: number): Interval {
  if (!Number.isInteger(n) || n < 4) {
    throw new RangeError(`the interval needs at least 4 pairs, not ${n}`);
  }
  if (!(rho >= -1 && rho <= 1)) {
    throw new RangeError(`rho is between -1 and 1, not ${rho}`);
  }
  // atanh is infinite at |rho| = 1; clamp just inside so the interval collapses onto the bound.
  const clamped = Math.max(-1 + 1e-12, Math.min(1 - 1e-12, rho));
  const z = Math.atanh(clamped);
  const se = Math.sqrt((1 + (rho * rho) / 2) / (n - 3));
  return { Lower: Math.tanh(z - Z_975 * se), Upper: Math.tanh(z + Z_975 * se) };
}

export type BandDistribution = Record<ScoreBand, number>;

/** The number of scores in each band, all four bands present (REQ-SCORE-006 AC3). */
export function bandDistribution(
  scores: readonly Pick<CalibrationScore, "Band">[],
): BandDistribution {
  const counts: BandDistribution = { Low: 0, Medium: 0, High: 0, Exceptional: 0 };
  for (const score of scores) {
    counts[score.Band] += 1;
  }
  return counts;
}

export type CalibrationReport = {
  SetId: string;
  ModelVersion: string;
  /** The entries of the set that have a score under this model version. */
  N: number;
  /** Ranked entries without a complete score under this model version; they are left out. */
  Unscored: string[];
  /** Null when the scores or the ranking have no variation. */
  Rho: number | null;
  /** Null when Rho is null. */
  Interval: Interval | null;
  BandDistribution: BandDistribution;
  /** Why the report cannot pass, empty when it passes. */
  Failures: string[];
  Passes: boolean;
};

/**
 * Compares the owner's ranking with the scores of one model version. Spearman's rho is taken
 * between the final score and the reversed rank, so that agreement is positive: rank 1 (best)
 * pairs with the highest score. Scores of other model versions are ignored.
 */
export function calibrationReport(
  set: CalibrationSet,
  scores: readonly CalibrationScore[],
  modelVersion: string,
  options: { minSize?: number; minRho?: number } = {},
): CalibrationReport {
  const minSize = options.minSize ?? CALIBRATION_MIN_SIZE;
  const minRho = options.minRho ?? CALIBRATION_MIN_RHO;
  const byId = new Map<string, CalibrationScore>();
  for (const score of scores) {
    if (score.ModelVersion !== modelVersion) {
      continue;
    }
    ScoreBandSchema.parse(score.Band);
    if (byId.has(score.OpportunityId)) {
      throw new RangeError(
        `opportunity ${score.OpportunityId} has two scores under model ${modelVersion}`,
      );
    }
    byId.set(score.OpportunityId, score);
  }

  const paired: { rank: number; score: CalibrationScore }[] = [];
  const unscored: string[] = [];
  for (const entry of set.Entries) {
    const score = byId.get(entry.OpportunityId);
    if (score === undefined) {
      unscored.push(entry.OpportunityId);
    } else {
      paired.push({ rank: entry.Rank, score });
    }
  }

  const n = paired.length;
  const rho = spearman(
    paired.map((pair) => pair.score.FinalScore),
    paired.map((pair) => -pair.rank),
  );
  const interval = rho === null || n < 4 ? null : spearmanInterval(rho, n);

  const failures: string[] = [];
  if (n < minSize) {
    failures.push(`${n} scored opportunities, fewer than the ${minSize} the set needs`);
  }
  if (rho === null) {
    failures.push("the scores or the ranking have no variation, so rho is undefined");
  } else if (rho < minRho) {
    failures.push(`Spearman's rho ${rho.toFixed(3)} is below ${minRho}`);
  }

  return {
    SetId: set.SetId,
    ModelVersion: modelVersion,
    N: n,
    Unscored: unscored,
    Rho: rho,
    Interval: interval,
    BandDistribution: bandDistribution(paired.map((pair) => pair.score)),
    Failures: failures,
    Passes: failures.length === 0,
  };
}
