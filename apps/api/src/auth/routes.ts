import {
  CreateAccountRequestSchema,
  CreateInvitationRequestSchema,
  LinkTokenSchema,
  SignInRequestSchema,
  UpdateUserRequestSchema,
  type AuditEventView,
  type InvitationDelivery,
  type InvitationState,
  type InvitationView,
  type MeResponse,
  type UserRole,
  type UserView,
} from "@roi/models";
import { accessSignIn } from "./access-sign-in.js";
import { deleteMe, listSessions, revokeOtherSessions, updateMe } from "./account.js";
import { adminCandidate } from "./admin-candidates.js";
import { adminPipeline } from "./admin-pipeline.js";
import { adminScoring } from "./admin-scoring.js";
import { adminUsage } from "./admin-usage.js";
import { adminOpportunity } from "./admin-opportunities.js";
import { adminOps } from "./admin-ops.js";
import { type AuthConfig } from "./config.js";
import { CSRF_COOKIE, csrfCookie, readCookie } from "./cookies.js";
import { type AuthDeps } from "./deps.js";
import {
  audit,
  auditTarget,
  clientIp,
  CSRF_MAX_AGE_SECONDS,
  deliver,
  fail,
  GENERIC_SIGN_IN,
  HEADERS,
  intact,
  iso,
  json,
  LINK_NOT_VALID,
  linkUrl,
  parse,
  readBody,
  type Body,
} from "./http.js";
import { insertInvitation } from "./invitations.js";
import { AUTH_LIMITS } from "./limits.js";
import { invitationMail, signInMail, type MailMessage } from "./mail.js";
import { handleResendWebhook } from "./resend-webhook.js";
import { OrgScope } from "./scoped.js";
import {
  authenticate,
  endRequestSession,
  startSession,
  type Principal,
  type UserPrincipal,
} from "./session.js";
import { constantTimeEqual, hashToken, newToken } from "./tokens.js";

/**
 * The auth and admin API (ADR 0011, ADR 0018, ADR 0153): `/auth/` and `/admin/` of `apps/api`.
 * Every state-changing request needs an `Origin` equal to the site and a CSRF token equal to the
 * CSRF cookie (REQ-NFR-014). Each route declares who may call it in `AUTH_ROUTES`, the role
 * matrix that the tests check (REQ-NFR-012 AC4).
 */

export type { AuthDeps };

export type Access = "public" | "provider" | "invited" | "user" | "admin";

/** The routes of this module and who may call them: the fixture of the role matrix. */
export const AUTH_ROUTES: readonly { Method: string; Path: string; Access: Access }[] = [
  { Method: "GET", Path: "/auth/csrf", Access: "public" },
  { Method: "GET", Path: "/auth/access", Access: "public" },
  { Method: "POST", Path: "/auth/sign-in", Access: "public" },
  { Method: "GET", Path: "/auth/link/continue", Access: "public" },
  { Method: "POST", Path: "/auth/link/continue", Access: "public" },
  { Method: "POST", Path: "/auth/account", Access: "invited" },
  { Method: "POST", Path: "/auth/sign-out", Access: "invited" },
  { Method: "GET", Path: "/auth/me", Access: "invited" },
  { Method: "PATCH", Path: "/auth/me", Access: "user" },
  { Method: "DELETE", Path: "/auth/me", Access: "user" },
  { Method: "GET", Path: "/auth/me/sessions", Access: "user" },
  { Method: "POST", Path: "/auth/me/sessions/revoke-others", Access: "user" },
  { Method: "POST", Path: "/auth/webhooks/resend", Access: "provider" },
  { Method: "GET", Path: "/admin/invitations", Access: "admin" },
  { Method: "POST", Path: "/admin/invitations", Access: "admin" },
  { Method: "POST", Path: "/admin/invitations/:id/resend", Access: "admin" },
  { Method: "POST", Path: "/admin/invitations/:id/revoke", Access: "admin" },
  { Method: "GET", Path: "/admin/users", Access: "admin" },
  { Method: "PATCH", Path: "/admin/users/:id", Access: "admin" },
  { Method: "GET", Path: "/admin/audit", Access: "admin" },
  { Method: "POST", Path: "/admin/opportunities/:id/hide", Access: "admin" },
  { Method: "POST", Path: "/admin/opportunities/:id/unhide", Access: "admin" },
  { Method: "POST", Path: "/admin/candidates/:id/rerun", Access: "admin" },
  { Method: "GET", Path: "/admin/usage", Access: "admin" },
  { Method: "GET", Path: "/admin/pipeline", Access: "admin" },
  { Method: "GET", Path: "/admin/score-models", Access: "admin" },
  { Method: "PATCH", Path: "/admin/score-models/active", Access: "admin" },
  { Method: "POST", Path: "/admin/opportunities/rescore", Access: "admin" },
  { Method: "POST", Path: "/admin/queue/replay", Access: "admin" },
  { Method: "GET", Path: "/admin/dsar/:userId", Access: "admin" },
  { Method: "POST", Path: "/admin/authors/:id/erase", Access: "admin" },
  { Method: "GET", Path: "/admin/runs/:id", Access: "admin" },
];

type InvitationRow = {
  id: string;
  email: string;
  role: UserRole;
  status: "pending" | "accepted" | "revoked";
  delivery_state: InvitationDelivery | null;
  expires_at: string;
  created_at: string;
};

/**
 * Sends an invitation email and records the provider's ID and `sent`, or `failed`, on the
 * invitation; the Resend webhook later records a bounce or a complaint (REQ-ACC-007 AC3).
 */
async function deliverInvitation(
  scope: OrgScope,
  deps: AuthDeps,
  invitationId: string,
  mail: MailMessage,
): Promise<void> {
  const result = await deliver(deps, "invitation", mail);
  await scope.run(
    "UPDATE invitation SET delivery_email_id = ?, delivery_state = ? WHERE organization_id = :org AND id = ?",
    result === "failed" ? null : result.Id,
    result === "failed" ? "failed" : "sent",
    invitationId,
  );
}

function invitationView(row: InvitationRow, now: number): InvitationView {
  const state: InvitationState =
    row.status === "pending" && Date.parse(row.expires_at) <= now ? "expired" : row.status;
  return {
    Id: row.id,
    Email: row.email,
    Role: row.role,
    State: state,
    Delivery: row.delivery_state,
    ExpiresAt: row.expires_at,
    CreatedAt: row.created_at,
  };
}

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: "active" | "deactivated";
  created_at: string;
};

function userView(row: UserRow): UserView {
  return {
    Id: row.id,
    Email: row.email,
    Name: row.name,
    Role: row.role,
    Status: row.status,
    CreatedAt: row.created_at,
  };
}

function me(principal: Principal, config: AuthConfig): MeResponse {
  return principal.Kind === "user"
    ? {
        Kind: "user",
        OrganizationId: principal.OrganizationId,
        User: {
          Id: principal.UserId,
          Email: principal.Email,
          Name: principal.Name,
          Role: principal.Role,
          Status: "active",
          CreatedAt: principal.CreatedAt,
        },
      }
    : {
        Kind: "invited",
        Email: principal.Email,
        Role: principal.Role,
        TermsVersion: config.TermsVersion,
      };
}

// ---------------------------------------------------------------------------------------------
// Sign-in

/**
 * `POST /auth/sign-in` (REQ-ACC-004 AC2, REQ-ACC-005): the same response for every address. All
 * work that depends on the address runs after the response, so neither the body nor the timing
 * tells whether an account exists. Requests over the limits get the same response and send
 * nothing.
 */
async function signIn(request: Request, body: Body, deps: AuthDeps): Promise<Response> {
  const parsed = parse(SignInRequestSchema, body.Fields);
  if (parsed instanceof Response) return parsed;
  const email = parsed.Email;
  const ipAllowed = await deps.Limiter.hit(
    `sign-in:ip:${clientIp(request)}`,
    AUTH_LIMITS.SignInPerIp,
  );
  const emailAllowed = await deps.Limiter.hit(`sign-in:email:${email}`, AUTH_LIMITS.SignInPerEmail);
  if (ipAllowed && emailAllowed) {
    deps.Defer(
      sendSignInLink(email, deps).catch((caught: unknown) => {
        deps.Log("auth.sign_in_failed", {
          Reason: caught instanceof Error ? caught.message : "unknown",
        });
      }),
    );
  } else {
    deps.Log("auth.sign_in_limited", { By: ipAllowed ? "email" : "ip" });
  }
  return json(GENERIC_SIGN_IN, 202);
}

async function sendSignInLink(email: string, deps: AuthDeps): Promise<void> {
  const scope = new OrgScope(deps.Db, deps.Config.OrganizationId);
  const now = deps.Now();
  const user = await scope.first<{ id: string; status: string }>(
    "SELECT id, status FROM app_user WHERE organization_id = :org AND email = ?",
    email,
  );
  let target: { UserId: string } | { InvitationId: string } | null = null;
  if (user !== null) {
    target = user.status === "active" ? { UserId: user.id } : null;
  } else {
    const invitation = await scope.first<{ id: string }>(
      `SELECT id FROM invitation
       WHERE organization_id = :org AND email = ? AND status = 'pending' AND expires_at > ?
       ORDER BY created_at DESC LIMIT 1`,
      email,
      iso(now),
    );
    if (invitation !== null) {
      target = { InvitationId: invitation.id };
    } else if (email === deps.Config.BootstrapAdminEmail) {
      await bootstrapAdmin(email, scope, deps);
      return;
    }
  }
  if (target === null) return;
  const token = newToken();
  await scope.run(
    `INSERT INTO sign_in_link (organization_id, id, token_hash, user_id, invitation_id, expires_at, created_at)
     VALUES (:org, ?, ?, ?, ?, ?, ?)`,
    deps.NewId(),
    await hashToken(token),
    "UserId" in target ? target.UserId : null,
    "InvitationId" in target ? target.InvitationId : null,
    iso(now + deps.Config.SignInLinkTtlMs),
    iso(now),
  );
  await deliver(deps, "sign-in", signInMail(email, linkUrl(deps, token)));
}

/**
 * The first admin (ADR 0153): while the organization has no user and no pending invitation, a
 * sign-in request from the configured bootstrap address creates an admin invitation for it.
 */
async function bootstrapAdmin(email: string, scope: OrgScope, deps: AuthDeps): Promise<void> {
  const existing = await scope.first<{ users: number; pending: number }>(
    `SELECT (SELECT COUNT(*) FROM app_user WHERE organization_id = :org) AS users,
            (SELECT COUNT(*) FROM invitation WHERE organization_id = :org AND status = 'pending'
               AND expires_at > ?) AS pending`,
    iso(deps.Now()),
  );
  if (existing === null || existing.users > 0 || existing.pending > 0) return;
  const id = await insertInvitation(scope, deps, email, "admin", null);
  await audit(scope, deps, null, "invitation.bootstrap", id.Id);
  await deliverInvitation(
    scope,
    deps,
    id.Id,
    invitationMail(email, "admin", linkUrl(deps, id.Token)),
  );
}

// ---------------------------------------------------------------------------------------------
// Links

/** HTML that only shows a Continue button: a GET never reads or consumes the token. */
function continuePage(token: string | null, csrf: string): string {
  const valid = token !== null && LinkTokenSchema.safeParse(token).success;
  const content = valid
    ? `<p>Press Continue to finish signing in.</p>
<form method="post" action="/auth/link/continue">
<input type="hidden" name="token" value="${token}">
<input type="hidden" name="csrf" value="${csrf}">
<button type="submit">Continue</button>
</form>`
    : `<p>${LINK_NOT_VALID}</p>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Sign in</title></head>
<body>${content}</body></html>`;
}

function continueGet(request: Request): Response {
  const token = new URL(request.url).searchParams.get("token");
  const existing = readCookie(request, CSRF_COOKIE);
  const csrf = existing !== null && /^[A-Za-z0-9_-]{43}$/u.test(existing) ? existing : newToken();
  const headers = new Headers({
    ...HEADERS,
    "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
    "Content-Type": "text/html; charset=utf-8",
  });
  headers.append("Set-Cookie", csrfCookie(csrf, CSRF_MAX_AGE_SECONDS));
  return new Response(continuePage(token, csrf), { headers });
}

/**
 * `POST /auth/link/continue` (REQ-ACC-003, REQ-ACC-004): consumes a sign-in link, or opens an
 * invitation without consuming it, and starts a new session. A failed or reused token counts
 * against the client's limit (REQ-ACC-005 AC2).
 */
async function continuePost(request: Request, body: Body, deps: AuthDeps): Promise<Response> {
  const failuresKey = `token-failure:ip:${clientIp(request)}`;
  if (await deps.Limiter.over(failuresKey, AUTH_LIMITS.TokenFailuresPerIp)) {
    return fail("rate_limited", "Too many attempts. Try again later.");
  }
  const tokenField = body.Fields.token ?? body.Fields.Token;
  const token = LinkTokenSchema.safeParse(tokenField);
  const refuse = async () => {
    await deps.Limiter.hit(failuresKey, AUTH_LIMITS.TokenFailuresPerIp);
    return fail("gone", LINK_NOT_VALID);
  };
  if (!token.success) return refuse();
  const tokenHash = await hashToken(token.data);
  const now = deps.Now();

  // The lookups by token hash are how the organization is found, so they run unscoped.
  const link = await deps.Db.prepare(
    `UPDATE sign_in_link SET used_at = ?
     WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
     RETURNING organization_id, user_id, invitation_id, token_hash`,
  )
    .bind(iso(now), tokenHash, iso(now))
    .first<{
      organization_id: string;
      user_id: string | null;
      invitation_id: string | null;
      token_hash: string;
    }>();

  let owner: { OrganizationId: string; UserId?: string; InvitationId?: string; Role: UserRole };
  if (link !== null && constantTimeEqual(link.token_hash, tokenHash)) {
    const scope = new OrgScope(deps.Db, link.organization_id);
    if (link.user_id !== null) {
      const user = await scope.first<{ role: UserRole; status: string }>(
        "SELECT role, status FROM app_user WHERE organization_id = :org AND id = ?",
        link.user_id,
      );
      if (user === null || user.status !== "active") return refuse();
      owner = { OrganizationId: link.organization_id, UserId: link.user_id, Role: user.role };
      await audit(scope, deps, link.user_id, "sign-in", null);
    } else {
      const invitation = await pendingInvitation(scope, link.invitation_id ?? "", now);
      if (invitation === null) return refuse();
      owner = {
        OrganizationId: link.organization_id,
        InvitationId: invitation.id,
        Role: invitation.role,
      };
    }
  } else {
    const invitation = await deps.Db.prepare(
      `SELECT id, organization_id, role, token_hash FROM invitation
       WHERE token_hash = ? AND status = 'pending' AND expires_at > ?`,
    )
      .bind(tokenHash, iso(now))
      .first<{ id: string; organization_id: string; role: UserRole; token_hash: string }>();
    if (invitation === null || !constantTimeEqual(invitation.token_hash, tokenHash)) {
      return refuse();
    }
    owner = {
      OrganizationId: invitation.organization_id,
      InvitationId: invitation.id,
      Role: invitation.role,
    };
  }

  const cookie = await startSession(request, deps, owner);
  const next = owner.UserId !== undefined ? "/" : "/welcome";
  if (body.Form) {
    const headers = new Headers({ ...HEADERS, Location: next });
    headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 303, headers });
  }
  return json({ Next: next }, 200, [cookie]);
}

async function pendingInvitation(
  scope: OrgScope,
  id: string,
  now: number,
): Promise<{ id: string; email: string; role: UserRole } | null> {
  return scope.first(
    `SELECT id, email, role FROM invitation
     WHERE organization_id = :org AND id = ? AND status = 'pending' AND expires_at > ?`,
    id,
    iso(now),
  );
}

// ---------------------------------------------------------------------------------------------
// Account

/**
 * `POST /auth/account` (REQ-ACC-003): creates the user from the invitation of the session,
 * consumes the invitation, and starts a user session. The email address is the invitation's.
 */
async function createAccount(
  request: Request,
  body: Body,
  principal: Principal,
  deps: AuthDeps,
): Promise<Response> {
  if (principal.Kind !== "invited") {
    return fail("conflict", "This session already belongs to an account.");
  }
  const parsed = parse(CreateAccountRequestSchema, body.Fields);
  if (parsed instanceof Response) return parsed;
  if (parsed.TermsVersion !== deps.Config.TermsVersion) {
    return fail("validation_error", "Accept the current terms and privacy policy.");
  }
  const scope = new OrgScope(deps.Db, principal.OrganizationId);
  const now = deps.Now();
  const userId = deps.NewId();
  const existing = await scope.first<{ id: string }>(
    "SELECT id FROM app_user WHERE organization_id = :org AND email = ?",
    principal.Email,
  );
  if (existing !== null) return fail("conflict", "An account already exists for this invitation.");
  // One transaction: the user is created from the invitation (its address and role) only while
  // the invitation is pending, and the invitation is consumed only when the user exists.
  await scope.batch([
    scope.prepare(
      `INSERT INTO app_user (organization_id, id, email, name, role, status, terms_version,
         terms_accepted_at, created_at, updated_at)
       SELECT organization_id, ?, email, ?, role, 'active', ?, ?, ?, ? FROM invitation
       WHERE organization_id = :org AND id = ? AND status = 'pending' AND expires_at > ?`,
      userId,
      parsed.Name,
      parsed.TermsVersion,
      iso(now),
      iso(now),
      iso(now),
      principal.InvitationId,
      iso(now),
    ),
    scope.prepare(
      `UPDATE invitation SET status = 'accepted', accepted_user_id = ?, updated_at = ?
       WHERE organization_id = :org AND id = ? AND status = 'pending'
         AND EXISTS (SELECT 1 FROM app_user WHERE id = ?)`,
      userId,
      iso(now),
      principal.InvitationId,
      userId,
    ),
  ]);
  const created = await scope.first<UserRow>(
    "SELECT id, email, name, role, status, created_at FROM app_user WHERE organization_id = :org AND id = ?",
    userId,
  );
  if (created === null) return fail("gone", LINK_NOT_VALID);
  await audit(scope, deps, userId, "invitation.accepted", principal.InvitationId);
  const cookie = await startSession(request, deps, {
    OrganizationId: principal.OrganizationId,
    UserId: created.id,
    Role: created.role,
  });
  const response: MeResponse = {
    Kind: "user",
    OrganizationId: principal.OrganizationId,
    User: userView(created),
  };
  return json(response, 201, [cookie]);
}

// ---------------------------------------------------------------------------------------------
// Admin

const INVITATION_ACTION = /^\/admin\/invitations\/([A-Za-z0-9_-]{1,100})\/(resend|revoke)$/u;
const NO_INVITATIONS =
  "This environment signs in with Cloudflare Access, so it sends no invitations.";
const USER_PATH = /^\/admin\/users\/([A-Za-z0-9_-]{1,100})$/u;

async function admin(
  request: Request,
  path: string,
  body: Body | null,
  admin: UserPrincipal,
  deps: AuthDeps,
): Promise<Response> {
  const scope = new OrgScope(deps.Db, admin.OrganizationId);
  const now = deps.Now();
  const method = request.method;

  const accessOnly = (deps.Access ?? null) !== null;

  const opportunityAction = await adminOpportunity(method, path, body, admin, deps);
  if (opportunityAction !== null) return opportunityAction;
  const candidateAction = await adminCandidate(method, path, body, admin, deps);
  if (candidateAction !== null) return candidateAction;
  const usageView = await adminUsage(request, path, deps);
  if (usageView !== null) return usageView;
  const healthView = await adminPipeline(request, path, deps);
  if (healthView !== null) return healthView;
  const scoringAction = await adminScoring(method, path, body, admin, deps);
  if (scoringAction !== null) return scoringAction;
  const opsAction = await adminOps(method, path, body, admin, deps);
  if (opsAction !== null) return opsAction;

  if (path === "/admin/invitations" && method === "GET") {
    const rows = await scope.all<InvitationRow>(
      `SELECT id, email, role, status, delivery_state, expires_at, created_at FROM invitation
       WHERE organization_id = :org ORDER BY created_at DESC LIMIT 500`,
    );
    return json({ Invitations: rows.map((row) => invitationView(row, now)) });
  }

  if (path === "/admin/invitations" && method === "POST" && body !== null) {
    if (accessOnly) return fail("conflict", NO_INVITATIONS);
    const parsed = parse(CreateInvitationRequestSchema, body.Fields);
    if (parsed instanceof Response) return parsed;
    const domain = parsed.Email.slice(parsed.Email.lastIndexOf("@") + 1);
    if (deps.Config.AllowedDomains.length > 0 && !deps.Config.AllowedDomains.includes(domain)) {
      return fail(
        "validation_error",
        `Invitations in this environment go only to ${deps.Config.AllowedDomains.join(", ")}.`,
      );
    }
    const user = await scope.first<{ id: string }>(
      "SELECT id FROM app_user WHERE organization_id = :org AND email = ?",
      parsed.Email,
    );
    if (user !== null) return fail("conflict", "This address already has an account.");
    const counts = await scope.first<{ pending: number; same: number }>(
      `SELECT COUNT(*) AS pending, COALESCE(SUM(email = ?), 0) AS same FROM invitation
       WHERE organization_id = :org AND status = 'pending' AND expires_at > ?`,
      parsed.Email,
      iso(now),
    );
    if ((counts?.same ?? 0) > 0) {
      return fail("conflict", "This address has a pending invitation; resend it instead.");
    }
    if ((counts?.pending ?? 0) >= deps.Config.PendingInvitationCap) {
      return fail("conflict", "Too many pending invitations. Revoke or wait for some first.");
    }
    const created = await insertInvitation(scope, deps, parsed.Email, parsed.Role, admin.UserId);
    await audit(scope, deps, admin.UserId, "invitation.created", created.Id);
    deps.Defer(
      deliverInvitation(
        scope,
        deps,
        created.Id,
        invitationMail(parsed.Email, parsed.Role, linkUrl(deps, created.Token)),
      ),
    );
    const row = await scope.first<InvitationRow>(
      `SELECT id, email, role, status, delivery_state, expires_at, created_at FROM invitation WHERE organization_id = :org AND id = ?`,
      created.Id,
    );
    return row === null
      ? fail("not_found", "no such invitation")
      : json(invitationView(row, now), 201);
  }

  const action = INVITATION_ACTION.exec(path);
  if (action !== null && method === "POST") {
    if (accessOnly && action[2] === "resend") return fail("conflict", NO_INVITATIONS);
    const id = action[1] ?? "";
    const row = await scope.first<InvitationRow>(
      `SELECT id, email, role, status, delivery_state, expires_at, created_at FROM invitation WHERE organization_id = :org AND id = ?`,
      id,
    );
    if (row === null) return fail("not_found", "no such invitation");
    if (row.status !== "pending") {
      return fail("conflict", `This invitation is ${row.status}.`);
    }
    if (action[2] === "revoke") {
      await scope.run(
        "UPDATE invitation SET status = 'revoked', updated_at = ? WHERE organization_id = :org AND id = ?",
        iso(now),
        id,
      );
      await scope.run(
        "UPDATE user_session SET ended_at = ? WHERE organization_id = :org AND invitation_id = ? AND ended_at IS NULL",
        iso(now),
        id,
      );
      await audit(scope, deps, admin.UserId, "invitation.revoked", id);
    } else {
      const token = newToken();
      await scope.run(
        "UPDATE invitation SET token_hash = ?, expires_at = ?, updated_at = ? WHERE organization_id = :org AND id = ?",
        await hashToken(token),
        iso(now + deps.Config.InvitationTtlMs),
        iso(now),
        id,
      );
      await audit(scope, deps, admin.UserId, "invitation.resent", id);
      deps.Defer(
        deliverInvitation(
          scope,
          deps,
          id,
          invitationMail(row.email, row.role, linkUrl(deps, token)),
        ),
      );
    }
    const updated = await scope.first<InvitationRow>(
      `SELECT id, email, role, status, delivery_state, expires_at, created_at FROM invitation WHERE organization_id = :org AND id = ?`,
      id,
    );
    return updated === null
      ? fail("not_found", "no such invitation")
      : json(invitationView(updated, now));
  }

  if (path === "/admin/users" && method === "GET") {
    const rows = await scope.all<UserRow>(
      `SELECT id, email, name, role, status, created_at FROM app_user
       WHERE organization_id = :org ORDER BY created_at LIMIT 1000`,
    );
    return json({ Users: rows.map(userView) });
  }

  const user = USER_PATH.exec(path);
  if (user !== null && method === "PATCH" && body !== null) {
    const parsed = parse(UpdateUserRequestSchema, body.Fields);
    if (parsed instanceof Response) return parsed;
    const id = user[1] ?? "";
    const target = await scope.first<UserRow>(
      "SELECT id, email, name, role, status, created_at FROM app_user WHERE organization_id = :org AND id = ?",
      id,
    );
    if (target === null) return fail("not_found", "no such user");
    const losesAdmin =
      target.role === "admin" &&
      target.status === "active" &&
      ("Status" in parsed || parsed.Role !== "admin");
    if (losesAdmin) {
      const admins = await scope.first<{ n: number }>(
        "SELECT COUNT(*) AS n FROM app_user WHERE organization_id = :org AND role = 'admin' AND status = 'active'",
      );
      if ((admins?.n ?? 0) <= 1) {
        return fail("conflict", "The last active administrator cannot be demoted or deactivated.");
      }
    }
    if ("Status" in parsed) {
      if (target.status !== "deactivated") {
        await scope.run(
          "UPDATE app_user SET status = 'deactivated', updated_at = ? WHERE organization_id = :org AND id = ?",
          iso(now),
          id,
        );
        await scope.run(
          "UPDATE user_session SET ended_at = ? WHERE organization_id = :org AND user_id = ? AND ended_at IS NULL",
          iso(now),
          id,
        );
        await audit(scope, deps, admin.UserId, "user.deactivated", id);
      }
    } else if (parsed.Role !== target.role) {
      await scope.run(
        "UPDATE app_user SET role = ?, updated_at = ? WHERE organization_id = :org AND id = ?",
        parsed.Role,
        iso(now),
        id,
      );
      await audit(scope, deps, admin.UserId, "user.role_changed", id);
    }
    const updated = await scope.first<UserRow>(
      "SELECT id, email, name, role, status, created_at FROM app_user WHERE organization_id = :org AND id = ?",
      id,
    );
    return updated === null ? fail("not_found", "no such user") : json(userView(updated));
  }

  if (path === "/admin/audit" && method === "GET") {
    const rows = await scope.all<{
      id: string;
      actor_id_opaque: string;
      action: string;
      meta_json: string;
      created_at: string;
    }>(
      `SELECT id, actor_id_opaque, action, meta_json, created_at FROM audit_event
       WHERE organization_id = :org ORDER BY created_at DESC, id DESC LIMIT 500`,
    );
    const events: AuditEventView[] = rows.map((row) => ({
      Id: row.id,
      ActorId: row.actor_id_opaque === "system" ? null : row.actor_id_opaque,
      Action: row.action,
      TargetId: auditTarget(row.meta_json),
      CreatedAt: row.created_at,
    }));
    return json({ Events: events });
  }

  return fail("not_found", "no such route");
}

// ---------------------------------------------------------------------------------------------
// Dispatch

/** True for the paths this module serves. */
export function isAuthPath(path: string): boolean {
  return path.startsWith("/auth/") || path.startsWith("/admin/") || path === "/admin";
}

function matchesPath(pattern: string, path: string): boolean {
  return (
    pattern === path ||
    new RegExp(`^${pattern.replace(/:[A-Za-z]+/gu, "[A-Za-z0-9_-]{1,100}")}$`, "u").test(path)
  );
}

/**
 * A request that no `AUTH_ROUTES` entry lists reaches no handler (REQ-ADM-004 AC1): an admin
 * path still answers 401 without a session and 404 to other roles, so it reveals nothing.
 */
async function unlisted(
  request: Request,
  known: boolean,
  isAdminPath: boolean,
  deps: AuthDeps,
): Promise<Response> {
  if (isAdminPath) {
    const principal = await authenticate(request, { ...deps });
    if (principal === null) return fail("unauthorized", "sign in first");
    if (principal.Kind !== "user" || principal.Role !== "admin") {
      return fail("not_found", "no such route");
    }
  }
  return known
    ? fail("method_not_allowed", "this method is not allowed here")
    : fail("not_found", "no such route");
}

/** The routes of emailed links, which are closed where Access is the sign-in (ADR 0194). */
const LINK_ROUTES: ReadonlySet<string> = new Set(["/auth/sign-in", "/auth/link/continue"]);

export async function handleAuth(request: Request, deps: AuthDeps): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/+$/u, "");
  const method = request.method;
  const known = AUTH_ROUTES.some((entry) => matchesPath(entry.Path, path));
  const route = AUTH_ROUTES.find(
    (entry) => entry.Method === method && matchesPath(entry.Path, path),
  );
  const isAdminPath = path === "/admin" || path.startsWith("/admin/");
  if (route === undefined) return unlisted(request, known, isAdminPath, deps);

  if (path === "/auth/csrf" && method === "GET") {
    const existing = readCookie(request, CSRF_COOKIE);
    const token =
      existing !== null && /^[A-Za-z0-9_-]{43}$/u.test(existing) ? existing : newToken();
    return json({ Token: token }, 200, [csrfCookie(token, CSRF_MAX_AGE_SECONDS)]);
  }
  const access = deps.Access ?? null;
  if (path === "/auth/access") {
    return access === null
      ? fail("not_found", "sign-in with Access is off in this environment")
      : accessSignIn(request, access, deps);
  }
  if (access !== null && LINK_ROUTES.has(path)) {
    return fail("not_found", "sign-in links are off in this environment");
  }
  if (path === "/auth/link/continue" && method === "GET") {
    return continueGet(request);
  }
  if (path === "/auth/webhooks/resend" && method === "POST") {
    // Signed by the provider instead of a CSRF token (ADR 0154).
    return handleResendWebhook(request, deps);
  }

  let body: Body | null = null;
  if (method !== "GET" && method !== "HEAD") {
    body = await readBody(request);
    if (body === null)
      return fail("validation_error", "the body must be JSON or a form of at most 8 KiB");
    if (!intact(request, body, deps.SiteOrigin)) {
      return fail("forbidden", "the request failed the Origin or CSRF check");
    }
  }

  if (path === "/auth/sign-in" && method === "POST" && body !== null) {
    return signIn(request, body, deps);
  }
  if (path === "/auth/link/continue" && method === "POST" && body !== null) {
    return continuePost(request, body, deps);
  }

  // The fixture decides who may call the route (REQ-ADM-004, REQ-NFR-012 AC4).
  const principal = await authenticate(request, { ...deps });
  if (principal === null) return fail("unauthorized", "sign in first");
  if (route.Access === "admin") {
    // A non-admin learns nothing about admin paths (api routes, error codes).
    if (principal.Kind !== "user" || principal.Role !== "admin") {
      return fail("not_found", "no such route");
    }
    return admin(request, path, body, principal, deps);
  }
  if (route.Access === "user" && principal.Kind !== "user") {
    return fail("forbidden", "create your account first");
  }

  if (path === "/auth/me" && method === "GET") {
    return json(me(principal, deps.Config));
  }
  if (path === "/auth/account" && method === "POST" && body !== null) {
    return createAccount(request, body, principal, deps);
  }
  if (path === "/auth/me" || path.startsWith("/auth/me/")) {
    if (principal.Kind !== "user") return fail("forbidden", "create your account first");
    if (path === "/auth/me" && method === "PATCH" && body !== null) {
      return updateMe(body, principal, deps);
    }
    if (path === "/auth/me" && method === "DELETE") return deleteMe(request, principal, deps);
    if (path === "/auth/me/sessions" && method === "GET") return listSessions(principal, deps);
    if (path === "/auth/me/sessions/revoke-others" && method === "POST") {
      return revokeOtherSessions(principal, deps);
    }
  }
  if (path === "/auth/sign-out" && method === "POST") {
    const cookie = await endRequestSession(request, deps);
    return json(null, 204, [cookie]);
  }
  return known
    ? fail("method_not_allowed", "this method is not allowed here")
    : fail("not_found", "no such route");
}
