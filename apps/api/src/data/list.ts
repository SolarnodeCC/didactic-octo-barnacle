import {
  DecisionFilterSchema,
  IndustrySchema,
  ScoreBandSchema,
  ScoreCategoriesSchema,
  ReviewStateSchema,
  type ListOpportunitiesQuery,
  type OpportunityListItem,
  type OpportunityListResponse,
} from "@roi/models";
import { z } from "zod";

import { type OrgScope } from "../auth/scoped.js";

/**
 * The ranked list (REQ-API-001, REQ-DASH-002, ADR 0155): complete opportunities with a current
 * score, by score and then by publication date (newest first), filtered by industry, band,
 * publication date, review state, and decision status, one cursor page at a time. Hidden and incomplete
 * opportunities are never listed. The SQL is fixed; each filter is a bound JSON array or date
 * that is null when unused.
 */

/** The position after the last item of a page: its score, publication date, and ID. */
const CursorSchema = z
  .object({
    S: z.number().int().min(0).max(100),
    P: z.string().max(40),
    I: z.string().min(1).max(100),
  })
  .strict();
type Cursor = z.infer<typeof CursorSchema>;

export function encodeCursor(cursor: Cursor): string {
  return btoa(JSON.stringify(cursor)).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

export function decodeCursor(text: string): Cursor | null {
  try {
    const parsed = CursorSchema.safeParse(
      JSON.parse(atob(text.replace(/-/gu, "+").replace(/_/gu, "/"))),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

type ListRow = {
  id: string;
  finding: string;
  final_score: number;
  band: string;
  categories_json: string;
  publication_id: string;
  title: string;
  published_at: string | null;
  industries_json: string | null;
  startup_name: string | null;
  review_state: string | null;
  decision_status: string | null;
};

/**
 * The review state of a score is the state of its latest review in the organization, and the
 * decision status of an opportunity is its latest decision there.
 */
const LIST_SQL = `
SELECT o.id, c.finding, s.final_score, s.band, s.categories_json,
       p.id AS publication_id, p.title, p.published_at,
       (SELECT json_extract(a.output_json, '$.Industry') FROM agent_output a
         WHERE a.candidate_id = o.candidate_id AND a.agent = 'ResearchAnalyst'
         ORDER BY a.created_at DESC LIMIT 1) AS industries_json,
       (SELECT json_extract(a.output_json, '$.StartupName') FROM agent_output a
         WHERE a.candidate_id = o.candidate_id AND a.agent = 'StartupGenerator'
         ORDER BY a.created_at DESC LIMIT 1) AS startup_name,
       (SELECT r.state FROM score_review r
         WHERE r.organization_id = :org AND r.score_id = s.id
         ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) AS review_state,
       (SELECT d.status FROM opportunity_decision d
         WHERE d.organization_id = :org AND d.opportunity_id = o.id
         ORDER BY d.created_at DESC, d.rowid DESC LIMIT 1) AS decision_status
FROM opportunity o
JOIN score s ON s.id = o.current_score_id
JOIN candidate c ON c.id = o.candidate_id
JOIN publication p ON p.id = c.publication_id
WHERE o.pipeline_status = 'complete'
  AND (? IS NULL OR p.id IN (SELECT value FROM json_each(?)))
  AND (? IS NULL OR s.band IN (SELECT value FROM json_each(?)))
  AND (? IS NULL OR substr(p.published_at, 1, 10) >= ?)
  AND (? IS NULL OR substr(p.published_at, 1, 10) <= ?)
  AND (? IS NULL OR EXISTS (
        SELECT 1 FROM agent_output a, json_each(a.output_json, '$.Industry') j
        WHERE a.candidate_id = o.candidate_id AND a.agent = 'ResearchAnalyst'
          AND j.value IN (SELECT value FROM json_each(?))))
  AND (? IS NULL OR COALESCE(
        (SELECT r.state FROM score_review r
          WHERE r.organization_id = :org AND r.score_id = s.id
          ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1),
        'unreviewed') IN (SELECT value FROM json_each(?)))
  AND (? IS NULL OR COALESCE(
        (SELECT d.status FROM opportunity_decision d
          WHERE d.organization_id = :org AND d.opportunity_id = o.id
          ORDER BY d.created_at DESC, d.rowid DESC LIMIT 1),
        'undecided') IN (SELECT value FROM json_each(?)))
  AND (? IS NULL
       OR s.final_score < ?
       OR (s.final_score = ? AND COALESCE(p.published_at, '') < ?)
       OR (s.final_score = ? AND COALESCE(p.published_at, '') = ? AND o.id > ?))
ORDER BY s.final_score DESC, COALESCE(p.published_at, '') DESC, o.id ASC
LIMIT ?`;

function jsonList(values: readonly string[] | undefined): string | null {
  return values === undefined ? null : JSON.stringify(values);
}

function item(row: ListRow): OpportunityListItem | null {
  const categories = ScoreCategoriesSchema.safeParse(JSON.parse(row.categories_json));
  const band = ScoreBandSchema.safeParse(row.band);
  const industries = z
    .array(IndustrySchema)
    .safeParse(row.industries_json === null ? [] : JSON.parse(row.industries_json));
  const review = ReviewStateSchema.safeParse(row.review_state ?? "unreviewed");
  const decision = DecisionFilterSchema.safeParse(row.decision_status ?? "undecided");
  if (
    !categories.success ||
    !band.success ||
    !industries.success ||
    !review.success ||
    !decision.success
  ) {
    return null;
  }
  return {
    Id: row.id,
    Title: row.finding,
    StartupName: row.startup_name,
    Industries: industries.data,
    Score: row.final_score,
    Band: band.data,
    Categories: categories.data,
    ReviewState: review.data,
    DecisionStatus: decision.data,
    Publication: { Id: row.publication_id, Title: row.title, PublishedAt: row.published_at },
  };
}

/** Thrown when a stored row does not match the list contract; the route answers 500. */
export class InvalidStoredListItem extends Error {}

/**
 * The list rows of one page: the filters of `query`, after `cursor`, at most `limit` of them,
 * and only of the given publications when `publicationIds` is set (search, ADR 0157).
 */
export async function listItems(
  scope: OrgScope,
  query: ListOpportunitiesQuery,
  cursor: Cursor | null,
  limit: number,
  publicationIds: readonly string[] | null = null,
): Promise<OpportunityListItem[]> {
  const band = jsonList(query.band);
  const industry = jsonList(query.industry);
  const review = jsonList(query.reviewState);
  const decision = jsonList(query.decisionStatus);
  const publications = publicationIds === null ? null : JSON.stringify(publicationIds);
  const from = query.publishedFrom ?? null;
  const to = query.publishedTo ?? null;
  const rows = await scope.all<ListRow>(
    LIST_SQL,
    publications,
    publications,
    band,
    band,
    from,
    from,
    to,
    to,
    industry,
    industry,
    review,
    review,
    decision,
    decision,
    cursor === null ? null : 1,
    cursor?.S ?? null,
    cursor?.S ?? null,
    cursor?.P ?? null,
    cursor?.S ?? null,
    cursor?.P ?? null,
    cursor?.I ?? null,
    limit,
  );
  return rows.map((row) => {
    const parsed = item(row);
    if (parsed === null) {
      // The message names the opportunity only; stored text never reaches a response or a log.
      throw new InvalidStoredListItem(`opportunity ${row.id} does not match the list contract`);
    }
    return parsed;
  });
}

export async function listOpportunities(
  scope: OrgScope,
  query: ListOpportunitiesQuery,
  cursor: Cursor | null,
): Promise<OpportunityListResponse> {
  const rows = await listItems(scope, query, cursor, query.limit + 1);
  const items = rows.slice(0, query.limit);
  const last = items.at(-1);
  return {
    Items: items,
    NextCursor:
      rows.length > query.limit && last !== undefined
        ? encodeCursor({ S: last.Score, P: last.Publication.PublishedAt ?? "", I: last.Id })
        : null,
  };
}
