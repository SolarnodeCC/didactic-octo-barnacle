import {
  ActivateScoreModelRequestSchema,
  RescoreCountsSchema,
  RescoreFailureSchema,
  RescoreRequestSchema,
  type RescoreJob,
  type ScoreModelsResponse,
} from "@roi/models";
import { z } from "zod";

import { type AuthDeps } from "./deps.js";
import { type Body, fail, iso, json, parse } from "./http.js";
import { OrgScope } from "./scoped.js";
import { type UserPrincipal } from "./session.js";

/**
 * Rescore and the active score model (REQ-ADM-003, ADR 0170). `score_model`, `score`,
 * `rescore_job`, and `opportunity` belong to the deployment; only the audit event belongs to
 * the organization. The pipeline Worker's recovery cron does the scoring.
 */

const CountsSchema = RescoreCountsSchema.partial();
const FailuresSchema = z.array(RescoreFailureSchema);

type JobRow = {
  id: string;
  version: string;
  status: "running" | "complete";
  counts_json: string;
  failures_json: string;
  created_at: string;
  ended_at: string | null;
};

function jobView(row: JobRow): RescoreJob {
  const counts = CountsSchema.parse(JSON.parse(row.counts_json));
  return {
    Id: row.id,
    ScoreModelVersion: row.version,
    Status: row.status,
    CreatedAt: row.created_at,
    EndedAt: row.ended_at,
    Counts: {
      Rescored: counts.Rescored ?? 0,
      Incomplete: counts.Incomplete ?? 0,
      Failed: counts.Failed ?? 0,
    },
    Failures: FailuresSchema.parse(JSON.parse(row.failures_json)),
  };
}

/** Per model: the opportunities with a current score that also have a score under it. */
export const COVERAGE_SQL = `
SELECT m.id, m.version, m.active,
       (SELECT COUNT(*) FROM opportunity o
        WHERE o.current_score_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM score s
                      WHERE s.opportunity_id = o.id AND s.score_model_id = m.id)) AS covered
FROM score_model m ORDER BY m.version`;

export const SCORED_SQL =
  "SELECT COUNT(*) AS n FROM opportunity WHERE current_score_id IS NOT NULL";

export const JOBS_SQL = `
SELECT j.id, m.version, j.status, j.counts_json, j.failures_json, j.created_at, j.ended_at
FROM rescore_job j JOIN score_model m ON m.id = j.score_model_id
ORDER BY j.created_at DESC LIMIT 10`;

/**
 * Every ranking reads the current score, so all of them move to the new model at once. An
 * opportunity scored between the coverage check and this update keeps its score until the
 * next rescore rather than losing it.
 */
export const REPOINT_SQL = `
UPDATE opportunity SET updated_at = ?, current_score_id = COALESCE((
  SELECT s.id FROM score s
  WHERE s.opportunity_id = opportunity.id AND s.score_model_id = ?
  ORDER BY s.created_at DESC, s.id DESC LIMIT 1), current_score_id)
WHERE current_score_id IS NOT NULL`;

type ModelRow = { id: string; version: string; active: number; covered: number };

async function coverage(deps: AuthDeps): Promise<{ Scored: number; Models: ModelRow[] }> {
  const scored = await deps.Db.prepare(SCORED_SQL).first<{ n: number }>();
  const models = (await deps.Db.prepare(COVERAGE_SQL).all<ModelRow>()).results;
  return { Scored: scored?.n ?? 0, Models: models };
}

async function scoreModels(deps: AuthDeps): Promise<ScoreModelsResponse> {
  const { Scored, Models } = await coverage(deps);
  const jobs = (await deps.Db.prepare(JOBS_SQL).all<JobRow>()).results;
  return {
    Scored,
    Models: Models.map((row) => ({
      Version: row.version,
      Active: row.active === 1,
      Covered: row.covered,
    })),
    Jobs: jobs.map(jobView),
  };
}

/** The routes of this module; null for any other request, which the admin router handles. */
export async function adminScoring(
  method: string,
  path: string,
  body: Body | null,
  admin: UserPrincipal,
  deps: AuthDeps,
): Promise<Response | null> {
  if (path === "/admin/score-models" && method === "GET") {
    return json(await scoreModels(deps));
  }
  const scope = new OrgScope(deps.Db, admin.OrganizationId);
  const now = iso(deps.Now());

  if (path === "/admin/opportunities/rescore" && method === "POST" && body !== null) {
    const parsed = parse(RescoreRequestSchema, body.Fields);
    if (parsed instanceof Response) return parsed;
    const model = await deps.Db.prepare("SELECT id FROM score_model WHERE version = ?")
      .bind(parsed.ScoreModelVersion)
      .first<{ id: string }>();
    if (model === null) return fail("not_found", "There is no score model with this version.");
    const running = await deps.Db.prepare(
      "SELECT id FROM rescore_job WHERE status = 'running'",
    ).first<{ id: string }>();
    if (running !== null) return fail("conflict", "A rescore is already running.");
    const jobId = `rsj_${deps.NewId()}`;
    await scope.batch([
      deps.Db.prepare(
        `INSERT INTO rescore_job (id, score_model_id, status, requested_by, created_at, updated_at)
         VALUES (?, ?, 'running', ?, ?, ?)`,
      ).bind(jobId, model.id, admin.UserId, now, now),
      scope.prepare(
        `INSERT INTO audit_event (organization_id, id, actor_id_opaque, action, created_at, meta_json)
         VALUES (:org, ?, ?, 'scores.rescore_started', ?, ?)`,
        deps.NewId(),
        admin.UserId,
        now,
        JSON.stringify({ TargetId: jobId }),
      ),
    ]);
    return json({ JobId: jobId }, 202);
  }

  if (path === "/admin/score-models/active" && method === "PATCH" && body !== null) {
    const parsed = parse(ActivateScoreModelRequestSchema, body.Fields);
    if (parsed instanceof Response) return parsed;
    const { Scored, Models } = await coverage(deps);
    const target = Models.find((model) => model.version === parsed.Version);
    if (target === undefined) {
      return fail("not_found", "There is no score model with this version.");
    }
    if (target.active === 1) return fail("conflict", "This score model is already active.");
    const running = await deps.Db.prepare(
      "SELECT id FROM rescore_job WHERE status = 'running'",
    ).first<{ id: string }>();
    if (running !== null) return fail("conflict", "Wait until the running rescore completes.");
    if (target.covered < Scored) {
      return fail(
        "conflict",
        `Rescore under ${parsed.Version} first: ${Scored - target.covered} scored opportunities have no score under it.`,
      );
    }
    await scope.batch([
      deps.Db.prepare("UPDATE score_model SET active = CASE WHEN id = ? THEN 1 ELSE 0 END").bind(
        target.id,
      ),
      deps.Db.prepare(REPOINT_SQL).bind(now, target.id),
      scope.prepare(
        `INSERT INTO audit_event (organization_id, id, actor_id_opaque, action, created_at, meta_json)
         VALUES (:org, ?, ?, 'score_model.activated', ?, ?)`,
        deps.NewId(),
        admin.UserId,
        now,
        JSON.stringify({ TargetId: parsed.Version }),
      ),
    ]);
    return json({ Version: parsed.Version, Active: true });
  }
  return null;
}
