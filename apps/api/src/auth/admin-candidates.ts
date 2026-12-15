import {
  PipelineStepNameSchema,
  RerunCandidateRequestSchema,
  stepSources,
  type RerunCandidateResponse,
  type RunLink,
} from "@roi/models";
import { z } from "zod";

import { type AuthDeps } from "./deps.js";
import { type Body, fail, iso, json, parse } from "./http.js";
import { OrgScope } from "./scoped.js";
import { type UserPrincipal } from "./session.js";

/**
 * Rerun a candidate (REQ-ADM-002, ADR 0166): a new pipeline run that, by default, reuses the
 * completed steps of the latest run and so starts at the first failed step; `FromStart` reruns
 * every step and is required for a complete candidate. The new run starts as a candidate
 * Workflow instance of the pipeline Worker. Earlier runs, outputs, and scores stay.
 */

const RERUN = /^\/admin\/candidates\/([A-Za-z0-9_-]{1,100})\/rerun$/u;

const StepNamesSchema = z.array(PipelineStepNameSchema);

type CandidateRow = {
  id: string;
  hidden_reason: string | null;
  retracted: number;
  opportunity_id: string | null;
};

type RunRow = {
  id: string;
  status: "running" | "complete" | "incomplete";
  rerun_of: string | null;
  reuse_completed: number;
  completed: string;
};

const RUNS_SQL = `
SELECT pr.id, pr.status, pr.rerun_of, pr.reuse_completed,
       (SELECT json_group_array(ps.step_name) FROM pipeline_step ps
        WHERE ps.pipeline_run_id = pr.id AND ps.status = 'complete') AS completed
FROM pipeline_run pr
WHERE pr.candidate_id = ?
ORDER BY pr.started_at DESC, pr.id DESC`;

/** The day's model budget is spent when its stored spend reached its limit (REQ-NFR-005). */
async function budgetSpent(deps: AuthDeps, day: string): Promise<boolean> {
  const row = await deps.Db.prepare(
    "SELECT limit_amount, spent_amount FROM budget_day WHERE day = ?",
  )
    .bind(day)
    .first<{ limit_amount: number; spent_amount: number }>();
  return row !== null && row.spent_amount >= row.limit_amount;
}

/** Null when the path is not this route. */
export async function adminCandidate(
  method: string,
  path: string,
  body: Body | null,
  admin: UserPrincipal,
  deps: AuthDeps,
): Promise<Response | null> {
  const match = RERUN.exec(path);
  if (match === null) return null;
  if (method !== "POST" || body === null) {
    return fail("method_not_allowed", "only POST is allowed here");
  }
  const request = parse(RerunCandidateRequestSchema, body.Fields);
  if (request instanceof Response) return request;
  const candidateId = match[1] ?? "";

  const candidate = await deps.Db.prepare(
    `SELECT c.id, c.hidden_reason, p.retracted, o.id AS opportunity_id
     FROM candidate c
     JOIN publication p ON p.id = c.publication_id
     LEFT JOIN opportunity o ON o.candidate_id = c.id
     WHERE c.id = ?`,
  )
    .bind(candidateId)
    .first<CandidateRow>();
  if (candidate === null) return fail("not_found", "no such candidate");
  if (candidate.retracted === 1 || candidate.hidden_reason !== null) {
    return fail("conflict", "Its publication was retracted, so this candidate is not run again.");
  }
  const runs = (await deps.Db.prepare(RUNS_SQL).bind(candidateId).all<RunRow>()).results;
  const latest = runs[0];
  if (latest === undefined || candidate.opportunity_id === null) {
    return fail("conflict", "This candidate has not started yet; the pipeline starts it.");
  }
  if (latest.status === "running") {
    return fail("conflict", "A run of this candidate is in progress. Wait for it to end.");
  }
  const fromStart = request.FromStart === true;
  if (latest.status === "complete" && !fromStart) {
    return fail(
      "conflict",
      "This candidate is complete. To run it again, choose to rerun every step from the first.",
    );
  }
  if (await budgetSpent(deps, iso(deps.Now()).slice(0, 10))) {
    return fail("unavailable", "The daily model budget is reached. Try again tomorrow.");
  }
  if (deps.Runs === undefined || deps.Runs === null) {
    return fail("unavailable", "Reruns are not available in this environment.");
  }

  const links: RunLink[] = runs.map((run) => ({
    Id: run.id,
    RerunOf: run.rerun_of,
    ReusesCompleted: run.reuse_completed === 1,
    Completed: StepNamesSchema.parse(JSON.parse(run.completed)),
  }));
  const reused = fromStart ? [] : [...stepSources(links, latest.id).keys()];
  const runId = `pr_${deps.NewId()}`;
  const now = iso(deps.Now());
  const scope = new OrgScope(deps.Db, admin.OrganizationId);
  await scope.batch([
    deps.Db.prepare(
      `INSERT INTO pipeline_run (id, candidate_id, status, started_at, rerun_of, reuse_completed)
       VALUES (?, ?, 'running', ?, ?, ?)`,
    ).bind(runId, candidateId, now, latest.id, fromStart ? 0 : 1),
    scope.prepare(
      `INSERT INTO admin_action (organization_id, id, opportunity_id, user_id, action, reason, created_at)
       VALUES (:org, ?, ?, ?, 'rerun', ?, ?)`,
      deps.NewId(),
      candidate.opportunity_id,
      admin.UserId,
      request.Reason ?? null,
      now,
    ),
    // Opaque IDs only (REQ-ACC-009).
    scope.prepare(
      `INSERT INTO audit_event (organization_id, id, actor_id_opaque, action, created_at, meta_json)
       VALUES (:org, ?, ?, 'candidate.rerun', ?, ?)`,
      deps.NewId(),
      admin.UserId,
      now,
      JSON.stringify({ TargetId: candidateId }),
    ),
  ]);
  try {
    await deps.Runs.start(runId);
  } catch {
    // The run never started: close it, so the next rerun is not refused as in progress.
    await deps.Db.prepare(
      "UPDATE pipeline_run SET status = 'incomplete', ended_at = ? WHERE id = ? AND status = 'running'",
    )
      .bind(now, runId)
      .run();
    deps.Log("admin.rerun_not_started", { PipelineRunId: runId });
    return fail("unavailable", "The pipeline could not start the rerun. Try again later.");
  }
  const response: RerunCandidateResponse = {
    CandidateId: candidateId,
    PipelineRunId: runId,
    RerunOf: latest.id,
    Reused: reused,
  };
  return json(response, 202);
}
