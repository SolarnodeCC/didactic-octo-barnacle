import {
  RESCORE_FAILURES_KEPT,
  RescoreCountsSchema,
  RescoreFailureSchema,
  type RescoreCounts,
  type RescoreFailure,
} from "@roi/models";
import { scoreOpportunity } from "@roi/scoring";
import { z } from "zod";

import { scoreModelOf, storedScoringInput, type ScoreModelRow } from "./pipeline.js";
import { parseJsonWith } from "../parse-json.js";
import { type PipelineDeps } from "../queue/deps.js";

/**
 * Rescore under a score model version (REQ-ADM-003, ADR 0170). An admin starts a `rescore_job`;
 * each recovery cron scores the next batch of scored opportunities from their stored candidate,
 * agent outputs, and evidence, with no model call (AC1), and writes a new score under the job's
 * model; earlier scores stay (AC2). The opportunity's current score moves to the new one only when
 * the job's model is the active one, so a ranking never mixes versions (AC3). The job row keeps
 * the counts and the first failures: its run report (AC4).
 */

/** Opportunities per recovery cron. */
export const RESCORE_BATCH = 200;

const FailuresSchema = z.array(RescoreFailureSchema);

type JobRow = {
  id: string;
  cursor: string | null;
  counts_json: string;
  failures_json: string;
  model_id: string;
  version: string;
  weights_json: string;
  derivation_rule_version: string;
  currency_rates_json: string;
  active: number;
};

export async function continueRescoreJob(
  deps: Pick<PipelineDeps, "Db" | "Now" | "NewId" | "Log">,
  limit: number = RESCORE_BATCH,
): Promise<RescoreCounts | null> {
  const db = deps.Db;
  const job = await db
    .prepare(
      `SELECT j.id, j.cursor, j.counts_json, j.failures_json, m.id AS model_id, m.version,
              m.weights_json, m.derivation_rule_version, m.currency_rates_json, m.active
       FROM rescore_job j JOIN score_model m ON m.id = j.score_model_id
       WHERE j.status = 'running'`,
    )
    .first<JobRow>();
  if (job === null) return null;
  const counts = parseJsonWith(
    RescoreCountsSchema.partial(),
    job.counts_json,
    "rescore_job.counts_json",
  );
  const total: RescoreCounts = {
    Rescored: counts.Rescored ?? 0,
    Incomplete: counts.Incomplete ?? 0,
    Failed: counts.Failed ?? 0,
  };
  const failures: RescoreFailure[] = parseJsonWith(
    FailuresSchema,
    job.failures_json,
    "rescore_job.failures_json",
  );
  const modelRow: ScoreModelRow = {
    id: job.model_id,
    version: job.version,
    weights_json: job.weights_json,
    derivation_rule_version: job.derivation_rule_version,
    currency_rates_json: job.currency_rates_json,
  };
  const model = scoreModelOf(modelRow);
  const { results } = await db
    .prepare(
      `SELECT o.id, (SELECT pr.id FROM pipeline_run pr WHERE pr.candidate_id = o.candidate_id
                     ORDER BY pr.started_at DESC, pr.id DESC LIMIT 1) AS run_id
       FROM opportunity o
       WHERE o.current_score_id IS NOT NULL AND o.id > ?
       ORDER BY o.id LIMIT ?`,
    )
    .bind(job.cursor ?? "", limit)
    .all<{ id: string; run_id: string | null }>();
  const now = deps.Now();
  for (const row of results) {
    const fail = (reason: string) => {
      total.Failed += 1;
      if (failures.length < RESCORE_FAILURES_KEPT) {
        failures.push({ OpportunityId: row.id, Reason: reason.slice(0, 500) });
      }
    };
    try {
      if (row.run_id === null) {
        fail("no pipeline run");
        continue;
      }
      const input = await storedScoringInput(db, row.run_id);
      const result = scoreOpportunity(input, model);
      if (!result.Complete) {
        total.Incomplete += 1;
        continue;
      }
      const score = result.Score;
      const scoreId = `sc_${deps.NewId()}`;
      await db.batch([
        db
          .prepare(
            `INSERT INTO score (id, opportunity_id, score_model_id, categories_json,
               explanation_json, weighted_sum, final_score, band, estimate_based, readiness_json,
               created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            scoreId,
            row.id,
            job.model_id,
            JSON.stringify(score.Categories),
            JSON.stringify(score.Explanation),
            score.WeightedSum,
            score.FinalScore,
            score.Band,
            score.Labels.includes("estimate-based") ? 1 : 0,
            JSON.stringify(result.Readiness),
            now,
          ),
        // Only a score of the active model becomes current (AC3).
        db
          .prepare(
            `UPDATE opportunity SET current_score_id = ?, updated_at = ?
             WHERE id = ? AND EXISTS (SELECT 1 FROM score_model WHERE id = ? AND active = 1)`,
          )
          .bind(scoreId, now, row.id, job.model_id),
      ]);
      total.Rescored += 1;
    } catch (error) {
      fail(error instanceof Error ? error.message : "the opportunity could not be scored");
    }
  }
  const done = results.length < limit;
  await db
    .prepare(
      `UPDATE rescore_job SET cursor = ?, counts_json = ?, failures_json = ?, updated_at = ?,
         status = ?, ended_at = ?
       WHERE id = ?`,
    )
    .bind(
      results.at(-1)?.id ?? job.cursor,
      JSON.stringify(total),
      JSON.stringify(failures),
      now,
      done ? "complete" : "running",
      done ? now : null,
      job.id,
    )
    .run();
  deps.Log?.("rescore.batch", { jobId: job.id, ...total, done });
  return total;
}
