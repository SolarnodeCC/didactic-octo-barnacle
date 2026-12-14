import type { AgentStepName, Evidence, ExtractionCandidate, MarketFigure } from "@roi/models";

import type { ScoringInput } from "../input.js";

/**
 * Fixed agent outputs for the unit tests: the agent sections of
 * `docs/kt/examples/context-switching-opportunity.yaml`, which the thin slice scores 71.
 */

const at = "2026-10-01T12:00:00Z";

export function evidence(
  field: string,
  kind: Evidence["Kind"],
  extra: Partial<Evidence> = {},
): Evidence {
  return {
    Field: field,
    Kind: kind,
    Quote:
      kind === "publication-quote"
        ? "Frequent switching between tasks reduced sustained focus."
        : null,
    PublicationId: kind === "publication-quote" ? "pub-example-0001" : null,
    Url: kind === "external-url" ? "https://example.org/report" : null,
    Note: kind === "none-found" ? "Nothing was found." : null,
    RetrievedAt: at,
    ...extra,
  };
}

export const CANDIDATE: ExtractionCandidate = {
  Finding: "Task switching patterns predict lost output over months.",
  EvidenceQuote: "Frequent switching between tasks reduced sustained focus.",
  Customer: "Heads of employee experience in the public sector",
  CustomerQuote: "Public agencies reported the largest losses.",
  WhyNow: null,
  WhyNowQuote: null,
  CurrentAlternative: null,
  AlternativeQuote: null,
};

const eur = (amount: number) => ({ Amount: amount, Currency: "EUR" });

/** The Relevance `IndustryFit` of the example: public sector fits best. */
export const INDUSTRY_FIT = {
  automotive: 40,
  "aerospace-defense": 35,
  "consumer-retail": 45,
  "energy-utilities": 40,
  banking: 50,
  insurance: 45,
  "public-sector": 80,
  "life-sciences": 30,
};

/** A SAM range in one currency, estimated. */
export function samFigure(low: number, high: number, currency = "EUR"): MarketFigure {
  return {
    Low: { Amount: low, Currency: currency },
    High: { Amount: high, Currency: currency },
    Year: 2026,
    Geography: "EU",
    Basis: "estimated",
  };
}

/** The input with some fields of one agent output replaced. */
export function patchOutput(
  input: ScoringInput,
  step: AgentStepName,
  fields: Record<string, unknown>,
): ScoringInput {
  input.Outputs[step] = Object.assign({}, input.Outputs[step], fields);
  return input;
}

export type ExampleOptions = {
  /** The SAM and growth rate are `sourced`, with `external-url` evidence. */
  SourcedMarket?: boolean;
  /** The second competitor is `Verified`, with `external-url` evidence. */
  VerifiedCompetitor?: boolean;
};

export function exampleInput(options: ExampleOptions = {}): ScoringInput {
  const marketBasis = options.SourcedMarket ? "sourced" : "estimated";
  const sourced = (source: number) => (options.SourcedMarket ? { Source: source } : {});
  return {
    Candidate: { ...CANDIDATE },
    Outputs: {
      research_analyst: {
        Novelty: 60,
        NoveltyRationale: "Links switching patterns to output over months.",
        RelatedPublicationIds: ["pub-example-0102"],
        Maturity: "field-tested",
        Industry: ["public-sector"],
        Technology: ["activity sensing"],
        Confidence: 0.6,
        Notes: null,
      },
      problem_discovery: {
        Problem: "Knowledge workers lose focus when they switch between tasks.",
        Customer: {
          Segment: "Public sector organizations",
          Role: "Head of employee experience",
          Industry: "public-sector",
        },
        PainLevel: 4,
        PainRationale: "Lost focus time costs measurable output.",
        Confidence: 0.6,
        Notes: null,
      },
      market_analysis: {
        TAM: {
          Low: eur(8e9),
          High: eur(12e9),
          Year: 2026,
          Geography: "global",
          Basis: "estimated",
        },
        SAM: {
          Low: eur(2e9),
          High: eur(4e9),
          Year: 2026,
          Geography: "EU",
          Basis: marketBasis,
          ...sourced(1),
        },
        GrowthRate: { CagrPercent: 14, Period: "2026-2031", Basis: marketBasis, ...sourced(2) },
        Method: "top-down",
        Assumptions: ["Spend per knowledge worker stays stable."],
        Confidence: 0.4,
        Notes: null,
      },
      competition: {
        Competitors: [
          { Name: "Todoist", Kind: "indirect", Description: "Task manager", Verified: false },
          {
            Name: "Motion",
            Kind: "direct",
            Description: "AI calendar",
            ...(options.VerifiedCompetitor ? { Verified: true, Source: 3 } : { Verified: false }),
          },
        ],
        Saturation: 3,
        Gap: "None plan focus blocks from measured switching patterns.",
        GapStrength: 3,
        Differentiation: "Plans focus blocks from measured switching patterns.",
        Confidence: 0.5,
        Notes: null,
      },
      relevance: {
        IndustryFit: { ...INDUSTRY_FIT },
        FocusMatch: {
          automotive: "none",
          "aerospace-defense": "none",
          "consumer-retail": "none",
          "energy-utilities": "none",
          banking: "none",
          insurance: "none",
          "public-sector": "clear",
          "life-sciences": "none",
        },
        TechnicalFeasibility: 80,
        ImplementationEffort: "M",
        Constraints: [],
        Confidence: 0.6,
        Notes: null,
      },
    },
    Evidence: {
      research_analyst: [evidence("NoveltyRationale", "publication-quote")],
      market_analysis: options.SourcedMarket
        ? [evidence("SAM", "external-url"), evidence("GrowthRate", "external-url")]
        : [evidence("TAM", "none-found")],
      competition: options.VerifiedCompetitor
        ? [evidence("Competitors.1", "external-url")]
        : [evidence("Competitors", "none-found")],
    },
  };
}
