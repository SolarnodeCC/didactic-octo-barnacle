import type { ScoreBand } from "@roi/models";

import { CATEGORY_KEYS, type CategoryKey, type ScoreModelDefinition } from "./model.js";

/**
 * The weighted sum and band of a score (REQ-SCORE-001, REQ-SCORE-002, ADR 0005). Category
 * values are held in hundredths of a point, so the sum is exact in integers: hundredths times
 * whole-percent weights give ten-thousandths of a point, and rounding half up is a floor.
 */

/** A category value in hundredths of a point, 0 to 10,000 (a value of 61.25 is 6125). */
export type Hundredths = number;

export type Weighted = {
  /** The exact weighted sum in points, before rounding. */
  WeightedSum: number;
  /** The weighted sum rounded half up: 69.5 becomes 70. */
  FinalScore: number;
  Band: ScoreBand;
};

/** A value in points rounded half up to hundredths, as an integer. */
export function toHundredths(points: number): Hundredths {
  // The 1e-9 absorbs binary noise such as 61.245 being stored as 61.244999..., so a value that
  // is a half in decimal rounds up as written.
  return Math.floor(points * 100 + 0.5 + 1e-9);
}

/**
 * The band of a rounded score: 0-39 Low, 40-69 Medium, 70-89 High, 90-100 Exceptional. A score
 * that is not a whole number from 0 to 100 is rejected (REQ-SCORE-002 AC3).
 */
export function bandOf(score: number): ScoreBand {
  if (!Number.isInteger(score) || score < 0 || score > 100) {
    throw new RangeError(`a score is a whole number from 0 to 100, not ${score}`);
  }
  if (score >= 90) {
    return "Exceptional";
  }
  if (score >= 70) {
    return "High";
  }
  if (score >= 40) {
    return "Medium";
  }
  return "Low";
}

/** The weighted sum of five categories in hundredths, with the model's weights. */
export function weigh(
  categories: Readonly<Record<CategoryKey, Hundredths>>,
  model: Pick<ScoreModelDefinition, "Weights">,
): Weighted {
  let total = 0;
  for (const key of CATEGORY_KEYS) {
    const value = categories[key];
    if (!Number.isInteger(value) || value < 0 || value > 10_000) {
      throw new RangeError(`category ${key} is not 0 to 100 in hundredths: ${value}`);
    }
    total += value * model.Weights[key];
  }
  const finalScore = Math.floor((total + 5_000) / 10_000);
  return { WeightedSum: total / 10_000, FinalScore: finalScore, Band: bandOf(finalScore) };
}
