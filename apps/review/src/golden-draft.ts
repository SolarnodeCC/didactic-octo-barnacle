import {
  cleanLatexMarkup,
  decideTriage,
  quoteOccurs,
  type ReviewCandidate,
  type ReviewDetailResponse,
  type TriageSignals,
} from "@roi/models";

/**
 * Draft golden-set entries from a reviewed publication (REQ-REV-011, ADR 0072). The draft uses the
 * corrected values, is checked by the rules of `scripts/check-golden-sets.py` before it is
 * returned, and is added only by a pull request the owner merges: it carries no `confirmedBy`.
 */

export type GoldenDraftFile = { Path: string; Content: string };
export type GoldenDraft =
  { Kind: "draft"; Files: GoldenDraftFile[] } | { Kind: "refused"; Problems: string[] };

/** The candidate fields of an extraction entry, in the order of `agents/extraction/evals`. */
type DraftCandidate = {
  finding: string;
  evidenceQuote: string;
  customer: string;
  customerQuote: string;
  whyNow: string | null;
  whyNowQuote: string | null;
  currentAlternative: string | null;
  alternativeQuote: string | null;
};

const SIGNAL_KEYS = [
  ["NamedParty", "namedParty"],
  ["StatedHarm", "statedHarm"],
  ["Trigger", "trigger"],
  ["ExistingAlternative", "existingAlternative"],
  ["Adoptable", "adoptable"],
] as const;

/** A YAML scalar: a JSON string is a valid double-quoted YAML string. */
function scalar(value: string | boolean | null): string {
  return value === null
    ? "null"
    : typeof value === "boolean"
      ? String(value)
      : JSON.stringify(value);
}

function entryNumber(value: number): string {
  return String(value).padStart(3, "0");
}

/** The signals the reviewer stands behind, or a problem. */
function reviewedSignals(detail: ReviewDetailResponse): TriageSignals | string {
  const current = detail.Triage.Current;
  if (!current) return "the triage decision has no verdict";
  if (current.CorrectedSignals) return current.CorrectedSignals;
  if (current.Verdict === "correct" && detail.Triage.Signals) return detail.Triage.Signals;
  return current.Verdict === "correct"
    ? "a rule-based triage decision needs corrected signals"
    : `a triage verdict of ${current.Verdict} needs corrected signals`;
}

/** The candidate as the reviewer left it, null when it was judged wrong, or a problem. */
function reviewedCandidate(candidate: ReviewCandidate): DraftCandidate | null | string {
  const current = candidate.Current;
  if (!current) return `candidate ${candidate.Id} has no verdict`;
  const correction = current.CorrectedCandidate;
  if (!correction && current.Verdict === "incorrect") return null;
  if (!correction && current.Verdict === "unsure") {
    return `candidate ${candidate.Id} is unsure and has no correction`;
  }
  // `undefined` keeps the value of the model; null removes it (REQ-REV-008 AC2).
  const after = (corrected: string | null | undefined, original: string | null) =>
    corrected === undefined ? original : corrected;
  return {
    finding: correction?.Finding ?? candidate.Finding,
    evidenceQuote: correction?.EvidenceQuote ?? candidate.EvidenceQuote,
    customer: correction?.Customer ?? candidate.Customer,
    customerQuote: correction?.CustomerQuote ?? candidate.CustomerQuote,
    whyNow: after(correction?.WhyNow, candidate.WhyNow),
    whyNowQuote: after(correction?.WhyNowQuote, candidate.WhyNowQuote),
    currentAlternative: after(correction?.CurrentAlternative, candidate.CurrentAlternative),
    alternativeQuote: after(correction?.AlternativeQuote, candidate.AlternativeQuote),
  };
}

/** The basis of each signal: a quote for a true signal, `none` for a false one. */
function signalBasis(signals: TriageSignals, candidates: DraftCandidate[]): Record<string, string> {
  const first = candidates[0];
  const source: Record<(typeof SIGNAL_KEYS)[number][0], string | null | undefined> = {
    NamedParty: first?.customerQuote,
    StatedHarm: first?.evidenceQuote,
    Trigger: first?.whyNowQuote,
    ExistingAlternative: first?.alternativeQuote,
    Adoptable: first?.finding,
  };
  const basis: Record<string, string> = {};
  for (const [signal, key] of SIGNAL_KEYS) {
    basis[key] = signals[signal]
      ? `draft from review: ${source[signal] ?? "state the basis before merging"}`
      : "none: judged absent in review";
  }
  return basis;
}

/**
 * Builds the fixture and the triage and extraction entries of one reviewed arXiv publication,
 * numbered `triageNumber` and `extractionNumber`, or refuses with every problem it finds.
 */
export function buildGoldenDraft(
  detail: ReviewDetailResponse,
  triageNumber: number,
  extractionNumber: number,
  reviewedOn: string,
): GoldenDraft {
  const problems: string[] = [];
  const arxivId = detail.Publication.ArxivId;
  if (!arxivId) {
    problems.push("only an arXiv publication can become a fixture: arXiv metadata is CC0");
  }
  const signals = reviewedSignals(detail);
  if (typeof signals === "string") problems.push(signals);

  const candidates: DraftCandidate[] = [];
  for (const candidate of detail.Candidates) {
    const reviewed = reviewedCandidate(candidate);
    if (typeof reviewed === "string") problems.push(reviewed);
    else if (reviewed) candidates.push(reviewed);
  }

  const text = cleanLatexMarkup(`${detail.Publication.Title} ${detail.Publication.Abstract ?? ""}`);
  candidates.forEach((candidate, i) => {
    for (const key of [
      "evidenceQuote",
      "customerQuote",
      "whyNowQuote",
      "alternativeQuote",
    ] as const) {
      const quote = candidate[key];
      if (quote !== null && !quoteOccurs(text, quote)) {
        problems.push(`candidate ${i}: ${key} is not verbatim in the title and abstract`);
      }
    }
  });

  if (problems.length > 0 || typeof signals === "string" || !arxivId) {
    return { Kind: "refused", Problems: problems };
  }

  const decision = decideTriage(signals);
  const fixturePath = `fixtures/arxiv/${arxivId}.json`;
  const triageId = `gs-triage-${entryNumber(triageNumber)}`;
  const notes = `Draft from the review tool (REQ-REV-011), reviewed on ${reviewedOn}. Set the industry and the basis, then the owner confirms it by merging (ADR 0072).`;
  const basis = signalBasis(signals, candidates);

  const triage = [
    `id: ${triageId}`,
    `publicationFixture: ${fixturePath}`,
    "industry: other",
    "expected:",
    "  signals:",
    ...SIGNAL_KEYS.map(([signal, key]) => `    ${key}: ${scalar(signals[signal])}`),
    `  accepted: ${scalar(decision.Accepted)}`,
    `  reason: ${decision.Reason}`,
    "basis:",
    ...SIGNAL_KEYS.map(([, key]) => `  ${key}: ${scalar(basis[key] ?? "")}`),
    `notes: ${scalar(notes)}`,
    "",
  ].join("\n");

  const files: GoldenDraftFile[] = [
    {
      Path: `agents/extraction/evals/${fixturePath}`,
      Content: `${JSON.stringify(
        {
          id: `http://arxiv.org/abs/${arxivId}`,
          title: detail.Publication.Title,
          summary: detail.Publication.Abstract ?? "",
        },
        null,
        2,
      )}\n`,
    },
    { Path: `agents/extraction/evals/triage/${triageId}.yaml`, Content: triage },
  ];

  if (decision.Accepted) {
    const extractionId = `gs-extraction-${entryNumber(extractionNumber)}`;
    const reason = detail.Triage.Current?.Note ?? "no candidate survived review";
    const extraction = [
      `id: ${extractionId}`,
      `publicationFixture: ${fixturePath}`,
      "industry: other",
      "expected:",
      ...(candidates.length === 0
        ? ["  candidates: []", `  reason: ${scalar(reason)}`]
        : [
            "  candidates:",
            ...candidates.flatMap((candidate) =>
              Object.entries(candidate).map(
                ([key, value], i) => `${i === 0 ? "    - " : "      "}${key}: ${scalar(value)}`,
              ),
            ),
          ]),
      `notes: ${scalar(notes)}`,
      "",
    ].join("\n");
    files.push({
      Path: `agents/extraction/evals/extraction/${extractionId}.yaml`,
      Content: extraction,
    });
  }
  return { Kind: "draft", Files: files };
}
