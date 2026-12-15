import { UpdateMeRequestSchema, type MeResponse, type SessionView } from "@roi/models";

import { type AuthDeps } from "./deps.js";
import { audit, fail, iso, json, parse, type Body } from "./http.js";
import { OrgScope } from "./scoped.js";
import { endRequestSession, type UserPrincipal } from "./session.js";

/**
 * Account settings and deletion of a signed-in user (REQ-ACC-008, REQ-ACC-010, ADR 0154):
 * `PATCH /auth/me`, `GET /auth/me/sessions`, `POST /auth/me/sessions/revoke-others`, and
 * `DELETE /auth/me`. Every statement is scoped to the user's organization.
 */

const RECENT_SESSIONS = 20;

/** `PATCH /auth/me`: the name only; the address and the role stay (REQ-ACC-010 AC1). */
export async function updateMe(body: Body, user: UserPrincipal, deps: AuthDeps): Promise<Response> {
  const parsed = parse(UpdateMeRequestSchema, body.Fields);
  if (parsed instanceof Response) return parsed;
  const scope = new OrgScope(deps.Db, user.OrganizationId);
  await scope.run(
    "UPDATE app_user SET name = ?, updated_at = ? WHERE organization_id = :org AND id = ?",
    parsed.Name,
    iso(deps.Now()),
    user.UserId,
  );
  const response: MeResponse = {
    Kind: "user",
    OrganizationId: user.OrganizationId,
    User: {
      Id: user.UserId,
      Email: user.Email,
      Name: parsed.Name,
      Role: user.Role,
      Status: "active",
      CreatedAt: user.CreatedAt,
    },
  };
  return json(response);
}

/** `GET /auth/me/sessions`: the recent sign-ins with time and device (REQ-ACC-010 AC2). */
export async function listSessions(user: UserPrincipal, deps: AuthDeps): Promise<Response> {
  const scope = new OrgScope(deps.Db, user.OrganizationId);
  const now = deps.Now();
  const rows = await scope.all<{
    id: string;
    device: string | null;
    created_at: string;
    last_seen_at: string;
    expires_at: string;
    ended_at: string | null;
  }>(
    `SELECT id, device, created_at, last_seen_at, expires_at, ended_at FROM user_session
     WHERE organization_id = :org AND user_id = ? ORDER BY created_at DESC LIMIT ?`,
    user.UserId,
    RECENT_SESSIONS,
  );
  const sessions: SessionView[] = rows.map((row) => ({
    CreatedAt: row.created_at,
    LastSeenAt: row.last_seen_at,
    Device: row.device,
    Current: row.id === user.SessionId,
    Active:
      row.ended_at === null &&
      Date.parse(row.expires_at) > now &&
      Date.parse(row.last_seen_at) + deps.Config.SessionIdleMs > now,
  }));
  return json({ Sessions: sessions });
}

/** `POST /auth/me/sessions/revoke-others`: ends every session but this one (REQ-ACC-010 AC3). */
export async function revokeOtherSessions(user: UserPrincipal, deps: AuthDeps): Promise<Response> {
  const scope = new OrgScope(deps.Db, user.OrganizationId);
  await scope.run(
    `UPDATE user_session SET ended_at = ?
     WHERE organization_id = :org AND user_id = ? AND id <> ? AND ended_at IS NULL`,
    iso(deps.Now()),
    user.UserId,
    user.SessionId,
  );
  await audit(scope, deps, user.UserId, "sessions.revoked_others", user.UserId);
  return json(null, 204);
}

/**
 * `DELETE /auth/me` (REQ-ACC-008): removes the name, the address, the sessions, the sign-in links,
 * and the invitations to the address; invitations the user sent keep no reference to them. The
 * audit log keeps the opaque user ID only. The last active administrator cannot delete their
 * account (REQ-ACC-006 AC3).
 */
export async function deleteMe(
  request: Request,
  user: UserPrincipal,
  deps: AuthDeps,
): Promise<Response> {
  const scope = new OrgScope(deps.Db, user.OrganizationId);
  if (user.Role === "admin") {
    const admins = await scope.first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM app_user WHERE organization_id = :org AND role = 'admin' AND status = 'active'",
    );
    if ((admins?.n ?? 0) <= 1) {
      return fail("conflict", "The last active administrator cannot delete their account.");
    }
  }
  await scope.batch([
    // Score reviews and decisions keep the record with a deleted-user marker (REQ-ACC-008 AC2).
    scope.prepare(
      "UPDATE score_review SET user_id = NULL WHERE organization_id = :org AND user_id = ?",
      user.UserId,
    ),
    scope.prepare(
      "UPDATE opportunity_decision SET user_id = NULL WHERE organization_id = :org AND user_id = ?",
      user.UserId,
    ),
    scope.prepare(
      "UPDATE admin_action SET user_id = NULL WHERE organization_id = :org AND user_id = ?",
      user.UserId,
    ),
    scope.prepare(
      "UPDATE invitation SET invited_by = NULL WHERE organization_id = :org AND invited_by = ?",
      user.UserId,
    ),
    // A rescore job is the deployment's, not the organization's; it keeps no reference either.
    deps.Db.prepare("UPDATE rescore_job SET requested_by = NULL WHERE requested_by = ?").bind(
      user.UserId,
    ),
    scope.prepare(
      `DELETE FROM user_session WHERE organization_id = :org
       AND (user_id = ? OR invitation_id IN (SELECT id FROM invitation
         WHERE organization_id = :org AND (accepted_user_id = ? OR email = ?)))`,
      user.UserId,
      user.UserId,
      user.Email,
    ),
    scope.prepare(
      `DELETE FROM sign_in_link WHERE organization_id = :org
       AND (user_id = ? OR invitation_id IN (SELECT id FROM invitation
         WHERE organization_id = :org AND (accepted_user_id = ? OR email = ?)))`,
      user.UserId,
      user.UserId,
      user.Email,
    ),
    scope.prepare(
      "DELETE FROM invitation WHERE organization_id = :org AND (accepted_user_id = ? OR email = ?)",
      user.UserId,
      user.Email,
    ),
    scope.prepare("DELETE FROM app_user WHERE organization_id = :org AND id = ?", user.UserId),
  ]);
  await audit(scope, deps, user.UserId, "account.deleted", user.UserId);
  const cookie = await endRequestSession(request, deps);
  return json(null, 204, [cookie]);
}
