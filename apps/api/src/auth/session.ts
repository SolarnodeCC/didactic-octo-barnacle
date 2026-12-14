import { type UserRole } from "@roi/models";

import { type SqlDatabase } from "../sql.js";
import { type AuthConfig } from "./config.js";
import { clearSessionCookie, readCookie, SESSION_COOKIE, sessionCookie } from "./cookies.js";
import { OrgScope } from "./scoped.js";
import { constantTimeEqual, hashToken, newToken } from "./tokens.js";

/**
 * Sessions (REQ-ACC-004 AC4, REQ-ACC-006 AC2). The cookie holds a random token; the database
 * holds only its hash. A session belongs to a user, or to an invited person who can only create
 * the account (REQ-ACC-003 AC1). It ends at its absolute expiry, after the idle time, when the user
 * is deactivated, or on sign-out; deactivation ends it at once, so the next request is refused.
 */

/** `last_seen_at` is written at most this often, to keep reads from writing on every request. */
const LAST_SEEN_STEP_MS = 5 * 60 * 1000;

export type UserPrincipal = {
  Kind: "user";
  SessionId: string;
  OrganizationId: string;
  UserId: string;
  Email: string;
  Name: string;
  Role: UserRole;
  CreatedAt: string;
};

export type InvitedPrincipal = {
  Kind: "invited";
  SessionId: string;
  OrganizationId: string;
  InvitationId: string;
  Email: string;
  Role: UserRole;
};

export type Principal = UserPrincipal | InvitedPrincipal;

type SessionRow = {
  id: string;
  organization_id: string;
  token_hash: string;
  user_id: string | null;
  invitation_id: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  user_email: string | null;
  user_name: string | null;
  user_role: UserRole | null;
  user_status: string | null;
  user_created_at: string | null;
  invitation_email: string | null;
  invitation_role: UserRole | null;
  invitation_status: string | null;
  invitation_expires_at: string | null;
};

export type SessionDeps = { Db: SqlDatabase; Config: AuthConfig; Now: () => number };

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (value: string) => Date.parse(value);

/**
 * The principal of a request, or null. The lookup by token hash is the one read of a user-owned
 * table without an organization filter: it is how the organization is found.
 */
export async function authenticate(request: Request, deps: SessionDeps): Promise<Principal | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (token === null || token.length > 100) {
    return null;
  }
  const tokenHash = await hashToken(token);
  const row = await deps.Db.prepare(
    `SELECT s.id, s.organization_id, s.token_hash, s.user_id, s.invitation_id, s.created_at,
            s.last_seen_at, s.expires_at,
            u.email AS user_email, u.name AS user_name, u.role AS user_role,
            u.status AS user_status, u.created_at AS user_created_at,
            i.email AS invitation_email, i.role AS invitation_role,
            i.status AS invitation_status, i.expires_at AS invitation_expires_at
     FROM user_session s
     LEFT JOIN app_user u ON u.id = s.user_id
     LEFT JOIN invitation i ON i.id = s.invitation_id
     WHERE s.token_hash = ? AND s.ended_at IS NULL`,
  )
    .bind(tokenHash)
    .first<SessionRow>();
  if (row === null || !constantTimeEqual(row.token_hash, tokenHash)) {
    return null;
  }
  const now = deps.Now();
  if (ms(row.expires_at) <= now || ms(row.last_seen_at) + deps.Config.SessionIdleMs <= now) {
    return null;
  }
  const scope = new OrgScope(deps.Db, row.organization_id);
  if (now - ms(row.last_seen_at) >= LAST_SEEN_STEP_MS) {
    await scope.run(
      "UPDATE user_session SET last_seen_at = ? WHERE organization_id = :org AND id = ?",
      iso(now),
      row.id,
    );
  }
  if (row.user_id !== null) {
    if (row.user_status !== "active" || row.user_role === null) {
      return null;
    }
    // An admin session lasts at most the admin lifetime, also when the role changed later.
    if (
      row.user_role === "admin" &&
      ms(row.created_at) + deps.Config.AdminSessionAbsoluteMs <= now
    ) {
      return null;
    }
    return {
      Kind: "user",
      SessionId: row.id,
      OrganizationId: row.organization_id,
      UserId: row.user_id,
      Email: row.user_email ?? "",
      Name: row.user_name ?? "",
      Role: row.user_role,
      CreatedAt: row.user_created_at ?? "",
    };
  }
  if (
    row.invitation_id === null ||
    row.invitation_status !== "pending" ||
    row.invitation_role === null ||
    ms(row.invitation_expires_at ?? "") <= now
  ) {
    return null;
  }
  return {
    Kind: "invited",
    SessionId: row.id,
    OrganizationId: row.organization_id,
    InvitationId: row.invitation_id,
    Email: row.invitation_email ?? "",
    Role: row.invitation_role,
  };
}

/**
 * Starts a session and returns its cookie. The session that the request carried, if any, ends
 * first, so a new sign-in never reuses a session ID (session rotation, ADR 0153).
 */
export async function startSession(
  request: Request,
  deps: SessionDeps & { NewId: () => string },
  owner: { OrganizationId: string; UserId?: string; InvitationId?: string; Role: UserRole },
): Promise<string> {
  await endRequestSession(request, deps);
  const token = newToken();
  const now = deps.Now();
  const lifetime =
    owner.UserId !== undefined && owner.Role === "admin"
      ? Math.min(deps.Config.AdminSessionAbsoluteMs, deps.Config.SessionAbsoluteMs)
      : deps.Config.SessionAbsoluteMs;
  const device = (request.headers.get("User-Agent") ?? "").slice(0, 200) || null;
  await new OrgScope(deps.Db, owner.OrganizationId).run(
    `INSERT INTO user_session (organization_id, id, token_hash, user_id, invitation_id, device,
       created_at, last_seen_at, expires_at)
     VALUES (:org, ?, ?, ?, ?, ?, ?, ?, ?)`,
    deps.NewId(),
    await hashToken(token),
    owner.UserId ?? null,
    owner.InvitationId ?? null,
    device,
    iso(now),
    iso(now),
    iso(now + lifetime),
  );
  return sessionCookie(token, Math.floor(lifetime / 1000));
}

/** Ends the session the request carries, if any, and returns the cookie that clears it. */
export async function endRequestSession(
  request: Request,
  deps: { Db: SqlDatabase; Now: () => number },
): Promise<string> {
  const token = readCookie(request, SESSION_COOKIE);
  if (token !== null && token.length <= 100) {
    await deps.Db.prepare(
      "UPDATE user_session SET ended_at = ? WHERE token_hash = ? AND ended_at IS NULL",
    )
      .bind(iso(deps.Now()), await hashToken(token))
      .run();
  }
  return clearSessionCookie();
}
