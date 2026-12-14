import { deriveCategories, isEstimateBased, type FieldRead } from "./derive.js";
import type { ScoringInput } from "./input.js";
import {
  assertValidModel,
  CATEGORY_KEYS,
  perCategory,
  type CategoryKey,
  type ScoreModelDefinition,
} from "./model.js";
import { readiness, type Readiness } from "./readiness.js";
import { weigh, type Weighted } from "./weigh.js";

/**
 * The scoring engine (REQ-SCORE-001 to REQ-SCORE-005, REQ-SCORE-008): derive the five categories,
 * weigh them, band the result, and explain it, or mark the opportunity incomplete with every
 * category it misses. Plain code; the same input and model always give the same result.
 */

export type ScoreLabel = "estimate-based";

export type CategoryExplanation = {
  /** The category value in points, to two decimals. */
  Value: number;
  Fields: FieldRead[];
};

export type ComputedScore = Weighted & {
  ModelVersion: string;
  /** Category values in points, to two decimals (REQ-SCORE-001 AC4). */
  Categories: Record<CategoryKey, number>;
  Explanation: Record<CategoryKey, CategoryExplanation>;
  Labels: ScoreLabel[];
};

export type MissingCategory = { Category: CategoryKey; Reason: string };

export type ScoringResult =
  | { Complete: true; Score: ComputedScore; Readiness: Readiness }
  | { Complete: false; Missing: MissingCategory[]; Readiness: Readiness };

export function scoreOpportunity(input: ScoringInput, model: ScoreModelDefinition): ScoringResult {
  assertValidModel(model);
  const derived = deriveCategories(input, model);
  const ready = readiness(input);
  const missing: MissingCategory[] = CATEGORY_KEYS.flatMap((key) => {
    const category = derived[key];
    return category.Ok ? [] : [{ Category: key, Reason: category.Reason }];
  });
  if (missing.length > 0) {
    // No default fills a missing category; the opportunity is incomplete (REQ-SCORE-005).
    return { Complete: false, Missing: missing, Readiness: ready };
  }
  const parts = perCategory((key) => {
    const category = derived[key];
    if (!category.Ok) {
      throw new Error(`category ${key} has no value`);
    }
    return category;
  });
  return {
    Complete: true,
    Score: {
      ModelVersion: model.Version,
      ...weigh(
        perCategory((key) => parts[key].Value),
        model,
      ),
      Categories: perCategory((key) => parts[key].Value / 100),
      Explanation: perCategory((key) => ({
        Value: parts[key].Value / 100,
        Fields: parts[key].Fields,
      })),
      Labels: isEstimateBased(input) ? ["estimate-based"] : [],
    },
    Readiness: ready,
  };
}
