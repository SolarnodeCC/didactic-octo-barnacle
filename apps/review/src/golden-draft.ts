import {
  GoldenLabelsSchema,
  IndustrySchema,
  cleanLatexMarkup,
  decideTriage,
  quoteOccurs,
  type GoldenCandidate,
  type GoldenLabels,
  type ReviewCandidate,
  type ReviewDetailResponse,
  type TriageSignals,
} from "@roi/models";
import { z } from "zod";

/**
 * Golden-set entries from a reviewed publication (REQ-REV-011, REQ-REV-016, ADR 0072, ADR 0211).
 * `draftLabels` builds the labels from the corrected values, by the rules of
 * `scripts/check-golden-sets.py`; `renderGoldenFiles` gives the files. A file carries
 * `confirmedBy` only when the owner confirmed these labels in the tool.
 */

export type GoldenDraftFile = { Path: string; Content: string };
export type GoldenDraft =
  { Kind: "draft"; Files: GoldenDraftFile[] } | { Kind: "refused"; Problems: string[] };
export type GoldenLabelsDraft =
  { Kind: "draft"; Labels: GoldenLabels } | { Kind: "refused"; Problems: string[] };

/** The owner who confirms entries (ADR 0072); `scripts/check-golden-sets.py` names the same one. */
const OWNER = "@SolarnodeCC";

const SIGNAL_KEYS = [
  ["NamedParty", "namedParty"],
  ["StatedHarm", "statedHarm"],
  ["Trigger", "trigger"],
  ["ExistingAlternative", "existingAlternative"],
  ["Adoptable", "adoptable"],
] as const;

/** The candidate fields of an extraction entry, in the order of `agents/extraction/evals`. */
const CANDIDATE_KEYS = [
  ["Finding", "finding"],
  ["EvidenceQuote", "evidenceQuote"],
  ["Customer", "customer"],
  ["CustomerQuote", "customerQuote"],
  ["WhyNow", "whyNow"],
  ["WhyNowQuote", "whyNowQuote"],
  ["CurrentAlternative", "currentAlternative"],
  ["AlternativeQuote", "alternativeQuote"],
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
function reviewedCandidate(candidate: ReviewCandidate): GoldenCandidate | null | string {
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
    Finding: correction?.Finding ?? candidate.Finding,
    EvidenceQuote: correction?.EvidenceQuote ?? candidate.EvidenceQuote,
    Customer: correction?.Customer ?? candidate.Customer,
    CustomerQuote: correction?.CustomerQuote ?? candidate.CustomerQuote,
    WhyNow: after(correction?.WhyNow, candidate.WhyNow),
    WhyNowQuote: after(correction?.WhyNowQuote, candidate.WhyNowQuote),
    CurrentAlternative: after(correction?.CurrentAlternative, candidate.CurrentAlternative),
    AlternativeQuote: after(correction?.AlternativeQuote, candidate.AlternativeQuote),
  };
}

/** The words behind each true signal, empty when the review holds none; a false one is `none`. */
function signalBasis(signals: TriageSignals, candidates: GoldenCandidate[]): GoldenLabels["Basis"] {
  const first = candidates[0];
  const basis = (present: boolean, source: string | null | undefined) =>
    present ? (source ?? "") : "none: judged absent in review";
  return {
    NamedParty: basis(signals.NamedParty, first?.CustomerQuote),
    StatedHarm: basis(signals.StatedHarm, first?.EvidenceQuote),
    Trigger: basis(signals.Trigger, first?.WhyNowQuote),
    ExistingAlternative: basis(signals.ExistingAlternative, first?.AlternativeQuote),
    Adoptable: basis(signals.Adoptable, first?.Finding),
  };
}

/**
 * The customer's industry in the first Research Analyst output, unless the owner judged it wrong.
 * It is a proposal: the owner chooses.
 */
function proposedIndustry(detail: ReviewDetailResponse): GoldenLabels["Industry"] {
  const analyst = detail.AgentOutputs.find((output) => output.Agent === "ResearchAnalyst");
  if (!analyst || analyst.Current?.Verdict === "incorrect") return null;
  const parsed = z.array(IndustrySchema).safeParse(analyst.Output["Industry"]);
  return parsed.success ? (parsed.data[0] ?? null) : null;
}

/** What `scripts/check-golden-sets.py` would refuse in one candidate. */
function candidateProblems(candidate: GoldenCandidate, index: number, text: string): string[] {
  const problems: string[] = [];
  for (const key of [
    "EvidenceQuote",
    "CustomerQuote",
    "WhyNowQuote",
    "AlternativeQuote",
  ] as const) {
    const quote = candidate[key];
    if (quote !== null && !quoteOccurs(text, quote)) {
      problems.push(`candidate ${index}: ${key} is not verbatim in the title and abstract`);
    }
  }
  if ((candidate.WhyNow === null) !== (candidate.WhyNowQuote === null)) {
    problems.push(`candidate ${index}: WhyNow and WhyNowQuote must both be set or both be empty`);
  }
  if ((candidate.CurrentAlternative === null) !== (candidate.AlternativeQuote === null)) {
    problems.push(
      `candidate ${index}: CurrentAlternative and AlternativeQuote must both be set or both be empty`,
    );
  }
  return problems;
}

/** The labels of one reviewed arXiv publication, or every problem that prevents them. */
export function draftLabels(detail: ReviewDetailResponse): GoldenLabelsDraft {
  const problems: string[] = [];
  const { ArxivId, Title, Abstract } = detail.Publication;
  if (!ArxivId) {
    problems.push("only an arXiv publication can become a fixture: arXiv metadata is CC0");
  }
  const signals = reviewedSignals(detail);
  if (typeof signals === "string") problems.push(signals);

  const candidates: GoldenCandidate[] = [];
  for (const candidate of detail.Candidates) {
    const reviewed = reviewedCandidate(candidate);
    if (typeof reviewed === "string") problems.push(reviewed);
    else if (reviewed) candidates.push(reviewed);
  }
  const text = cleanLatexMarkup(`${Title} ${Abstract ?? ""}`);
  candidates.forEach((candidate, i) => problems.push(...candidateProblems(candidate, i, text)));

  if (typeof signals === "string") return { Kind: "refused", Problems: problems };
  const accepted = decideTriage(signals).Accepted;
  if (accepted && !detail.Extraction) {
    // No candidates here means "never extracted", not "none expected".
    problems.push(
      "the corrected signals accept the publication, but it has no extraction to review; write this entry by hand",
    );
  }
  if (problems.length > 0) return { Kind: "refused", Problems: problems };

  const labels = GoldenLabelsSchema.safeParse({
    ArxivId,
    Title,
    Abstract: Abstract ?? "",
    Industry: proposedIndustry(detail),
    Signals: signals,
    Accepted: accepted,
    Basis: signalBasis(signals, candidates),
    Candidates: accepted ? candidates : [],
    Reason: accepted && candidates.length === 0 ? (detail.Triage.Current?.Note ?? "").trim() : "",
  });
  return labels.success
    ? { Kind: "draft", Labels: labels.data }
    : {
        Kind: "refused",
        Problems: labels.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
      };
}

/** What still keeps labels from being confirmed: the parts only the owner can fill in. */
export function confirmationProblems(labels: GoldenLabels): string[] {
  const problems: string[] = [];
  if (labels.Industry === null) problems.push("choose the industry");
  for (const [signal] of SIGNAL_KEYS) {
    const none = labels.Basis[signal].startsWith("none");
    if (labels.Signals[signal] && (none || labels.Basis[signal] === "")) {
      problems.push(`${signal} is true: give the words behind it, not starting with "none"`);
    }
    if (!labels.Signals[signal] && !none) {
      problems.push(`${signal} is false: its basis must start with "none"`);
    }
  }
  if (labels.Accepted && labels.Candidates.length === 0 && labels.Reason === "") {
    problems.push("say why this accepted publication has no candidate");
  }
  return problems;
}

/**
 * The fixture and the triage and extraction entries, numbered `Triage` and `Extraction`. With
 * `ConfirmedOn`, the day the owner confirmed these labels, the entries carry the confirmation.
 */
export function renderGoldenFiles(
  labels: GoldenLabels,
  options: { Triage: number; Extraction: number; Notes: string; ConfirmedOn: string | null },
): GoldenDraftFile[] {
  const fixturePath = `fixtures/arxiv/${labels.ArxivId}.json`;
  const triageId = `gs-triage-${entryNumber(options.Triage)}`;
  const head = [`publicationFixture: ${fixturePath}`, `industry: ${labels.Industry ?? "other"}`];
  const tail = [
    `notes: ${scalar(options.Notes)}`,
    ...(options.ConfirmedOn === null
      ? []
      : [`confirmedBy: ${scalar(OWNER)}`, `confirmedOn: ${options.ConfirmedOn}`]),
    "",
  ];
  const triage = [
    `id: ${triageId}`,
    ...head,
    "expected:",
    "  signals:",
    ...SIGNAL_KEYS.map(([signal, key]) => `    ${key}: ${scalar(labels.Signals[signal])}`),
    `  accepted: ${scalar(labels.Accepted)}`,
    `  reason: ${labels.Accepted ? "accepted" : "low-score"}`,
    "basis:",
    ...SIGNAL_KEYS.map(
      ([signal, key]) =>
        `  ${key}: ${scalar(labels.Basis[signal] || "draft from review: state the basis before merging")}`,
    ),
    ...tail,
  ].join("\n");
  const files: GoldenDraftFile[] = [
    {
      Path: `agents/extraction/evals/${fixturePath}`,
      Content: `${JSON.stringify(
        {
          id: `http://arxiv.org/abs/${labels.ArxivId}`,
          title: labels.Title,
          summary: labels.Abstract,
        },
        null,
        2,
      )}\n`,
    },
    { Path: `agents/extraction/evals/triage/${triageId}.yaml`, Content: triage },
  ];
  if (!labels.Accepted) return files;

  const extractionId = `gs-extraction-${entryNumber(options.Extraction)}`;
  const candidates = labels.Candidates.flatMap((candidate) =>
    CANDIDATE_KEYS.map(
      ([field, key], i) => `${i === 0 ? "    - " : "      "}${key}: ${scalar(candidate[field])}`,
    ),
  );
  const extraction = [
    `id: ${extractionId}`,
    ...head,
    "expected:",
    ...(candidates.length === 0
      ? ["  candidates: []", `  reason: ${scalar(labels.Reason || "no candidate survived review")}`]
      : ["  candidates:", ...candidates]),
    ...tail,
  ].join("\n");
  files.push({
    Path: `agents/extraction/evals/extraction/${extractionId}.yaml`,
    Content: extraction,
  });
  return files;
}

/**
 * The draft files of one reviewed publication for a hand-made pull request (REQ-REV-011), or
 * every problem. They carry no confirmation.
 */
export function buildGoldenDraft(
  detail: ReviewDetailResponse,
  triageNumber: number,
  extractionNumber: number,
  reviewedOn: string,
): GoldenDraft {
  const draft = draftLabels(detail);
  if (draft.Kind === "refused") return draft;
  return {
    Kind: "draft",
    Files: renderGoldenFiles(draft.Labels, {
      Triage: triageNumber,
      Extraction: extractionNumber,
      Notes: `Draft from the review tool (REQ-REV-011), reviewed on ${reviewedOn}. Check the industry and the basis, then the owner confirms it by merging (ADR 0072).`,
      ConfirmedOn: null,
    }),
  };
}
