import { candidateRunEnvelope, pacedDelaySeconds, type PipelineDeps } from "../queue/deps.js";
import { MAX_DELAY_SECONDS, SEND_BATCH_LIMIT } from "../queue/types.js";
import { addRunCounts } from "../recovery/redrive-repo.js";
import { dailyRunId } from "../store/processing-run-repo.js";

/**
 * Queues `candidate.run` for the day's best candidates that have no pipeline run yet
 * (REQ-PROC-007, ADR 0196): the highest triage score first, then the newest. Candidates that
 * were extracted before the rollout compete with new ones on the same terms.
 *
 * At most `candidate.daily_runs` first runs start a UTC day. Runs already started that day count,
 * so a repeated trigger does not start more; re-drives have their own cap, and an admin's rerun
 * is not counted. Message IDs are fixed, so a candidate queued twice is one run.
 *
 * Nothing is queued while the day's budget is used up (REQ-NFR-005 AC2), or while the search key
 * is missing: Market Analysis and Competition would fail after the earlier agents were paid for.
 *
 * The sends start after `startAfterSeconds`, when the day's paced extractions are out, because
 * both use the extraction model's request limit (ADR 0118).
 */
export async function queueCandidateRuns(
  deps: PipelineDeps,
  day: string,
  startAfterSeconds = 0,
): Promise<number> {
  const runs = deps.Candidate?.Runs;
  if (!runs || runs.DailyLimit <= 0) {
    return 0;
  }
  if (!runs.SearchReady) {
    deps.Log?.("candidate.queue_no_search_key", { day });
    return 0;
  }
  const usage = deps.Triage?.Call.Usage;
  if (usage && !(await usage.budgetAllows(day))) {
    deps.Log?.("candidate.queue_budget_stopped", { day });
    return 0;
  }
  const started = await deps.Db.prepare(
    "SELECT COUNT(*) AS n FROM pipeline_run WHERE rerun_of IS NULL AND substr(started_at, 1, 10) = ?",
  )
    .bind(day)
    .first<{ n: number }>();
  const room = runs.DailyLimit - (started?.n ?? 0);
  if (room <= 0) {
    return 0;
  }
  const { results } = await deps.Db.prepare(
    `SELECT c.id FROM candidate c
     JOIN publication p ON p.id = c.publication_id
     LEFT JOIN triage_decision td ON td.publication_id = c.publication_id
     WHERE c.hidden_reason IS NULL AND p.retracted = 0
       AND NOT EXISTS (SELECT 1 FROM pipeline_run pr WHERE pr.candidate_id = c.id)
     ORDER BY COALESCE(td.score, 0) DESC, c.created_at DESC, c.id
     LIMIT ?`,
  )
    .bind(room)
    .all<{ id: string }>();
  const runId = await dailyRunId(deps.Db, day, deps.Now(), deps.NewId);
  for (let start = 0; start < results.length; start += SEND_BATCH_LIMIT) {
    await runs.Queue.sendBatch(
      results.slice(start, start + SEND_BATCH_LIMIT).map((row, offset) => ({
        body: candidateRunEnvelope(row.id, runId),
        delaySeconds: Math.min(
          MAX_DELAY_SECONDS,
          startAfterSeconds + pacedDelaySeconds(start + offset, runs.PerMinute),
        ),
      })),
    );
  }
  await addRunCounts(deps.Db, runId, { CandidateRunsQueued: results.length });
  deps.Log?.("candidate.queued", { day, count: results.length });
  return results.length;
}
