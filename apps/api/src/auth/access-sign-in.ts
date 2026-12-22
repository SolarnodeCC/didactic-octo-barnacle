import { ACCESS_HEADER, type AccessIdentity } from "@roi/access";
import { type UserRole } from "@roi/models";

import { type AuthDeps } from "./deps.js";
import { audit, clientIp, fail, HEADERS, iso } from "./http.js";
import { insertInvitation } from "./invitations.js";
import { AUTH_LIMITS } from "./limits.js";
import { OrgScope } from "./scoped.js";
import { startSession } from "./session.js";

/** Checks an Access token; null when the token or the configuration is not valid. */
export type AccessCheck = (token: string | null) => Promise<AccessIdentity | null>;

/** Where Cloudflare Access ends its own session, on every hostname it protects. */
export const ACCESS_LOGOUT_PATH = "/cdn-cgi/access/logout";

const REFUSED_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>No access</title></head>
<body><h1>No access</h1><p>This address has no account here.</p><p><a href="${ACCESS_LOGOUT_PATH}">Sign out and use another address</a></p></body></html>`;

type Owner = { OrganizationId: string; UserId?: string; InvitationId?: string; Role: UserRole };

/**
 * `GET /auth/access` (REQ-NFR-007 AC5, ADR 0194): Cloudflare Access has verified the address, so
 * no email is sent. An active user gets a session. The bootstrap administrator of an organization
 * without users gets an invited session and creates the account on the usual screen, which records
 * the acceptance of the terms. Everyone else is refused. The token is verified here again,
 * whatever the dashboard did.
 */
export async function accessSignIn(
  request: Request,
  check: AccessCheck,
  deps: AuthDeps,
): Promise<Response> {
  const failuresKey = `access-failure:ip:${clientIp(request)}`;
  if (await deps.Limiter.over(failuresKey, AUTH_LIMITS.TokenFailuresPerIp)) {
    return fail("rate_limited", "Too many attempts. Try again later.");
  }
  const identity = await check(request.headers.get(ACCESS_HEADER));
  const email = identity?.Email ?? null;
  const owner = email === null ? null : await sessionOwner(email, deps);
  if (owner === null) {
    await deps.Limiter.hit(failuresKey, AUTH_LIMITS.TokenFailuresPerIp);
    deps.Log("auth.access_refused", { Reason: email === null ? "token" : "address" });
    return new Response(REFUSED_PAGE, {
      status: 403,
      headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" },
    });
  }
  const cookie = await startSession(request, deps, owner);
  const headers = new Headers({
    ...HEADERS,
    Location: owner.UserId === undefined ? "/welcome" : "/",
  });
  headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

async function sessionOwner(email: string, deps: AuthDeps): Promise<Owner | null> {
  const organizationId = deps.Config.OrganizationId;
  const scope = new OrgScope(deps.Db, organizationId);
  const user = await scope.first<{ id: string; role: UserRole; status: string }>(
    "SELECT id, role, status FROM app_user WHERE organization_id = :org AND email = ?",
    email,
  );
  if (user !== null) {
    if (user.status !== "active") return null;
    await audit(scope, deps, user.id, "sign-in", null);
    return { OrganizationId: organizationId, UserId: user.id, Role: user.role };
  }
  if (email !== deps.Config.BootstrapAdminEmail) return null;
  const users = await scope.first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM app_user WHERE organization_id = :org",
  );
  if (users === null || users.n > 0) return null;
  const pending = await scope.first<{ id: string }>(
    `SELECT id FROM invitation
     WHERE organization_id = :org AND email = ? AND role = 'admin' AND status = 'pending'
       AND expires_at > ?
     ORDER BY created_at DESC LIMIT 1`,
    email,
    iso(deps.Now()),
  );
  let invitationId = pending?.id;
  if (invitationId === undefined) {
    // The invitation's own token is never sent, so only this route can open it.
    invitationId = (await insertInvitation(scope, deps, email, "admin", null)).Id;
    await audit(scope, deps, null, "invitation.bootstrap", invitationId);
  }
  return { OrganizationId: organizationId, InvitationId: invitationId, Role: "admin" };
}
