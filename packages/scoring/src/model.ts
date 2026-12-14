/**
 * Score model definitions (scoring.md, REQ-SCORE-001, REQ-SCORE-003, ADR 0005, ADR 0151). A
 * score model is the weights together with the derivation rules and their currency table;
 * changing any of them creates a new version, and stored scores keep the version they used.
 */

/** The five categories of scoring.md, in the order they are shown. */
export const CATEGORY_KEYS = [
  "ScientificNovelty",
  "MarketPotential",
  "CompetitiveGap",
  "TechnicalFeasibility",
  "StrategicRelevance",
] as const;
export type CategoryKey = (typeof CATEGORY_KEYS)[number];

export type ScoreModelDefinition = {
  /** `score_model.version`. */
  Version: string;
  /** Whole percentages per category that sum to 100. */
  Weights: Readonly<Record<CategoryKey, number>>;
  /** The derivation rules the categories follow, `score_model.derivation_rule_version`. */
  DerivationRuleVersion: string;
  /** EUR per unit of each currency a SAM may use; a currency without a rate cannot be scored. */
  CurrencyRates: Readonly<Record<string, number>>;
};

/**
 * Score model version 1: the weights of scoring.md and the derivation rules of ADR 0005, with
 * the currency table of ADR 0151. The USD rate follows the Market Analysis prompt (about 1.1 USD
 * per EUR).
 */
export const SCORE_MODEL_V1: ScoreModelDefinition = {
  Version: "v1",
  Weights: {
    ScientificNovelty: 20,
    MarketPotential: 25,
    CompetitiveGap: 20,
    TechnicalFeasibility: 15,
    StrategicRelevance: 20,
  },
  DerivationRuleVersion: "adr-0005-v1",
  CurrencyRates: { EUR: 1, USD: 0.91 },
};

/**
 * Throws when a model cannot be used: a weight that is not a whole percentage from 0 to 100, a
 * category without a weight, weights that do not sum to 100, or a rate that is not positive
 * (REQ-SCORE-001 AC1).
 */
export function assertValidModel(model: ScoreModelDefinition): void {
  let sum = 0;
  for (const key of CATEGORY_KEYS) {
    const weight = model.Weights[key];
    if (!Number.isInteger(weight) || weight < 0 || weight > 100) {
      throw new RangeError(`score model ${model.Version}: weight of ${key} is not 0 to 100`);
    }
    sum += weight;
  }
  if (sum !== 100) {
    throw new RangeError(`score model ${model.Version}: the weights sum to ${sum}, not 100`);
  }
  for (const [currency, rate] of Object.entries(model.CurrencyRates)) {
    if (!(Number.isFinite(rate) && rate > 0)) {
      throw new RangeError(`score model ${model.Version}: the rate of ${currency} is not positive`);
    }
  }
}

/** A record with one value per category, in the order of scoring.md. */
export function perCategory<T>(value: (key: CategoryKey) => T): Record<CategoryKey, T> {
  return {
    ScientificNovelty: value("ScientificNovelty"),
    MarketPotential: value("MarketPotential"),
    CompetitiveGap: value("CompetitiveGap"),
    TechnicalFeasibility: value("TechnicalFeasibility"),
    StrategicRelevance: value("StrategicRelevance"),
  };
}
