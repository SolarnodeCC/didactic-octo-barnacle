import { type CreateScoreReviewRequest, type ReviewState, type ScoreReviewView } from "@roi/models";

import { type OrgScope } from "../auth/scoped.js";
import { type UserPrincipal } from "../auth/session.js";

/**
 * Score reviews (REQ-SCORE-007, REQ-API-004, ADR 0155). A review is stored next to the score and
 * never changes it. The latest review of the current score in the organization is its state; a
 * new score starts `unreviewed`, and earlier reviews stay in the history with the score model
 * version they applied to.
 */

type ReviewRow = {
  id: string;
  score_id: string;
  version: string;
  state: "confirmed" | "disputed";
  reason: string | null;
  user_id: string | null;
  user_name: string | null;
  created_at: string;
};

function view(row: ReviewRow): ScoreReviewView {
  return {
    Id: row.id,
    ScoreId: row.score_id,
    ScoreModelVersion: row.version,
    State: row.state,
    Reason: row.reason,
    User:
      row.user_id === null || row.user_name === null
        ? null
        : { Id: row.user_id, Name: row.user_name },
    CreatedAt: row.created_at,
  };
}

const HISTORY_SQL = `
SELECT r.id, r.score_id, m.version, r.state, r.reason, r.user_id, u.name AS user_name, r.created_at
FROM score_review r
JOIN score s ON s.id = r.score_id
JOIN score_model m ON m.id = s.score_model_id
LEFT JOIN app_user u ON u.id = r.user_id
WHERE r.organization_id = :org AND r.opportunity_id = ?
ORDER BY r.created_at DESC, r.rowid DESC`;

/** The review panel of an opportunity: the state of the current score and the whole history. */
export async function reviewPanel(
  scope: OrgScope,
  opportunityId: string,
  currentScoreId: string | null,
): Promise<{ State: ReviewState; History: ScoreReviewView[] }> {
  const history = (await scope.all<ReviewRow>(HISTORY_SQL, opportunityId)).map(view);
  const latest = history.find((entry) => entry.ScoreId === currentScoreId);
  return { State: latest?.State ?? "unreviewed", History: history };
}

export type ReviewOutcome =
  | { Kind: "created"; Review: ScoreReviewView }
  | { Kind: "unknown-opportunity" }
  | { Kind: "unknown-score" }
  | { Kind: "not-current" };

/** Stores a review of the current score of an opportunity (REQ-API-004 AC1, AC2). */
export async function createReview(
  scope: OrgScope,
  user: UserPrincipal,
  opportunityId: string,
  request: CreateScoreReviewRequest,
  now: string,
  newId: () => string,
): Promise<ReviewOutcome> {
  // Opportunities and scores are the shared research corpus, not records of an organization.
  const opportunity = await scope.Db.prepare(
    "SELECT current_score_id, pipeline_status FROM opportunity WHERE id = ?",
  )
    .bind(opportunityId)
    .first<{ current_score_id: string | null; pipeline_status: string }>();
  if (opportunity === null || opportunity.pipeline_status === "hidden") {
    return { Kind: "unknown-opportunity" };
  }
  const score = await scope.Db.prepare(
    `SELECT s.id, m.version FROM score s JOIN score_model m ON m.id = s.score_model_id
     WHERE s.id = ? AND s.opportunity_id = ?`,
  )
    .bind(request.ScoreId, opportunityId)
    .first<{ id: string; version: string }>();
  if (score === null) return { Kind: "unknown-score" };
  if (score.id !== opportunity.current_score_id) return { Kind: "not-current" };

  const id = newId();
  const reason = request.Reason ?? null;
  await scope.run(
    `INSERT INTO score_review (organization_id, id, opportunity_id, score_id, user_id, state, reason, created_at)
     VALUES (:org, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    opportunityId,
    score.id,
    user.UserId,
    request.State,
    reason,
    now,
  );
  return {
    Kind: "created",
    Review: {
      Id: id,
      ScoreId: score.id,
      ScoreModelVersion: score.version,
      State: request.State,
      Reason: reason,
      User: { Id: user.UserId, Name: user.Name },
      CreatedAt: now,
    },
  };
}
