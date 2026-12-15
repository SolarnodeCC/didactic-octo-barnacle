import { HOME_TOP_COUNT, LIST_PAGE_SIZE_DEFAULT, type HomeResponse } from "@roi/models";

import { listItems } from "./list.js";
import { type OrgScope } from "../auth/scoped.js";

/**
 * `GET /api/v1/home` (REQ-DASH-011, ADR 0163). The last visit is the latest activity of the
 * user's sessions other than the current one, so it stays fixed while the user works; with no
 * other session it is a first visit. "Scored" counts complete opportunities whose current
 * score was created after that time. Hidden and incomplete opportunities never count.
 */

const COUNTS_SQL = `
SELECT count(*) AS total,
       coalesce(sum(CASE WHEN s.created_at > ? THEN 1 ELSE 0 END), 0) AS scored,
       coalesce(sum(CASE WHEN s.created_at > ? AND s.band IN ('High', 'Exceptional')
                         THEN 1 ELSE 0 END), 0) AS high
FROM opportunity o
JOIN score s ON s.id = o.current_score_id
WHERE o.pipeline_status = 'complete'`;

/** A daily run that finished, with or without failed items, is a completed data update. */
const LATEST_UPDATE_SQL = `
SELECT max(ended_at) AS at FROM processing_run
WHERE kind = 'daily' AND status IN ('succeeded', 'partial') AND ended_at IS NOT NULL`;

export async function home(
  scope: OrgScope,
  userId: string,
  sessionId: string,
): Promise<HomeResponse> {
  const visit = await scope.first<{ at: string | null }>(
    `SELECT max(last_seen_at) AS at FROM user_session
     WHERE organization_id = :org AND user_id = ? AND id <> ?`,
    userId,
    sessionId,
  );
  const lastVisit = visit?.at ?? null;
  // A comparison with null is never true, so a first visit counts nothing as new.
  const counts = await scope.Db.prepare(COUNTS_SQL)
    .bind(lastVisit, lastVisit)
    .first<{ total: number; scored: number; high: number }>();
  const update = await scope.Db.prepare(LATEST_UPDATE_SQL).first<{ at: string | null }>();
  const top = await listItems(scope, { limit: LIST_PAGE_SIZE_DEFAULT }, null, HOME_TOP_COUNT);
  return {
    LastVisitAt: lastVisit,
    SinceLastVisit:
      lastVisit === null
        ? null
        : { Scored: counts?.scored ?? 0, HighOrExceptional: counts?.high ?? 0 },
    TotalScored: counts?.total ?? 0,
    Top: top,
    LatestDataUpdateAt: update?.at ?? null,
  };
}
