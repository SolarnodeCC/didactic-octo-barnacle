import { CompetitionOutputSchema, MarketAnalysisOutputSchema } from "@roi/models";

import { evidenceFor, type ScoringInput } from "./input.js";

/**
 * Evidence levels and the readiness label (REQ-SCORE-008, ADR 0040, ADR 0151, and
 * evidence-and-readiness.md). Plain code derives them from the stored candidate, agent outputs,
 * and evidence. They sit next to the score and never change it, its band, or a ranking.
 */

export const EVIDENCE_ELEMENTS = [
  "Problem",
  "Customer",
  "Market",
  "ReasonToWin",
  "WhyNow",
] as const;
export type EvidenceElement = (typeof EVIDENCE_ELEMENTS)[number];

/** E0 absent, E1 assumption, E2 documentary evidence, E3 validated by a person. */
export type EvidenceLevel = "E0" | "E1" | "E2" | "E3";

export type ReadinessLabel = "unproven" | "assumed" | "documented" | "validated";

export type Readiness = {
  Levels: Record<EvidenceElement, EvidenceLevel>;
  Label: ReadinessLabel;
};

/** The four elements the label reads; why now has its own level only. */
const LABEL_ELEMENTS = ["Problem", "Customer", "Market", "ReasonToWin"] as const;

const RANK: Record<EvidenceLevel, number> = { E0: 0, E1: 1, E2: 2, E3: 3 };

function hasExternalUrl(
  input: ScoringInput,
  step: "market_analysis" | "competition",
  field: string,
) {
  return evidenceFor(input, step, field).some((item) => item.Kind === "external-url");
}

/**
 * Market: E0 without a valid Market Analysis output; E2 when the SAM and the growth rate, the
 * figures the score reads, are both `sourced` and each has `external-url` evidence; E1 otherwise.
 * So the market is E2 exactly when the score is not `estimate-based` and its sources are stored.
 */
function marketLevel(input: ScoringInput): EvidenceLevel {
  const market = MarketAnalysisOutputSchema.safeParse(input.Outputs.market_analysis);
  if (!market.success) {
    return "E0";
  }
  const documented =
    market.data.SAM.Basis === "sourced" &&
    market.data.GrowthRate.Basis === "sourced" &&
    hasExternalUrl(input, "market_analysis", "SAM") &&
    hasExternalUrl(input, "market_analysis", "GrowthRate");
  return documented ? "E2" : "E1";
}

/**
 * Reason to win: E0 without a valid Competition output; E2 when at least one competitor is
 * `Verified` with `external-url` evidence, so the differentiation is set against a documented
 * competitor; E1 otherwise.
 */
function reasonToWinLevel(input: ScoringInput): EvidenceLevel {
  const competition = CompetitionOutputSchema.safeParse(input.Outputs.competition);
  if (!competition.success) {
    return "E0";
  }
  const documented = competition.data.Competitors.some(
    (competitor, index) =>
      competitor.Verified && hasExternalUrl(input, "competition", `Competitors.${index}`),
  );
  return documented ? "E2" : "E1";
}

/**
 * The level of each element from the pipeline's output. The pipeline never sets E3. Problem and
 * customer rest on the candidate's `EvidenceQuote` and `CustomerQuote`, which extraction keeps
 * only when they are verbatim in the publication (REQ-PROC-006), so they are E2 when a candidate
 * exists. Why now is E0 when `WhyNow` is empty and E2 with its verified `WhyNowQuote`
 * (REQ-PROC-009).
 */
export function evidenceLevels(input: ScoringInput): Record<EvidenceElement, EvidenceLevel> {
  const candidate = input.Candidate;
  return {
    Problem: candidate === null ? "E0" : "E2",
    Customer: candidate === null ? "E0" : "E2",
    Market: marketLevel(input),
    ReasonToWin: reasonToWinLevel(input),
    WhyNow: candidate === null || candidate.WhyNow === null ? "E0" : "E2",
  };
}

/**
 * The label of evidence-and-readiness.md: `unproven` when one of problem, customer, market, or
 * reason to win is E0; otherwise `assumed` when one of them is E1; `validated` when all four are
 * E3; otherwise `documented`. Why now never changes it.
 */
export function readinessLabel(
  levels: Readonly<Record<EvidenceElement, EvidenceLevel>>,
): ReadinessLabel {
  const ranks = LABEL_ELEMENTS.map((element) => RANK[levels[element]]);
  if (ranks.some((rank) => rank === 0)) {
    return "unproven";
  }
  if (ranks.some((rank) => rank === 1)) {
    return "assumed";
  }
  if (ranks.every((rank) => rank === 3)) {
    return "validated";
  }
  return "documented";
}

export function readiness(input: ScoringInput): Readiness {
  const levels = evidenceLevels(input);
  return { Levels: levels, Label: readinessLabel(levels) };
}
