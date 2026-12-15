import { z } from "zod";

import { IndustrySchema, type Industry } from "./agent-contract.js";
import {
  OpportunityDetailSchema,
  ScoreBandSchema,
  type ScoreBand,
  type ScoreCategories,
} from "./opportunity.js";

/**
 * The versioned data API (REQ-API-001, REQ-API-002, REQ-API-004, REQ-API-003, ADR 0155): the
 * list query, the list item, the score review, and the detail view with its review panel.
 */

export const LIST_PAGE_SIZE_DEFAULT = 25;
export const LIST_PAGE_SIZE_MAX = 100;

/** The review state of a score (REQ-SCORE-007 AC1): `unreviewed` until someone reviews it. */
export const ReviewStateSchema = z.enum(["unreviewed", "confirmed", "disputed"]);
export type ReviewState = z.infer<typeof ReviewStateSchema>;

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
    publishedFrom: DateSchema.optional(),
    publishedTo: DateSchema.optional(),
    cursor: z.string().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(LIST_PAGE_SIZE_MAX).default(LIST_PAGE_SIZE_DEFAULT),
  })
  .strict();
export type ListOpportunitiesQuery = z.infer<typeof ListOpportunitiesQuerySchema>;

/** One opportunity in the ranked list: no readiness, evidence level, or brief (ADR 0040). */
export type OpportunityListItem = {
  Id: string;
  /** The finding the opportunity was built on. */
  Title: string;
  StartupName: string | null;
  Industries: Industry[];
  Score: number;
  Band: ScoreBand;
  Categories: ScoreCategories;
  ReviewState: ReviewState;
  Publication: { Id: string; Title: string; PublishedAt: string | null };
};

export type OpportunityListResponse = {
  Items: OpportunityListItem[];
  /** Pass as `cursor` for the next page; null on the last page. */
  NextCursor: string | null;
};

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

/** `GET /api/v1/opportunities/:id`: the detail of ADR 0058 with the review panel. */
export const OpportunityDetailViewSchema = OpportunityDetailSchema.extend({
  ScoreId: z.string().min(1).nullable(),
  Review: z
    .object({
      State: ReviewStateSchema,
      History: z.array(ScoreReviewViewSchema),
    })
    .strict(),
}).strict();
export type OpportunityDetailView = z.infer<typeof OpportunityDetailViewSchema>;
