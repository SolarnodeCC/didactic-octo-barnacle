import {
  HideOpportunityRequestSchema,
  UnhideOpportunityRequestSchema,
  type HiddenNotice,
  type OpportunityVisibility,
} from "@roi/models";

import { type AuthDeps } from "./deps.js";
import { type Body, fail, iso, json, parse } from "./http.js";
import { OrgScope } from "./scoped.js";
import { type UserPrincipal } from "./session.js";

/**
 * Hide and unhide an opportunity (REQ-ADM-001, ADR 0165). Hiding takes it out of every list,
 * Home, the matrix, trends, and search; the rows stay. An opportunity that a retracted
 * publication hid stays hidden (REQ-DATA-008 AC2). Unhiding returns it to `complete` when it has
 * a score and to `incomplete` otherwise, so a rerun that finished while it was hidden counts.
 */

const ACTION = /^\/admin\/opportunities\/([A-Za-z0-9_-]{1,100})\/(hide|unhide)$/u;

type OpportunityState = {
  pipeline_status: "complete" | "incomplete" | "hidden";
  hidden_reason: string | null;
};

type HideRow = {
  reason: string | null;
  created_at: string;
  user_id: string | null;
  user_name: string | null;
};

/** Why an opportunity is hidden, or null when it is not (REQ-ADM-001 AC2). */
export async function hiddenNotice(
  scope: OrgScope,
  opportunityId: string,
): Promise<HiddenNotice | null> {
  const state = await scope.Db.prepare(
    "SELECT pipeline_status, hidden_reason FROM opportunity WHERE id = ?",
  )
    .bind(opportunityId)
    .first<OpportunityState>();
  if (state === null || state.pipeline_status !== "hidden") return null;
  if (state.hidden_reason === "retracted") {
    return { Cause: "retracted", Reason: null, HiddenAt: null, User: null };
  }
  const hide = await scope.first<HideRow>(
    `SELECT a.reason, a.created_at, u.id AS user_id, u.name AS user_name
     FROM admin_action a LEFT JOIN app_user u ON u.id = a.user_id
     WHERE a.organization_id = :org AND a.opportunity_id = ? AND a.action = 'hide'
     ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1`,
    opportunityId,
  );
  if (hide === null) return { Cause: "admin", Reason: null, HiddenAt: null, User: null };
  return {
    Cause: "admin",
    Reason: hide.reason,
    HiddenAt: hide.created_at,
    // Null once the admin deleted their account (REQ-ACC-008 AC2).
    User:
      hide.user_id === null || hide.user_name === null
        ? null
        : { Id: hide.user_id, Name: hide.user_name },
  };
}

async function visibility(scope: OrgScope, opportunityId: string): Promise<OpportunityVisibility> {
  const state = await scope.Db.prepare("SELECT pipeline_status FROM opportunity WHERE id = ?")
    .bind(opportunityId)
    .first<{ pipeline_status: OpportunityVisibility["PipelineStatus"] }>();
  return {
    OpportunityId: opportunityId,
    PipelineStatus: state?.pipeline_status ?? "hidden",
    Hidden: await hiddenNotice(scope, opportunityId),
  };
}

/** Null when the path is not one of these routes. */
export async function adminOpportunity(
  method: string,
  path: string,
  body: Body | null,
  admin: UserPrincipal,
  deps: AuthDeps,
): Promise<Response | null> {
  const match = ACTION.exec(path);
  if (match === null) return null;
  if (method !== "POST" || body === null) {
    return fail("method_not_allowed", "only POST is allowed here");
  }
  const id = match[1] ?? "";
  const hide = match[2] === "hide";
  const request = parse(
    hide ? HideOpportunityRequestSchema : UnhideOpportunityRequestSchema,
    body.Fields,
  );
  if (request instanceof Response) return request;

  const scope = new OrgScope(deps.Db, admin.OrganizationId);
  const state = await deps.Db.prepare(
    "SELECT pipeline_status, hidden_reason FROM opportunity WHERE id = ?",
  )
    .bind(id)
    .first<OpportunityState>();
  if (state === null) return fail("not_found", "no such opportunity");
  if (hide && state.pipeline_status === "hidden") {
    return fail("conflict", "This opportunity is already hidden.");
  }
  if (!hide && state.pipeline_status !== "hidden") {
    return fail("conflict", "This opportunity is not hidden.");
  }
  if (!hide && state.hidden_reason === "retracted") {
    return fail(
      "conflict",
      "Its publication was retracted, so this opportunity stays hidden (REQ-DATA-008).",
    );
  }

  const now = iso(deps.Now());
  const update = hide
    ? deps.Db.prepare(
        `UPDATE opportunity SET pipeline_status = 'hidden', updated_at = ?
         WHERE id = ? AND pipeline_status <> 'hidden'`,
      ).bind(now, id)
    : deps.Db.prepare(
        `UPDATE opportunity
         SET pipeline_status = CASE WHEN current_score_id IS NULL THEN 'incomplete' ELSE 'complete' END,
             updated_at = ?
         WHERE id = ? AND pipeline_status = 'hidden' AND hidden_reason IS NULL`,
      ).bind(now, id);
  await scope.batch([
    update,
    scope.prepare(
      `INSERT INTO admin_action (organization_id, id, opportunity_id, user_id, action, reason, created_at)
       VALUES (:org, ?, ?, ?, ?, ?, ?)`,
      deps.NewId(),
      id,
      admin.UserId,
      hide ? "hide" : "unhide",
      request.Reason ?? null,
      now,
    ),
    // Opaque IDs only; the reason stays in admin_action (REQ-ACC-009).
    scope.prepare(
      `INSERT INTO audit_event (organization_id, id, actor_id_opaque, action, created_at, meta_json)
       VALUES (:org, ?, ?, ?, ?, ?)`,
      deps.NewId(),
      admin.UserId,
      hide ? "opportunity.hidden" : "opportunity.unhidden",
      now,
      JSON.stringify({ TargetId: id }),
    ),
  ]);
  return json(await visibility(scope, id));
}
