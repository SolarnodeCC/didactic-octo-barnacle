import { z } from "zod";

import { IndustrySchema } from "./agent-contract.js";
import { OpportunityDetailSchema, ScoreBandSchema, ScoreCategoriesSchema } from "./opportunity.js";

/**
 * The versioned data API (REQ-API-001, REQ-API-002, REQ-API-004, REQ-API-003, REQ-DASH-004,
 * ADR 0155, ADR 0156): the list query, the list item, the score review, the decision status, the
 * detail view with its review and decision panels, and the calibration export.
 */

export const LIST_PAGE_SIZE_DEFAULT = 25;
export const LIST_PAGE_SIZE_MAX = 100;

/** The review state of a score (REQ-SCORE-007 AC1): `unreviewed` until someone reviews it. */
export const ReviewStateSchema = z.enum(["unreviewed", "confirmed", "disputed"]);
export type ReviewState = z.infer<typeof ReviewStateSchema>;

/** What happened to an opportunity (REQ-DASH-004 AC1); `undecided` until someone decides. */
export const DecisionStatusSchema = z.enum(["pursued", "parked", "rejected"]);
export type DecisionStatus = z.infer<typeof DecisionStatusSchema>;
export const DecisionFilterSchema = z.enum(["undecided", "pursued", "parked", "rejected"]);
export type DecisionFilter = z.infer<typeof DecisionFilterSchema>;

const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "a date as YYYY-MM-DD");

/** A comma-separated query value: `band=High,Exceptional`. */
function listOf<T extends z.ZodType<string, string>>(item: T) {
  return z
    .string()
    .max(500)
    .transform((value) => value.split(",").filter((part) => part !== ""))
    .pipe(z.array(item).min(1).max(20));
}

/** The query of `GET /api/v1/opportunities` (REQ-API-001, REQ-DASH-002 AC2). */
export const ListOpportunitiesQuerySchema = z
  .object({
    industry: listOf(IndustrySchema).optional(),
    band: listOf(ScoreBandSchema).optional(),
    reviewState: listOf(ReviewStateSchema).optional(),
    decisionStatus: listOf(DecisionFilterSchema).optional(),
    publishedFrom: DateSchema.optional(),
    publishedTo: DateSchema.optional(),
    cursor: z.string().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(LIST_PAGE_SIZE_MAX).default(LIST_PAGE_SIZE_DEFAULT),
  })
  .strict();
export type ListOpportunitiesQuery = z.infer<typeof ListOpportunitiesQuerySchema>;

/** The query of `GET /api/v1/opportunities/search` (REQ-API-006 AC1, AC4, ADR 0157). */
export const SearchOpportunitiesQuerySchema = ListOpportunitiesQuerySchema.extend({
  q: z.string().trim().min(3).max(300),
}).strict();
export type SearchOpportunitiesQuery = z.infer<typeof SearchOpportunitiesQuerySchema>;

/** One opportunity in the ranked list: no readiness, evidence level, or brief (ADR 0040). */
export const OpportunityListItemSchema = z
  .object({
    Id: z.string().min(1),
    /** The finding the opportunity was built on. */
    Title: z.string().min(1),
    StartupName: z.string().min(1).nullable(),
    Industries: z.array(IndustrySchema),
    Score: z.number().int().min(0).max(100),
    Band: ScoreBandSchema,
    Categories: ScoreCategoriesSchema,
    ReviewState: ReviewStateSchema,
    DecisionStatus: DecisionFilterSchema,
    Publication: z
      .object({
        Id: z.string().min(1),
        Title: z.string().min(1),
        PublishedAt: z.string().nullable(),
      })
      .strict(),
  })
  .strict();
export type OpportunityListItem = z.infer<typeof OpportunityListItemSchema>;

/** A search result: a list item with the similarity of its publication to the query. */
export const OpportunitySearchItemSchema = OpportunityListItemSchema.extend({
  Similarity: z.number(),
}).strict();
export type OpportunitySearchItem = z.infer<typeof OpportunitySearchItemSchema>;

export const OpportunitySearchResponseSchema = z
  .object({ Items: z.array(OpportunitySearchItemSchema), NextCursor: z.string().nullable() })
  .strict();
export type OpportunitySearchResponse = z.infer<typeof OpportunitySearchResponseSchema>;

export const OpportunityListResponseSchema = z
  .object({
    Items: z.array(OpportunityListItemSchema),
    /** Pass as `cursor` for the next page; null on the last page. */
    NextCursor: z.string().nullable(),
  })
  .strict();
export type OpportunityListResponse = z.infer<typeof OpportunityListResponseSchema>;

/**
 * The one error shape of the API (REQ-API-003 AC2, ADR 0158): a stable code, a message for
 * people, and a reference that the server logs with a server error. Never a stack trace.
 */
export const ApiErrorSchema = z
  .object({
    Error: z
      .object({
        Code: z.enum([
          "unauthorized",
          "forbidden",
          "not_found",
          "validation_error",
          "conflict",
          "rate_limited",
          "gone",
          "method_not_allowed",
          "unavailable",
          "internal_error",
        ]),
        Message: z.string().min(1).max(300),
        ReferenceId: z.string().min(1).max(100),
      })
      .strict(),
  })
  .strict();
export type ApiError = z.infer<typeof ApiErrorSchema>;
export type ApiErrorCode = ApiError["Error"]["Code"];

/** `POST /api/v1/opportunities/:id/reviews` (REQ-API-004, REQ-SCORE-007 AC2). */
export const CreateScoreReviewRequestSchema = z
  .object({
    ScoreId: z.string().min(1).max(100),
    State: z.enum(["confirmed", "disputed"]),
    Reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((review) => review.State !== "disputed" || review.Reason !== undefined, {
    path: ["Reason"],
    message: "a dispute needs a reason",
  });
export type CreateScoreReviewRequest = z.infer<typeof CreateScoreReviewRequestSchema>;

/** One entry of the review history. `User` is null once the reviewer deleted their account. */
export const ScoreReviewViewSchema = z
  .object({
    Id: z.string().min(1),
    ScoreId: z.string().min(1),
    ScoreModelVersion: z.string().min(1),
    State: z.enum(["confirmed", "disputed"]),
    Reason: z.string().nullable(),
    User: z
      .object({ Id: z.string().min(1), Name: z.string().min(1) })
      .strict()
      .nullable(),
    CreatedAt: z.string().min(1),
  })
  .strict();
export type ScoreReviewView = z.infer<typeof ScoreReviewViewSchema>;

export const UserRefSchema = z
  .object({ Id: z.string().min(1), Name: z.string().min(1) })
  .strict()
  .nullable();

/** `POST /api/v1/opportunities/:id/status` (REQ-DASH-004 AC1, AC3). */
export const CreateDecisionRequestSchema = z
  .object({
    Status: DecisionStatusSchema,
    Note: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type CreateDecisionRequest = z.infer<typeof CreateDecisionRequestSchema>;

/** One entry of the decision history. `User` is null once the user deleted their account. */
export const DecisionViewSchema = z
  .object({
    Id: z.string().min(1),
    Status: DecisionStatusSchema,
    Note: z.string().nullable(),
    ScoreId: z.string().min(1).nullable(),
    User: UserRefSchema,
    CreatedAt: z.string().min(1),
  })
  .strict();
export type DecisionView = z.infer<typeof DecisionViewSchema>;

const ExplainedFieldSchema = z
  .object({
    Step: z.string().min(1),
    Field: z.string().min(1),
    Value: z.unknown(),
    Evidence: z.array(z.unknown()),
  })
  .strict();

/** How each category value was derived, with the agent fields and their evidence (REQ-SCORE-004). */
export const ScoreExplanationSchema = z.record(
  z.enum([
    "ScientificNovelty",
    "MarketPotential",
    "CompetitiveGap",
    "TechnicalFeasibility",
    "StrategicRelevance",
  ]),
  z.object({ Value: z.number().min(0).max(100), Fields: z.array(ExplainedFieldSchema) }).strict(),
);
export type ScoreExplanation = z.infer<typeof ScoreExplanationSchema>;

const EvidenceLevelSchema = z.enum(["E0", "E1", "E2", "E3"]);

/** The evidence levels and the readiness label of the current score (REQ-SCORE-008, ADR 0040). */
export const ReadinessViewSchema = z
  .object({
    Levels: z
      .object({
        Problem: EvidenceLevelSchema,
        Customer: EvidenceLevelSchema,
        Market: EvidenceLevelSchema,
        ReasonToWin: EvidenceLevelSchema,
        WhyNow: EvidenceLevelSchema,
      })
      .strict(),
    Label: z.enum(["unproven", "assumed", "documented", "validated"]),
  })
  .strict();
export type ReadinessView = z.infer<typeof ReadinessViewSchema>;

/** `POST /admin/opportunities/:id/hide` (REQ-ADM-001 AC1): a reason is required. */
export const HideOpportunityRequestSchema = z
  .object({ Reason: z.string().trim().min(1).max(500) })
  .strict();
export type HideOpportunityRequest = z.infer<typeof HideOpportunityRequestSchema>;

/** `POST /admin/opportunities/:id/unhide` (REQ-ADM-001 AC3): the reason is optional. */
export const UnhideOpportunityRequestSchema = z
  .object({ Reason: z.string().trim().min(1).max(500).optional() })
  .strict();
export type UnhideOpportunityRequest = z.infer<typeof UnhideOpportunityRequestSchema>;

/**
 * Why an opportunity is hidden, shown to admins only (REQ-ADM-001 AC2, ADR 0165): a retracted
 * publication (REQ-DATA-008), or an admin, with the reason, time, and user of the latest hide.
 */
export const HiddenNoticeSchema = z
  .object({
    Cause: z.enum(["retracted", "admin"]),
    Reason: z.string().nullable(),
    HiddenAt: z.string().min(1).nullable(),
    User: UserRefSchema,
  })
  .strict();
export type HiddenNotice = z.infer<typeof HiddenNoticeSchema>;

/** The answer of a hide or an unhide: the opportunity's status after it. */
export const OpportunityVisibilitySchema = z
  .object({
    OpportunityId: z.string().min(1),
    PipelineStatus: z.enum(["complete", "incomplete", "hidden"]),
    Hidden: HiddenNoticeSchema.nullable(),
  })
  .strict();
export type OpportunityVisibility = z.infer<typeof OpportunityVisibilitySchema>;

/**
 * `GET /api/v1/opportunities/:id`: the detail of ADR 0058 with the explanation and readiness of
 * the current score (null for a score without them), the review panel, and the decision panel.
 */
export const OpportunityDetailViewSchema = OpportunityDetailSchema.extend({
  ScoreId: z.string().min(1).nullable(),
  Explanation: ScoreExplanationSchema.nullable(),
  Readiness: ReadinessViewSchema.nullable(),
  /**
   * Marks the `ValidationBrief` of the Startup Generator output as generated text with no evidence
   * (REQ-API-002 AC3, REQ-AGENT-015); null while the opportunity has no such output.
   */
  ValidationBriefNotice: z.literal("generated-text-no-evidence").nullable(),
  /** Null unless the opportunity is hidden; only an admin reads a hidden one (REQ-ADM-001 AC2). */
  Hidden: HiddenNoticeSchema.nullable(),
  Review: z
    .object({
      State: ReviewStateSchema,
      History: z.array(ScoreReviewViewSchema),
    })
    .strict(),
  Decision: z
    .object({
      Status: DecisionFilterSchema,
      History: z.array(DecisionViewSchema),
    })
    .strict(),
}).strict();
export type OpportunityDetailView = z.infer<typeof OpportunityDetailViewSchema>;

/**
 * One line of `GET /api/v1/calibration/export` (ADR 0025, REQ-SCORE-007 AC5, REQ-DASH-004 AC4):
 * a disputed review or a decision of the organization, with the score it applied to. No user
 * identity: calibration needs the judgment, not the person.
 */
export const CalibrationExportLineSchema = z
  .object({
    Kind: z.enum(["review", "decision"]),
    Id: z.string().min(1),
    OpportunityId: z.string().min(1),
    ScoreId: z.string().min(1),
    ScoreModelVersion: z.string().min(1),
    OpportunityScore: z.number().int().min(0).max(100),
    Band: ScoreBandSchema,
    Categories: z.record(z.string(), z.number()),
    Judgment: z.enum(["disputed", "pursued", "parked", "rejected"]),
    Text: z.string().nullable(),
    CreatedAt: z.string().min(1),
  })
  .strict();
export type CalibrationExportLine = z.infer<typeof CalibrationExportLineSchema>;

/** The version prefix of the data API; a breaking change gets a new one (REQ-API-003 AC3). */
export const DATA_API_VERSION = "v1";
