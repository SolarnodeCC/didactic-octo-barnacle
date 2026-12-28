import { type CreateDecisionRequest, type DecisionFilter, type DecisionView } from "@roi/models";

import { type OrgScope } from "../auth/scoped.js";
import { type UserPrincipal } from "../auth/session.js";

/**
 * Decision status (REQ-DASH-004, ADR 0156): what an organization did with an opportunity. The
 * latest decision of the organization is the status; earlier decisions stay as history. A
 * decision never changes the score, the band, or a ranking.
 */

type DecisionRow = {
  id: string;
  status: "pursued" | "parked" | "rejected";
  note: string | null;
  score_id: string | null;
  user_id: string | null;
  user_name: string | null;
  created_at: string;
};

function view(row: DecisionRow): DecisionView {
  return {
    Id: row.id,
    Status: row.status,
    Note: row.note,
    ScoreId: row.score_id,
    User:
      row.user_id === null || row.user_name === null
        ? null
        : { Id: row.user_id, Name: row.user_name },
    CreatedAt: row.created_at,
  };
}

const HISTORY_SQL = `
SELECT d.id, d.status, d.note, d.score_id, d.user_id, u.name AS user_name, d.created_at
FROM opportunity_decision d
LEFT JOIN app_user u ON u.id = d.user_id
WHERE d.organization_id = :org AND d.opportunity_id = ?
ORDER BY d.created_at DESC, d.rowid DESC`;

/** The decision panel of an opportunity: the current status and the whole history. */
export async function decisionPanel(
  scope: OrgScope,
  opportunityId: string,
): Promise<{ Status: DecisionFilter; History: DecisionView[] }> {
  const history = (await scope.all<DecisionRow>(HISTORY_SQL, opportunityId)).map(view);
  return { Status: history[0]?.Status ?? "undecided", History: history };
}

export type DecisionOutcome =
  { Kind: "created"; Decision: DecisionView } | { Kind: "unknown-opportunity" };

/** Records a decision on any opportunity that is not hidden, also an incomplete one (REQ-DASH-004 AC1, AC2). */
export async function createDecision(
  scope: OrgScope,
  user: UserPrincipal,
  opportunityId: string,
  request: CreateDecisionRequest,
  now: string,
  newId: () => string,
): Promise<DecisionOutcome> {
  // Opportunities are the shared research corpus, not records of an organization.
  const opportunity = await scope.Db.prepare(
    "SELECT current_score_id, pipeline_status FROM opportunity WHERE id = ?",
  )
    .bind(opportunityId)
    .first<{ current_score_id: string | null; pipeline_status: string }>();
  if (opportunity === null || opportunity.pipeline_status === "hidden") {
    return { Kind: "unknown-opportunity" };
  }
  const id = newId();
  const note = request.Note ?? null;
  await scope.run(
    `INSERT INTO opportunity_decision (organization_id, id, opportunity_id, score_id, user_id, status, note, created_at)
     VALUES (:org, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    opportunityId,
    opportunity.current_score_id,
    user.UserId,
    request.Status,
    note,
    now,
  );
  return {
    Kind: "created",
    Decision: {
      Id: id,
      Status: request.Status,
      Note: note,
      ScoreId: opportunity.current_score_id,
      User: { Id: user.UserId, Name: user.Name },
      CreatedAt: now,
    },
  };
}
