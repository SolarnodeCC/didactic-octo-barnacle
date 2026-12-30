import { z } from "zod";

import { IndustrySchema, type Evidence, type Industry, type InputMode } from "./agent-contract.js";
import { type AgentName, type AgentStepName } from "./opportunity.js";
import { TriageSignalsSchema, type TriageReason, type TriageSignals } from "./triage.js";

/**
 * Contracts of the owner review tool (`apps/review`, ADR 0116, ADR 0124, ADR 0208,
 * ADR 0209, and ADR 0211, REQ-REV-001 to REQ-REV-016).
 * The request schemas are validated by the Worker; the response types are shared with the
 * single-page app, which imports them as types only.
 */

export const ReviewTargetKindSchema = z.enum(["triage", "candidate", "agent-output"]);
export type ReviewTargetKind = z.infer<typeof ReviewTargetKindSchema>;

export const ReviewVerdictSchema = z.enum(["correct", "incorrect", "unsure"]);
export type ReviewVerdict = z.infer<typeof ReviewVerdictSchema>;

/** Limits of REQ-REV-003 AC1. */
export const REVIEW_NOTE_MAX = 500;
export const REVIEW_CORRECTED_MAX = 2000;

/** Rows per page of the review list (REQ-REV-001 AC3). */
export const REVIEW_PAGE_SIZE_MAX = 50;

/**
 * Error tags of REQ-REV-007, per step. A tag says why output was judged incorrect or unsure; the
 * list is versioned so verdicts stay comparable when it changes (ADR 0124). `tags-v2` adds the
 * tags per agent and changes none of `tags-v1` (ADR 0208).
 */
export const REVIEW_TAGS_VERSION = "tags-v2";
export const TRIAGE_TAGS = ["should-accept", "should-reject", "wrong-signal"] as const;
export const CANDIDATE_TAGS = [
  "quote-does-not-support",
  "customer-wrong",
  "not-a-real-problem",
  "duplicate",
  "overstated",
  "why-now-or-alternative-wrong",
] as const;
/** Tags that fit every agent: a claim its evidence does not carry, and text that fits any idea. */
const COMMON_AGENT_TAGS = ["unsupported-claim", "too-generic"] as const;
export const AGENT_TAGS = {
  ResearchAnalyst: ["wrong-novelty", "wrong-maturity", "wrong-industry", ...COMMON_AGENT_TAGS],
  ProblemDiscovery: ["wrong-problem", "wrong-customer", "wrong-pain-level", ...COMMON_AGENT_TAGS],
  MarketAnalysis: ["wrong-market", "implausible-figure", ...COMMON_AGENT_TAGS],
  Competition: ["wrong-competitor", "missing-competitor", "wrong-gap", ...COMMON_AGENT_TAGS],
  Relevance: ["wrong-industry", "wrong-feasibility", ...COMMON_AGENT_TAGS],
  StartupGenerator: ["does-not-fit-problem", "unrealistic-plan", ...COMMON_AGENT_TAGS],
} as const satisfies Record<AgentName, readonly string[]>;
export type AgentTag = (typeof AGENT_TAGS)[AgentName][number];
export type TriageTag = (typeof TRIAGE_TAGS)[number];
export type CandidateTag = (typeof CANDIDATE_TAGS)[number];
export type ReviewTag = TriageTag | CandidateTag | AgentTag;

const ALL_AGENT_TAGS: readonly AgentTag[] = Object.values(AGENT_TAGS).flat();

/** The error tags of one verdict, as a request sends them and `tags_json` keeps them. */
export const ReviewTagsSchema = z.array(
  z.enum([...TRIAGE_TAGS, ...CANDIDATE_TAGS, ...ALL_AGENT_TAGS]),
);

/**
 * A corrected candidate (REQ-REV-008): only the fields the reviewer changed. Null removes a why-now
 * or an alternative that the text does not state.
 */
export const CandidateCorrectionSchema = z
  .object({
    Finding: z.string().min(1).max(280).optional(),
    Customer: z.string().min(1).max(120).optional(),
    EvidenceQuote: z.string().min(1).max(500).optional(),
    CustomerQuote: z.string().min(1).max(500).optional(),
    WhyNow: z.string().min(1).max(200).nullable().optional(),
    WhyNowQuote: z.string().min(1).max(500).nullable().optional(),
    CurrentAlternative: z.string().min(1).max(200).nullable().optional(),
    AlternativeQuote: z.string().min(1).max(500).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "a correction changes at least one field");
export type CandidateCorrection = z.infer<typeof CandidateCorrectionSchema>;

/** `output_review.corrected_json`: the correction kept with a verdict (REQ-REV-008). */
export const StoredCorrectionSchema = z
  .object({
    Signals: TriageSignalsSchema.optional(),
    Candidate: CandidateCorrectionSchema.optional(),
  })
  .strict();
export type StoredCorrection = z.infer<typeof StoredCorrectionSchema>;

/** Body of `POST /api/review/verdicts` (REQ-REV-003, REQ-REV-007, REQ-REV-008). Empty strings count as absent. */
export const RecordVerdictRequestSchema = z
  .object({
    TargetKind: ReviewTargetKindSchema,
    TargetId: z.string().min(1).max(200),
    Verdict: ReviewVerdictSchema,
    Note: z
      .string()
      .max(REVIEW_NOTE_MAX)
      .nullish()
      .transform((value) => (value ? value : null)),
    Corrected: z
      .string()
      .max(REVIEW_CORRECTED_MAX)
      .nullish()
      .transform((value) => (value ? value : null)),
    Tags: ReviewTagsSchema.max(6)
      .default([])
      .transform((tags) => [...new Set(tags)]),
    /** Triage only: the signals as the reviewer reads them. */
    CorrectedSignals: TriageSignalsSchema.nullish().transform((value) => value ?? null),
    /** Candidate only: the fields the reviewer changed. */
    CorrectedCandidate: CandidateCorrectionSchema.nullish().transform((value) => value ?? null),
  })
  .strict()
  .superRefine((body, ctx) => {
    // The agent of an agent output is known once it is read; the store then checks its own tags.
    const allowed: readonly string[] = {
      triage: TRIAGE_TAGS,
      candidate: CANDIDATE_TAGS,
      "agent-output": ALL_AGENT_TAGS,
    }[body.TargetKind];
    if (body.Tags.some((tag) => !allowed.includes(tag))) {
      ctx.addIssue({
        code: "custom",
        path: ["Tags"],
        message: `a tag does not belong to ${body.TargetKind}`,
      });
    }
    if (body.Verdict === "correct" && body.Tags.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["Tags"],
        message: "a correct verdict has no error tags",
      });
    }
    if (body.TargetKind !== "candidate" && body.CorrectedCandidate !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["CorrectedCandidate"],
        message: "only a candidate has a candidate correction",
      });
    }
    if (body.TargetKind !== "triage" && body.CorrectedSignals !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["CorrectedSignals"],
        message: "only a triage decision has corrected signals",
      });
    }
  });
export type RecordVerdictRequest = z.input<typeof RecordVerdictRequestSchema>;
export type RecordVerdict = z.output<typeof RecordVerdictRequestSchema>;

const YesNo = z.enum(["yes", "no"]);

/** Body of `POST /api/review/undo` (REQ-REV-008): withdraw the current verdict of a target. */
export const UndoVerdictRequestSchema = z
  .object({ TargetKind: ReviewTargetKindSchema, TargetId: z.string().min(1).max(200) })
  .strict();
export type UndoVerdictRequest = z.infer<typeof UndoVerdictRequestSchema>;

/** Why a publication is in the daily sample (REQ-REV-006), in the order strata are filled. */
export const REVIEW_STRATA = [
  "new-prompt",
  "borderline",
  "accepted-empty",
  "low-confidence",
  "model-rejection",
  "random",
] as const;
export type ReviewStratum = (typeof REVIEW_STRATA)[number];

/** Default size of the daily sample (`review.daily_sample`). */
export const REVIEW_DAILY_SAMPLE_DEFAULT = 20;

export const ReviewQueueQuerySchema = z
  .object({
    Day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u)
      .optional(),
  })
  .strict();

export type ReviewQueueItem = {
  PublicationId: string;
  Title: string;
  Stratum: ReviewStratum;
  ReviewedTargets: number;
  Targets: number;
};

/** The daily sample of `GET /api/review/queue` (REQ-REV-006). */
export type ReviewQueueResponse = {
  /** Null when no triage decision exists yet. */
  Day: string | null;
  Items: ReviewQueueItem[];
  /** Publications whose every target has a current verdict. */
  Done: number;
  /** Recent decision days, newest first, for switching days. */
  Days: string[];
};

/** Why the pipeline picked a review case (REQ-REV-014, ADR 0209). */
export type ReviewCaseSource = "user" | "judge" | "check" | "random";

/** What the live judge said about an output (REQ-REV-013). */
export type ReviewJudgement = {
  Verdict: ReviewVerdict;
  Tags: ReviewTag[];
  Reason: string | null;
};

/** One output the owner is asked to judge today. */
export type ReviewCase = {
  PublicationId: string;
  Title: string;
  TargetKind: ReviewTargetKind;
  TargetId: string;
  Agent: AgentName | null;
  /** Null until the owner has given a verdict, so neither the reason nor the judge steers it. */
  Revealed: { Source: ReviewCaseSource; Judge: ReviewJudgement | null } | null;
};

/** `GET /api/review/cases` (REQ-REV-014). */
export type ReviewCasesResponse = {
  /** Null when no cases were made yet. */
  Day: string | null;
  Items: ReviewCase[];
  Done: number;
  /** Recent days with cases, newest first. */
  Days: string[];
};

/** Agreement of the owner and the live judge per step (REQ-REV-014 AC5). */
export type ReviewJudgeAgreementRow = {
  TargetKind: ReviewTargetKind;
  Agent: AgentName | null;
  Cases: "random" | "suspect";
  Agreed: number;
  Disagreed: number;
  Agreement: number | null;
};

/** Query of `GET /api/review/publications` (REQ-REV-001 AC2, AC3). */
export const ReviewListQuerySchema = z
  .object({
    Accepted: YesNo.optional(),
    Reason: z.string().min(1).max(40).optional(),
    Reviewed: YesNo.optional(),
    PromptVersion: z.string().min(1).max(100).optional(),
    /** Publications with agent output: any, or `open` for output without a verdict (REQ-REV-012). */
    AgentOutput: z.enum(["any", "open"]).optional(),
    Day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u)
      .optional(),
    Cursor: z.string().min(1).max(400).optional(),
    Limit: z.coerce.number().int().min(1).max(REVIEW_PAGE_SIZE_MAX).default(REVIEW_PAGE_SIZE_MAX),
  })
  .strict();
export type ReviewListQuery = z.output<typeof ReviewListQuerySchema>;

/** The current verdict on a target: the newest one (REQ-REV-003 AC2). */
export type CurrentVerdict = {
  Verdict: ReviewVerdict;
  Note: string | null;
  Corrected: string | null;
  Tags: ReviewTag[];
  CorrectedSignals: TriageSignals | null;
  CorrectedCandidate: CandidateCorrection | null;
  CreatedAt: string;
};

export type ReviewListItem = {
  PublicationId: string;
  Title: string;
  PublishedAt: string | null;
  TriageId: string;
  TriageAccepted: boolean;
  TriageReason: TriageReason | null;
  TriagePromptVersion: string | null;
  DecidedAt: string;
  CandidateCount: number;
  /** Targets (the triage decision and its candidates) with a current verdict. */
  ReviewedTargets: number;
  /** All targets: one triage decision plus every visible candidate. */
  Targets: number;
};

export type ReviewListResponse = {
  Items: ReviewListItem[];
  NextCursor: string | null;
};

export type ReviewTriage = {
  Id: string;
  Status: "decided" | "awaiting-admission";
  Accepted: boolean;
  Score: number | null;
  Reason: TriageReason | null;
  Signals: TriageSignals | null;
  Notes: string | null;
  Model: string | null;
  PromptVersion: string | null;
  CreatedAt: string;
  Current: CurrentVerdict | null;
};

export type ReviewExtraction = {
  Id: string;
  Model: string;
  PromptVersion: string;
  InputMode: InputMode;
  Confidence: number;
  Notes: string | null;
  CreatedAt: string;
};

/** The quote fields of a candidate, in display order. */
export const CANDIDATE_QUOTE_FIELDS = [
  "EvidenceQuote",
  "CustomerQuote",
  "WhyNowQuote",
  "AlternativeQuote",
] as const;
export type CandidateQuoteField = (typeof CANDIDATE_QUOTE_FIELDS)[number];

export type ReviewCandidate = {
  Id: string;
  Finding: string;
  EvidenceQuote: string;
  Customer: string;
  CustomerQuote: string;
  WhyNow: string | null;
  WhyNowQuote: string | null;
  CurrentAlternative: string | null;
  AlternativeQuote: string | null;
  Current: CurrentVerdict | null;
};

/** The newest output of one agent for a candidate, with its evidence (REQ-REV-012). */
export type ReviewAgentOutput = {
  Id: string;
  CandidateId: string;
  Step: AgentStepName;
  Agent: AgentName;
  Model: string;
  PromptVersion: string;
  /** The stored output, unknown fields included; the page renders it as plain text. */
  Output: Record<string, unknown>;
  Evidence: Evidence[];
  CreatedAt: string;
  Current: CurrentVerdict | null;
};

/** A span of the abstract that a candidate quotes (REQ-REV-002 AC4). Offsets are UTF-16. */
export type AbstractHighlight = {
  Start: number;
  End: number;
  CandidateId: string;
  Field: CandidateQuoteField;
};

export type ReviewDetailResponse = {
  Publication: {
    Id: string;
    Title: string;
    Abstract: string | null;
    PublishedAt: string | null;
    Doi: string | null;
    ArxivId: string | null;
  };
  Triage: ReviewTriage;
  Extraction: ReviewExtraction | null;
  Candidates: ReviewCandidate[];
  /** In candidate order, then pipeline order. */
  AgentOutputs: ReviewAgentOutput[];
  Highlights: AbstractHighlight[];
  /** Neighbours in the default list order, for keyboard navigation (REQ-REV-003 AC4). */
  PreviousId: string | null;
  NextId: string | null;
};

export type ReviewStatsRow = {
  TargetKind: ReviewTargetKind;
  /** Set for agent output only, as in every row below. */
  Agent: AgentName | null;
  PromptVersion: string | null;
  Correct: number;
  Incorrect: number;
  Unsure: number;
  /** Correct / (correct + incorrect), or null when neither exists (REQ-REV-004 AC1). */
  Agreement: number | null;
};

export type ReviewStatsResponse = { Rows: ReviewStatsRow[] };

/** Agreement of current verdicts per week, step, prompt version, and stratum (REQ-REV-010 AC1). */
export type ReviewInsightAgreementRow = {
  /** The Monday of the week the verdict was given, YYYY-MM-DD. */
  Week: string;
  TargetKind: ReviewTargetKind;
  Agent: AgentName | null;
  PromptVersion: string | null;
  /** The publication's latest stratum in the daily sample, or null when it was never sampled. */
  Stratum: ReviewStratum | null;
  Correct: number;
  Incorrect: number;
  Unsure: number;
  Agreement: number | null;
};

/** One error tag of current verdicts per step and prompt version (REQ-REV-010 AC2). */
export type ReviewInsightTagRow = {
  TargetKind: ReviewTargetKind;
  Agent: AgentName | null;
  PromptVersion: string | null;
  Tag: ReviewTag;
  Count: number;
  /** Up to three publications with the tag, newest verdict first. */
  Examples: { PublicationId: string; Title: string }[];
};

/** `GET /api/review/insights` (REQ-REV-010). */
export type ReviewInsightsResponse = {
  Agreement: ReviewInsightAgreementRow[];
  Tags: ReviewInsightTagRow[];
  Judge: ReviewJudgeAgreementRow[];
};

/** One line of the JSON-lines export (REQ-REV-004 AC2). */
export type ReviewExportLine = {
  Id: string;
  TargetKind: ReviewTargetKind;
  TargetId: string;
  Agent: AgentName | null;
  PublicationId: string;
  Verdict: ReviewVerdict;
  Note: string | null;
  Corrected: string | null;
  Tags: ReviewTag[];
  CorrectedSignals: TriageSignals | null;
  CorrectedCandidate: CandidateCorrection | null;
  Model: string | null;
  PromptVersion: string | null;
  CreatedAt: string;
  /** Set when the verdict was undone (REQ-REV-008); it then no longer counts as current. */
  WithdrawnAt: string | null;
};

/** Share of correct verdicts among the decided ones (REQ-REV-004 AC1). */
export function agreementRate(correct: number, incorrect: number): number | null {
  const decided = correct + incorrect;
  return decided === 0 ? null : correct / decided;
}

/** The longest basis or reason the owner types for a golden-set entry (REQ-REV-016). */
export const GOLDEN_TEXT_MAX = 500;

const GoldenTextSchema = z.string().trim().max(GOLDEN_TEXT_MAX);
const GoldenBasisSchema = z.strictObject({
  NamedParty: GoldenTextSchema,
  StatedHarm: GoldenTextSchema,
  Trigger: GoldenTextSchema,
  ExistingAlternative: GoldenTextSchema,
  Adoptable: GoldenTextSchema,
});

/** An expected candidate of an extraction entry: every field is there, and null means absent. */
const GoldenCandidateSchema = z.strictObject({
  Finding: z.string().min(1),
  EvidenceQuote: z.string().min(1),
  Customer: z.string().min(1),
  CustomerQuote: z.string().min(1),
  WhyNow: z.string().min(1).nullable(),
  WhyNowQuote: z.string().min(1).nullable(),
  CurrentAlternative: z.string().min(1).nullable(),
  AlternativeQuote: z.string().min(1).nullable(),
});
export type GoldenCandidate = z.infer<typeof GoldenCandidateSchema>;

/**
 * The labels of one publication for the triage and extraction golden sets (REQ-REV-011,
 * REQ-REV-016). `golden_case.labels_json` keeps them once the owner has confirmed them. The arXiv
 * ID becomes a file name, so only the new-style ID is allowed.
 */
export const GoldenLabelsSchema = z.strictObject({
  ArxivId: z.string().regex(/^\d{4}\.\d{4,5}$/u),
  Title: z.string().min(1),
  Abstract: z.string(),
  /** Null until the owner has chosen one. */
  Industry: IndustrySchema.nullable(),
  Signals: TriageSignalsSchema,
  Accepted: z.boolean(),
  /** The words behind each true signal, empty when the owner still has to state them. */
  Basis: GoldenBasisSchema,
  /** Empty for a rejected publication, which has no extraction entry. */
  Candidates: z.array(GoldenCandidateSchema),
  /** Why an accepted publication has no candidate; empty when it has one or was rejected. */
  Reason: GoldenTextSchema,
});
export type GoldenLabels = z.infer<typeof GoldenLabelsSchema>;

/** What the owner adds to the draft. `DraftHash` names the draft they saw (REQ-REV-016 AC1). */
export const ConfirmGoldenCaseRequestSchema = z.strictObject({
  DraftHash: z.string().regex(/^[0-9a-f]{64}$/u),
  Industry: IndustrySchema,
  Basis: GoldenBasisSchema,
  Reason: GoldenTextSchema,
});
export type ConfirmGoldenCaseRequest = z.infer<typeof ConfirmGoldenCaseRequestSchema>;

export type GoldenCaseResponse = {
  /** The labels built from the current verdicts, or null with the problems that prevent them. */
  Draft: GoldenLabels | null;
  DraftHash: string | null;
  Problems: string[];
  Industries: readonly Industry[];
  /** `Outdated`: a verdict changed after the confirmation, so the export holds the case back. */
  Confirmed: { At: string; Outdated: boolean } | null;
};
