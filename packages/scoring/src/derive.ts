import {
  CompetitionOutputSchema,
  MarketAnalysisOutputSchema,
  ProblemDiscoveryOutputSchema,
  RelevanceModelOutputSchema,
  ResearchAnalystOutputSchema,
  strategicRelevanceScore,
  type AgentStepName,
  type Evidence,
  type MarketAnalysisOutput,
} from "@roi/models";

import { evidenceFor, type ScoringInput } from "./input.js";
import type { CategoryKey, ScoreModelDefinition } from "./model.js";
import { toHundredths, type Hundredths } from "./weigh.js";

/**
 * Category derivation of score model version 1 (REQ-SCORE-003, ADR 0005, ADR 0151): plain code
 * over typed agent fields, no model call. Each category is derived on its own, so an incomplete
 * opportunity names every category it misses (REQ-SCORE-005 AC1).
 */

/** One agent field a category read, with its value and evidence (REQ-SCORE-004 AC1). */
export type FieldRead = {
  Step: AgentStepName;
  Field: string;
  Value: unknown;
  Evidence: Evidence[];
};

export type CategoryDerivation =
  { Ok: true; Value: Hundredths; Fields: FieldRead[] } | { Ok: false; Reason: string };

/** `lin(x, a, b)` of ADR 0005: x mapped linearly from a..b to 0..100 and clamped. */
export function lin(x: number, a: number, b: number): number {
  return Math.min(100, Math.max(0, ((x - a) / (b - a)) * 100));
}

function read(input: ScoringInput, step: AgentStepName, field: string, value: unknown): FieldRead {
  return { Step: step, Field: field, Value: value, Evidence: evidenceFor(input, step, field) };
}

function missing(step: AgentStepName): CategoryDerivation {
  return { Ok: false, Reason: `the ${step} output is missing or does not match its contract` };
}

/**
 * The geometric mean of the SAM range in EUR, or null when it cannot be scored: an amount of zero
 * or less, or a currency without a rate in the model (ADR 0005, REQ-SCORE-005 AC1).
 */
export function samInEur(
  sam: MarketAnalysisOutput["SAM"],
  rates: Readonly<Record<string, number>>,
): number | null {
  const rate = rates[sam.Low.Currency];
  if (rate === undefined || sam.Low.Amount <= 0 || sam.High.Amount <= 0) {
    return null;
  }
  return Math.sqrt(sam.Low.Amount * rate * (sam.High.Amount * rate));
}

function scientificNovelty(input: ScoringInput): CategoryDerivation {
  const research = ResearchAnalystOutputSchema.safeParse(input.Outputs.research_analyst);
  if (!research.success) {
    return missing("research_analyst");
  }
  return {
    Ok: true,
    Value: research.data.Novelty * 100,
    Fields: [read(input, "research_analyst", "Novelty", research.data.Novelty)],
  };
}

function marketPotential(input: ScoringInput, model: ScoreModelDefinition): CategoryDerivation {
  const market = MarketAnalysisOutputSchema.safeParse(input.Outputs.market_analysis);
  if (!market.success) {
    return missing("market_analysis");
  }
  const problem = ProblemDiscoveryOutputSchema.safeParse(input.Outputs.problem_discovery);
  if (!problem.success) {
    return missing("problem_discovery");
  }
  const sam = samInEur(market.data.SAM, model.CurrencyRates);
  if (sam === null) {
    return {
      Ok: false,
      Reason: `the SAM cannot be converted to a positive amount in EUR (${market.data.SAM.Low.Currency})`,
    };
  }
  const points =
    0.6 * lin(Math.log10(sam), 6, 10) +
    0.2 * lin(market.data.GrowthRate.CagrPercent, 0, 30) +
    0.2 * lin(problem.data.PainLevel, 1, 5);
  return {
    Ok: true,
    Value: toHundredths(points),
    Fields: [
      read(input, "market_analysis", "SAM", market.data.SAM),
      read(input, "market_analysis", "GrowthRate", market.data.GrowthRate),
      read(input, "problem_discovery", "PainLevel", problem.data.PainLevel),
    ],
  };
}

function competitiveGap(input: ScoringInput): CategoryDerivation {
  const competition = CompetitionOutputSchema.safeParse(input.Outputs.competition);
  if (!competition.success) {
    return missing("competition");
  }
  const { Saturation, GapStrength } = competition.data;
  return {
    Ok: true,
    Value: toHundredths(0.5 * lin(6 - Saturation, 1, 5) + 0.5 * lin(GapStrength, 1, 5)),
    Fields: [
      read(input, "competition", "Saturation", Saturation),
      read(input, "competition", "GapStrength", GapStrength),
      read(input, "competition", "Competitors", competition.data.Competitors),
      read(input, "competition", "Gap", competition.data.Gap),
    ],
  };
}

function technicalFeasibility(input: ScoringInput): CategoryDerivation {
  const relevance = RelevanceModelOutputSchema.safeParse(input.Outputs.relevance);
  if (!relevance.success) {
    return missing("relevance");
  }
  return {
    Ok: true,
    Value: relevance.data.TechnicalFeasibility * 100,
    Fields: [read(input, "relevance", "TechnicalFeasibility", relevance.data.TechnicalFeasibility)],
  };
}

function strategicRelevance(input: ScoringInput): CategoryDerivation {
  const relevance = RelevanceModelOutputSchema.safeParse(input.Outputs.relevance);
  if (!relevance.success) {
    return missing("relevance");
  }
  return {
    Ok: true,
    Value: strategicRelevanceScore(relevance.data) * 100,
    Fields: [
      read(input, "relevance", "IndustryFit", relevance.data.IndustryFit),
      read(input, "relevance", "FocusMatch", relevance.data.FocusMatch),
    ],
  };
}

/** Every category of score model version 1, each derived or with the reason it is missing. */
export function deriveCategories(
  input: ScoringInput,
  model: ScoreModelDefinition,
): Record<CategoryKey, CategoryDerivation> {
  // In the order of scoring.md, which the explanation keeps.
  return {
    ScientificNovelty: scientificNovelty(input),
    MarketPotential: marketPotential(input, model),
    CompetitiveGap: competitiveGap(input),
    TechnicalFeasibility: technicalFeasibility(input),
    StrategicRelevance: strategicRelevance(input),
  };
}

/**
 * The score is `estimate-based` while a market figure it used, the SAM or the growth rate, has
 * `Basis: estimated` (ADR 0005, REQ-SCORE-004 AC3).
 */
export function isEstimateBased(input: ScoringInput): boolean {
  const market = MarketAnalysisOutputSchema.safeParse(input.Outputs.market_analysis);
  return (
    market.success &&
    (market.data.SAM.Basis === "estimated" || market.data.GrowthRate.Basis === "estimated")
  );
}
