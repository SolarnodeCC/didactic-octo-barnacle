import {
  type DecisionFilter,
  type Industry,
  type InputMode,
  type ReadinessView,
  type ReviewState,
  type ScoreCategories,
} from "@roi/models";

/** Words people read for the codes of the data API. */

export const INDUSTRY_LABEL: Readonly<Record<Industry, string>> = {
  automotive: "Automotive",
  "aerospace-defense": "Aerospace and defense",
  "consumer-retail": "Consumer and retail",
  "energy-utilities": "Energy and utilities",
  banking: "Banking",
  insurance: "Insurance",
  "public-sector": "Public sector",
  "life-sciences": "Life sciences",
  other: "Other",
};

/** What extraction read (REQ-DASH-001 AC4). */
export const INPUT_MODE_LABEL: Readonly<Record<InputMode, string>> = {
  abstract: "Read from the abstract only",
  "full-text": "Read from the full text",
};

export const REVIEW_LABEL: Readonly<Record<ReviewState, string>> = {
  unreviewed: "Not reviewed",
  confirmed: "Confirmed",
  disputed: "Disputed",
};

export const DECISION_LABEL: Readonly<Record<DecisionFilter, string>> = {
  undecided: "Undecided",
  pursued: "Pursued",
  parked: "Parked",
  rejected: "Rejected",
};

export type CategoryKey = keyof ScoreCategories;

/** The five categories in the order of the scoring documentation (REQ-SCORE-004). */
export const CATEGORY_KEYS: readonly CategoryKey[] = [
  "ScientificNovelty",
  "MarketPotential",
  "CompetitiveGap",
  "TechnicalFeasibility",
  "StrategicRelevance",
];

export const CATEGORY_LABEL: Readonly<Record<CategoryKey, string>> = {
  ScientificNovelty: "Scientific novelty",
  MarketPotential: "Market potential",
  CompetitiveGap: "Competitive gap",
  TechnicalFeasibility: "Technical feasibility",
  StrategicRelevance: "Strategic relevance",
};

/** The five elements of the evidence levels, in the order of the validation brief (ADR 0040). */
export type EvidenceElement = keyof ReadinessView["Levels"];

export const EVIDENCE_ELEMENTS: readonly EvidenceElement[] = [
  "Problem",
  "Customer",
  "Market",
  "ReasonToWin",
  "WhyNow",
];

export const EVIDENCE_ELEMENT_LABEL: Readonly<Record<EvidenceElement, string>> = {
  Problem: "Problem",
  Customer: "Customer",
  Market: "Market",
  ReasonToWin: "Reason to win",
  WhyNow: "Why now",
};

/** The name of each level, so a level never depends on color (REQ-DASH-016 AC4). */
export const EVIDENCE_LEVEL_LABEL: Readonly<Record<ReadinessView["Levels"]["Problem"], string>> = {
  E0: "Absent",
  E1: "Assumption",
  E2: "Documentary evidence",
  E3: "Validated by a person",
};

/** A date of the API (`YYYY-MM-DD…`) as `14 Dec 2026`, or a dash when there is none. */
/** A date and time in UTC, for the time of a data update or a visit. */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  })} UTC`;
}

export function formatDate(value: string | null): string {
  if (value === null) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** A month `YYYY-MM` as "Oct 2026"; the value is a calendar month, so no time zone applies. */
export function formatMonth(month: string): string {
  const [year = "", number = "1"] = month.split("-");
  const name = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(2000, Number(number) - 1, 1)),
  );
  return `${name} ${year}`;
}
