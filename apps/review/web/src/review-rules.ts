import type {
  AgentName,
  CandidateCorrection,
  ReviewCandidate,
  ReviewCaseSource,
  ReviewTag,
  TriageSignals,
} from "@roi/models";

/**
 * Review rules the browser needs while you type: the error tags with their keys (REQ-REV-007)
 * and the triage rule for the signal preview (REQ-REV-008). They repeat `@roi/models`, because the
 * browser bundle imports only types from it; review-rules.test.ts keeps them equal.
 */

export type TagOption = { Tag: ReviewTag; Key: string; Label: string };

/** What a tag list belongs to: a step, or the agent that wrote the output (REQ-REV-012). */
export type TagGroup = "triage" | "candidate" | AgentName;

const COMMON_AGENT_OPTIONS: TagOption[] = [
  { Tag: "unsupported-claim", Key: "u", Label: "Claim not supported by the evidence" },
  { Tag: "too-generic", Key: "g", Label: "Too generic" },
];

export const TAG_OPTIONS: Record<TagGroup, TagOption[]> = {
  triage: [
    { Tag: "should-accept", Key: "a", Label: "Should accept" },
    { Tag: "should-reject", Key: "r", Label: "Should reject" },
    { Tag: "wrong-signal", Key: "s", Label: "Wrong signal" },
  ],
  candidate: [
    { Tag: "quote-does-not-support", Key: "q", Label: "Quote doesn't support it" },
    { Tag: "customer-wrong", Key: "c", Label: "Customer wrong or generic" },
    { Tag: "not-a-real-problem", Key: "p", Label: "Not a real problem" },
    { Tag: "duplicate", Key: "d", Label: "Duplicate" },
    { Tag: "overstated", Key: "o", Label: "Overstated" },
    { Tag: "why-now-or-alternative-wrong", Key: "w", Label: "Why-now or alternative wrong" },
  ],
  ResearchAnalyst: [
    { Tag: "wrong-novelty", Key: "n", Label: "Novelty wrong" },
    { Tag: "wrong-maturity", Key: "m", Label: "Maturity wrong" },
    { Tag: "wrong-industry", Key: "i", Label: "Industry wrong" },
    ...COMMON_AGENT_OPTIONS,
  ],
  ProblemDiscovery: [
    { Tag: "wrong-problem", Key: "p", Label: "Problem wrong" },
    { Tag: "wrong-customer", Key: "c", Label: "Customer wrong" },
    { Tag: "wrong-pain-level", Key: "l", Label: "Pain level wrong" },
    ...COMMON_AGENT_OPTIONS,
  ],
  MarketAnalysis: [
    { Tag: "wrong-market", Key: "m", Label: "Wrong market" },
    { Tag: "implausible-figure", Key: "f", Label: "Implausible figure" },
    ...COMMON_AGENT_OPTIONS,
  ],
  Competition: [
    { Tag: "wrong-competitor", Key: "c", Label: "Not a competitor" },
    { Tag: "missing-competitor", Key: "m", Label: "Competitor missing" },
    { Tag: "wrong-gap", Key: "p", Label: "Gap wrong" },
    ...COMMON_AGENT_OPTIONS,
  ],
  Relevance: [
    { Tag: "wrong-industry", Key: "i", Label: "Industry fit wrong" },
    { Tag: "wrong-feasibility", Key: "f", Label: "Feasibility or effort wrong" },
    ...COMMON_AGENT_OPTIONS,
  ],
  StartupGenerator: [
    { Tag: "does-not-fit-problem", Key: "p", Label: "Does not fit the problem" },
    { Tag: "unrealistic-plan", Key: "r", Label: "Unrealistic plan or price" },
    ...COMMON_AGENT_OPTIONS,
  ],
};

/** Why a case was picked, shown after the verdict (REQ-REV-014). */
export const CASE_SOURCE_TEXT: Record<ReviewCaseSource, string> = {
  user: "a user disputed, rejected, or hid the opportunity",
  judge: "the judge called it incorrect",
  check: "a check found it suspect",
  random: "a random pick",
};

export function tagLabel(tag: ReviewTag): string {
  return (
    Object.values(TAG_OPTIONS)
      .flat()
      .find((o) => o.Tag === tag)?.Label ?? tag
  );
}

/** The candidate fields the reviewer can correct, as text; an empty text means none. */
const REQUIRED_FIELDS = ["Finding", "Customer", "EvidenceQuote", "CustomerQuote"] as const;
const OPTIONAL_FIELDS = [
  "WhyNow",
  "WhyNowQuote",
  "CurrentAlternative",
  "AlternativeQuote",
] as const;
const FIELD_NAMES = [...REQUIRED_FIELDS, ...OPTIONAL_FIELDS];
export type CandidateFieldName = (typeof FIELD_NAMES)[number];
export type CandidateFields = Record<CandidateFieldName, string>;

/** The candidate as text fields, with a saved correction applied over it. */
export function candidateFields(
  candidate: ReviewCandidate,
  correction: CandidateCorrection | null = null,
): CandidateFields {
  return Object.fromEntries(
    FIELD_NAMES.map((name) => {
      const corrected = correction?.[name];
      return [name, (corrected === undefined ? candidate[name] : corrected) ?? ""];
    }),
  ) as CandidateFields;
}

/** An edit; clearing a why-now or an alternative clears its quote too. */
export function editField(
  fields: CandidateFields,
  name: CandidateFieldName,
  value: string,
): CandidateFields {
  const next = { ...fields, [name]: value };
  if (value.trim() === "") {
    if (name === "WhyNow") next.WhyNowQuote = "";
    if (name === "CurrentAlternative") next.AlternativeQuote = "";
  }
  return next;
}

/** True while a why-now or an alternative has no quote yet, or the reverse: not ready to save. */
export function incompletePair(fields: CandidateFields): boolean {
  const empty = (name: CandidateFieldName) => fields[name].trim() === "";
  return (
    empty("WhyNow") !== empty("WhyNowQuote") ||
    empty("CurrentAlternative") !== empty("AlternativeQuote")
  );
}

/** Only the changed fields (REQ-REV-008), null for a removed one; null when nothing changed. */
export function candidateCorrection(
  candidate: ReviewCandidate,
  fields: CandidateFields,
): CandidateCorrection | null {
  const correction: CandidateCorrection = {};
  for (const name of REQUIRED_FIELDS) {
    const value = fields[name].trim();
    if (value !== candidate[name]) correction[name] = value;
  }
  for (const name of OPTIONAL_FIELDS) {
    const value = fields[name].trim() || null;
    if (value !== candidate[name]) correction[name] = value;
  }
  return Object.keys(correction).length > 0 ? correction : null;
}

/** `triage.accept_score_cut` (packages/models/src/triage.ts). */
export const ACCEPT_SCORE_CUT = 0.55;

export const SIGNAL_LABELS: [keyof TriageSignals, string][] = [
  ["NamedParty", "Named party"],
  ["StatedHarm", "Stated harm"],
  ["Trigger", "Trigger"],
  ["ExistingAlternative", "Existing alternative"],
  ["Adoptable", "Adoptable"],
];

/** The triage rule: named party and stated harm, and a share of true signals at the cut. */
export function triageOutcome(signals: TriageSignals): { Score: number; Accepted: boolean } {
  const values = SIGNAL_LABELS.map(([key]) => signals[key]);
  const score = values.filter(Boolean).length / values.length;
  return {
    Score: score,
    Accepted: signals.NamedParty && signals.StatedHarm && score >= ACCEPT_SCORE_CUT,
  };
}

export const STRATUM_TEXT: Record<string, string> = {
  "new-prompt": "New prompt version",
  borderline: "Borderline triage (one signal from the cut)",
  "accepted-empty": "Accepted, but no candidates",
  "low-confidence": "Low extraction confidence",
  "model-rejection": "Rejected by the model",
  random: "Random check",
};
