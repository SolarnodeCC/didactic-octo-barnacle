import {
  AdminRunResponseSchema,
  DsarResponseSchema,
  EraseAuthorRequestSchema,
  ReplayQueueRequestSchema,
  type SessionView,
} from "@roi/models";

import { type AuthDeps } from "./deps.js";
import { eraseAuthor } from "./erase.js";
import { audit, fail, iso, json, parse, type Body } from "./http.js";
import { replayDeadLetter } from "./replay.js";
import { OrgScope } from "./scoped.js";
import { type UserPrincipal } from "./session.js";

/**
 * The remaining admin routes of phase 4: replay a dead letter, export one user's data, erase
 * an author, and read one run report (REQ-DATA-011, REQ-NFR-016, REQ-NFR-019, ADR 0030).
 */

const DSAR = /^\/admin\/dsar\/([A-Za-z0-9_-]{1,100})$/u;
const ERASE = /^\/admin\/authors\/([A-Za-z0-9_-]{1,100})\/erase$/u;
const RUN = /^\/admin\/runs\/([A-Za-z0-9_-]{1,100})$/u;

function parseJson(text: string | null): unknown {
  if (text === null || text === "") return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return null;
  }
}

async function dsar(userId: string, admin: UserPrincipal, deps: AuthDeps): Promise<Response> {
  const scope = new OrgScope(deps.Db, admin.OrganizationId);
  const user = await scope.first<{
    id: string;
    name: string;
    email: string;
    role: "viewer" | "analyst" | "admin";
    status: "active" | "deactivated";
    created_at: string;
  }>(
    "SELECT id, name, email, role, status, created_at FROM app_user WHERE organization_id = :org AND id = ?",
    userId,
  );
  if (user === null) return fail("not_found", "no such user");
  const now = deps.Now();
  const sessions = await scope.all<{
    id: string;
    device: string | null;
    created_at: string;
    last_seen_at: string;
    expires_at: string;
    ended_at: string | null;
  }>(
    `SELECT id, device, created_at, last_seen_at, expires_at, ended_at FROM user_session
     WHERE organization_id = :org AND user_id = ? ORDER BY created_at DESC`,
    userId,
  );
  const reviews = await scope.all<{
    id: string;
    opportunity_id: string;
    score_id: string;
    state: "confirmed" | "disputed";
    reason: string | null;
    created_at: string;
  }>(
    `SELECT id, opportunity_id, score_id, state, reason, created_at FROM score_review
     WHERE organization_id = :org AND user_id = ? ORDER BY created_at DESC`,
    userId,
  );
  const decisions = await scope.all<{
    id: string;
    opportunity_id: string;
    score_id: string | null;
    status: "pursued" | "parked" | "rejected";
    note: string | null;
    created_at: string;
  }>(
    `SELECT id, opportunity_id, score_id, status, note, created_at FROM opportunity_decision
     WHERE organization_id = :org AND user_id = ? ORDER BY created_at DESC`,
    userId,
  );
  await audit(scope, deps, admin.UserId, "user.exported", userId);
  const sessionViews: SessionView[] = sessions.map((row) => ({
    CreatedAt: row.created_at,
    LastSeenAt: row.last_seen_at,
    Device: row.device,
    Current: false,
    Active:
      row.ended_at === null &&
      Date.parse(row.expires_at) > now &&
      Date.parse(row.last_seen_at) + deps.Config.SessionIdleMs > now,
  }));
  return json(
    DsarResponseSchema.parse({
      User: {
        Id: user.id,
        Name: user.name,
        Email: user.email,
        Role: user.role,
        Status: user.status,
        CreatedAt: user.created_at,
      },
      Sessions: sessionViews,
      Reviews: reviews.map((row) => ({
        Id: row.id,
        OpportunityId: row.opportunity_id,
        ScoreId: row.score_id,
        State: row.state,
        Reason: row.reason,
        CreatedAt: row.created_at,
      })),
      Decisions: decisions.map((row) => ({
        Id: row.id,
        OpportunityId: row.opportunity_id,
        ScoreId: row.score_id,
        Status: row.status,
        Note: row.note,
        CreatedAt: row.created_at,
      })),
    }),
  );
}

async function runReport(id: string, deps: AuthDeps): Promise<Response> {
  const processing = await deps.Db.prepare(
    "SELECT id, status, started_at, ended_at, report_json, counts_json, failures_json FROM processing_run WHERE id = ?",
  )
    .bind(id)
    .first<{
      id: string;
      status: string;
      started_at: string;
      ended_at: string | null;
      report_json: string | null;
      counts_json: string;
      failures_json: string;
    }>();
  if (processing !== null) {
    return json(
      AdminRunResponseSchema.parse({
        Id: processing.id,
        Kind: "processing",
        Status: processing.status,
        StartedAt: processing.started_at,
        EndedAt: processing.ended_at,
        Report: parseJson(processing.report_json) ?? {
          Counts: parseJson(processing.counts_json),
          Failures: parseJson(processing.failures_json),
        },
      }),
    );
  }
  const ingestion = await deps.Db.prepare(
    "SELECT id, status, started_at, ended_at, counts_json, failures_json FROM ingestion_run WHERE id = ?",
  )
    .bind(id)
    .first<{
      id: string;
      status: string;
      started_at: string;
      ended_at: string | null;
      counts_json: string;
      failures_json: string;
    }>();
  if (ingestion !== null) {
    return json(
      AdminRunResponseSchema.parse({
        Id: ingestion.id,
        Kind: "ingestion",
        Status: ingestion.status,
        StartedAt: ingestion.started_at,
        EndedAt: ingestion.ended_at,
        Report: {
          Counts: parseJson(ingestion.counts_json),
          Failures: parseJson(ingestion.failures_json),
        },
      }),
    );
  }
  const pipeline = await deps.Db.prepare(
    "SELECT id, status, started_at, ended_at FROM pipeline_run WHERE id = ?",
  )
    .bind(id)
    .first<{ id: string; status: string; started_at: string; ended_at: string | null }>();
  if (pipeline !== null) {
    return json(
      AdminRunResponseSchema.parse({
        Id: pipeline.id,
        Kind: "pipeline",
        Status: pipeline.status,
        StartedAt: pipeline.started_at,
        EndedAt: pipeline.ended_at,
        Report: null,
      }),
    );
  }
  const retention = await deps.Db.prepare(
    "SELECT id, status, started_at, ended_at, counts_json, failures_json FROM retention_run WHERE id = ?",
  )
    .bind(id)
    .first<{
      id: string;
      status: string;
      started_at: string;
      ended_at: string | null;
      counts_json: string;
      failures_json: string;
    }>();
  if (retention !== null) {
    return json(
      AdminRunResponseSchema.parse({
        Id: retention.id,
        Kind: "retention",
        Status: retention.status,
        StartedAt: retention.started_at,
        EndedAt: retention.ended_at,
        Report: {
          Counts: parseJson(retention.counts_json),
          Failures: parseJson(retention.failures_json),
        },
      }),
    );
  }
  return fail("not_found", "no such run");
}

/** Null when the path is not one of these routes. */
export async function adminOps(
  method: string,
  path: string,
  body: Body | null,
  admin: UserPrincipal,
  deps: AuthDeps,
): Promise<Response | null> {
  if (path === "/admin/queue/replay" && method === "POST" && body !== null) {
    const parsed = parse(ReplayQueueRequestSchema, body.Fields);
    if (parsed instanceof Response) return parsed;
    if (deps.Queues === undefined || deps.Queues === null) {
      return fail("unavailable", "queue replay is not available here");
    }
    try {
      const outcome = await replayDeadLetter(
        deps.Db,
        deps.Queues,
        parsed.MessageId,
        iso(deps.Now()),
      );
      if (outcome === "unknown-message") return fail("not_found", "no such message");
      if (outcome === "not-dead-lettered") {
        return fail("conflict", "this message is not dead-lettered");
      }
      await audit(
        new OrgScope(deps.Db, admin.OrganizationId),
        deps,
        admin.UserId,
        "queue.replayed",
        parsed.MessageId,
      );
      return json({ MessageId: parsed.MessageId, Outcome: outcome });
    } catch {
      return fail("unavailable", "the message could not be sent again");
    }
  }

  const dsarMatch = DSAR.exec(path);
  if (dsarMatch !== null && method === "GET") {
    return dsar(dsarMatch[1] ?? "", admin, deps);
  }

  const erase = ERASE.exec(path);
  if (erase !== null && method === "POST" && body !== null) {
    const parsed = parse(EraseAuthorRequestSchema, body.Fields);
    if (parsed instanceof Response) return parsed;
    if (deps.Erase === undefined || deps.Erase === null) {
      return fail("unavailable", "author erasure is not available here");
    }
    try {
      const outcome = await eraseAuthor(
        {
          Db: deps.Db,
          Documents: deps.Erase.Documents,
          Now: () => iso(deps.Now()),
          NewId: deps.NewId,
          HashAuthorId: deps.Erase.HashAuthorId,
        },
        erase[1] ?? "",
        { Reason: parsed.Reason, Actor: admin.UserId, OrganizationId: admin.OrganizationId },
      );
      if (outcome.Outcome === "not-found") return fail("not_found", "no such author");
      return json(outcome);
    } catch {
      return fail("unavailable", "author erasure is not available here");
    }
  }

  const run = RUN.exec(path);
  if (run !== null && method === "GET") {
    return runReport(run[1] ?? "", deps);
  }

  return null;
}
