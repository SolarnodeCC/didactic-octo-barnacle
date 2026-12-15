import {
  CreateAccountRequestSchema,
  CreateInvitationRequestSchema,
  LinkTokenSchema,
  SignInRequestSchema,
  UpdateUserRequestSchema,
  type AuditEventView,
  type InvitationState,
  type InvitationView,
  type MeResponse,
  type UserRole,
  type UserView,
} from "@roi/models";
import { type z } from "zod";

import { type SqlDatabase } from "../sql.js";
import { type AuthConfig } from "./config.js";
import { CSRF_COOKIE, csrfCookie, readCookie } from "./cookies.js";
import { AUTH_LIMITS, type RateLimiter } from "./limits.js";
import { invitationMail, signInMail, type Mailer } from "./mail.js";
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

export type AuthDeps = {
  Db: SqlDatabase;
  Config: AuthConfig;
  Limiter: RateLimiter;
  /** Null when email is not configured: links are then not sent, and that is logged. */
  Mailer: Mailer | null;
  /** The site's origin, for links in emails and the `Origin` check. */
  SiteOrigin: string;
  Now: () => number;
  NewId: () => string;
  /** Runs work after the response (`ctx.waitUntil`), so timing does not reveal an account. */
  Defer: (task: Promise<unknown>) => void;
  Log: (event: string, fields: Record<string, string | number>) => void;
};

export type Access = "public" | "invited" | "user" | "admin";

/** The routes of this module and who may call them: the fixture of the role matrix. */
export const AUTH_ROUTES: readonly { Method: string; Path: string; Access: Access }[] = [
  { Method: "GET", Path: "/auth/csrf", Access: "public" },
  { Method: "POST", Path: "/auth/sign-in", Access: "public" },
  { Method: "GET", Path: "/auth/link/continue", Access: "public" },
  { Method: "POST", Path: "/auth/link/continue", Access: "public" },
  { Method: "POST", Path: "/auth/account", Access: "invited" },
  { Method: "POST", Path: "/auth/sign-out", Access: "invited" },
  { Method: "GET", Path: "/auth/me", Access: "invited" },
  { Method: "GET", Path: "/admin/invitations", Access: "admin" },
  { Method: "POST", Path: "/admin/invitations", Access: "admin" },
  { Method: "POST", Path: "/admin/invitations/:id/resend", Access: "admin" },
  { Method: "POST", Path: "/admin/invitations/:id/revoke", Access: "admin" },
  { Method: "GET", Path: "/admin/users", Access: "admin" },
  { Method: "PATCH", Path: "/admin/users/:id", Access: "admin" },
  { Method: "GET", Path: "/admin/audit", Access: "admin" },
];

const HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

/** The error codes of [api routes](docs/kt/architecture/api-routes.md#error-codes). */
type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "validation_error"
  | "conflict"
  | "rate_limited"
  | "gone"
  | "method_not_allowed";

const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  validation_error: 400,
  conflict: 409,
  rate_limited: 429,
  gone: 410,
  method_not_allowed: 405,
};

function json(body: unknown, status = 200, cookies: string[] = []): Response {
  const headers = new Headers({ ...HEADERS, "Content-Type": "application/json; charset=utf-8" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(body === null ? null : JSON.stringify(body), { status, headers });
}

function fail(code: ErrorCode, message: string): Response {
  return json({ Error: { Code: code, Message: message } }, STATUS[code]);
}

const GENERIC_SIGN_IN = {
  Message: "If an account or invitation exists for this address, a link is on its way.",
};
const LINK_NOT_VALID = "This link is no longer valid. Ask for a new one.";
const BODY_LIMIT = 8 * 1024;
const CSRF_MAX_AGE_SECONDS = 24 * 60 * 60;

const iso = (ms: number) => new Date(ms).toISOString();

function clientIp(request: Request): string {
  return (request.headers.get("CF-Connecting-IP") ?? "unknown").slice(0, 64);
}

type Body = { Fields: Record<string, unknown>; Form: boolean };

/** A JSON object or an HTML form body of at most 8 KiB. */
async function readBody(request: Request): Promise<Body | null> {
  const text = await request.text();
  if (text.length > BODY_LIMIT) return null;
  if ((request.headers.get("Content-Type") ?? "").startsWith("application/x-www-form-urlencoded")) {
    return { Fields: Object.fromEntries(new URLSearchParams(text)), Form: true };
  }
  if (text.trim() === "") return { Fields: {}, Form: false };
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? { Fields: Object.fromEntries(Object.entries(parsed)), Form: false }
      : null;
  } catch {
    return null;
  }
}

/**
 * Request integrity of a state-changing request (REQ-NFR-014): the `Origin` is the site, and the
 * CSRF token in the `X-CSRF-Token` header (or the form field `csrf`) equals the CSRF cookie.
 */
function intact(request: Request, body: Body, siteOrigin: string): boolean {
  if (request.headers.get("Origin") !== siteOrigin) return false;
  const cookie = readCookie(request, CSRF_COOKIE);
  const field = body.Fields.csrf;
  const given = request.headers.get("X-CSRF-Token") ?? (typeof field === "string" ? field : null);
  return cookie !== null && given !== null && constantTimeEqual(cookie, given);
}

function parse<T>(schema: z.ZodType<T>, fields: Record<string, unknown>): T | Response {
  const { csrf: _csrf, ...rest } = fields;
  const parsed = schema.safeParse(rest);
  return parsed.success
    ? parsed.data
    : fail("validation_error", parsed.error.issues.map((issue) => issue.message).join("; "));
}

/**
 * Writes an account event to `audit_event` (REQ-ACC-009, ADR 0019): opaque IDs only, never a
 * name, an address, or a token. `system` is the actor of the bootstrap invitation.
 */
async function audit(
  scope: OrgScope,
  deps: AuthDeps,
  actorId: string | null,
  action: string,
  targetId: string | null,
): Promise<void> {
  await scope.run(
    `INSERT INTO audit_event (organization_id, id, actor_id_opaque, action, created_at, meta_json)
     VALUES (:org, ?, ?, ?, ?, ?)`,
    deps.NewId(),
    actorId ?? "system",
    action,
    iso(deps.Now()),
    JSON.stringify(targetId === null ? {} : { TargetId: targetId }),
  );
}

function auditTarget(metaJson: string): string | null {
  try {
    const meta: unknown = JSON.parse(metaJson);
    if (typeof meta === "object" && meta !== null && "TargetId" in meta) {
      return typeof meta.TargetId === "string" ? meta.TargetId : null;
    }
  } catch {
    return null;
  }
  return null;
}

function linkUrl(deps: AuthDeps, token: string): string {
  return `${deps.SiteOrigin}/auth/link/continue?token=${token}`;
}

/** Sends an email after the response; a failure is logged without the address or the link. */
function deliver(deps: AuthDeps, kind: string, mail: Parameters<Mailer["send"]>[0]): Promise<void> {
  if (deps.Mailer === null) {
    deps.Log("auth.mail_not_configured", { Kind: kind });
    return Promise.resolve();
  }
  return deps.Mailer.send(mail).catch((caught: unknown) => {
    deps.Log("auth.mail_failed", {
      Kind: kind,
      Reason: caught instanceof Error ? caught.message : "unknown",
    });
  });
}

type InvitationRow = {
  id: string;
  email: string;
  role: UserRole;
  status: "pending" | "accepted" | "revoked";
  expires_at: string;
  created_at: string;
};

function invitationView(row: InvitationRow, now: number): InvitationView {
  const state: InvitationState =
    row.status === "pending" && Date.parse(row.expires_at) <= now ? "expired" : row.status;
  return {
    Id: row.id,
    Email: row.email,
    Role: row.role,
    State: state,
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
  await deliver(deps, "invitation", invitationMail(email, "admin", linkUrl(deps, id.Token)));
}

async function insertInvitation(
  scope: OrgScope,
  deps: AuthDeps,
  email: string,
  role: UserRole,
  invitedBy: string | null,
): Promise<{ Id: string; Token: string }> {
  const id = deps.NewId();
  const token = newToken();
  const now = deps.Now();
  await scope.run(
    `INSERT INTO invitation (organization_id, id, email, role, invited_by, token_hash, expires_at,
       status, created_at, updated_at)
     VALUES (:org, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    id,
    email,
    role,
    invitedBy,
    await hashToken(token),
    iso(now + deps.Config.InvitationTtlMs),
    iso(now),
    iso(now),
  );
  return { Id: id, Token: token };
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
  const next = owner.UserId !== undefined ? "/" : "/create-account";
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

  if (path === "/admin/invitations" && method === "GET") {
    const rows = await scope.all<InvitationRow>(
      `SELECT id, email, role, status, expires_at, created_at FROM invitation
       WHERE organization_id = :org ORDER BY created_at DESC LIMIT 500`,
    );
    return json({ Invitations: rows.map((row) => invitationView(row, now)) });
  }

  if (path === "/admin/invitations" && method === "POST" && body !== null) {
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
      deliver(
        deps,
        "invitation",
        invitationMail(parsed.Email, parsed.Role, linkUrl(deps, created.Token)),
      ),
    );
    const row = await scope.first<InvitationRow>(
      "SELECT id, email, role, status, expires_at, created_at FROM invitation WHERE organization_id = :org AND id = ?",
      created.Id,
    );
    return row === null
      ? fail("not_found", "no such invitation")
      : json(invitationView(row, now), 201);
  }

  const action = INVITATION_ACTION.exec(path);
  if (action !== null && method === "POST") {
    const id = action[1] ?? "";
    const row = await scope.first<InvitationRow>(
      "SELECT id, email, role, status, expires_at, created_at FROM invitation WHERE organization_id = :org AND id = ?",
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
        deliver(deps, "invitation", invitationMail(row.email, row.role, linkUrl(deps, token))),
      );
    }
    const updated = await scope.first<InvitationRow>(
      "SELECT id, email, role, status, expires_at, created_at FROM invitation WHERE organization_id = :org AND id = ?",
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

export async function handleAuth(request: Request, deps: AuthDeps): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/+$/u, "");
  const method = request.method;
  const known = AUTH_ROUTES.some(
    (route) =>
      route.Path === path ||
      new RegExp(`^${route.Path.replace(/:id/u, "[A-Za-z0-9_-]{1,100}")}$`, "u").test(path),
  );

  if (path === "/auth/csrf" && method === "GET") {
    const existing = readCookie(request, CSRF_COOKIE);
    const token =
      existing !== null && /^[A-Za-z0-9_-]{43}$/u.test(existing) ? existing : newToken();
    return json({ Token: token }, 200, [csrfCookie(token, CSRF_MAX_AGE_SECONDS)]);
  }
  if (path === "/auth/link/continue" && method === "GET") {
    return continueGet(request);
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

  const principal = await authenticate(request, { ...deps });
  const isAdminPath = path === "/admin" || path.startsWith("/admin/");
  if (principal === null) {
    return known || isAdminPath
      ? fail("unauthorized", "sign in first")
      : fail("not_found", "no such route");
  }

  if (isAdminPath) {
    // A non-admin learns nothing about admin paths (api routes, error codes).
    if (principal.Kind !== "user" || principal.Role !== "admin") {
      return fail("not_found", "no such route");
    }
    return admin(request, path, body, principal, deps);
  }

  if (path === "/auth/me" && method === "GET") {
    return json(me(principal, deps.Config));
  }
  if (path === "/auth/account" && method === "POST" && body !== null) {
    return createAccount(request, body, principal, deps);
  }
  if (path === "/auth/sign-out" && method === "POST") {
    const cookie = await endRequestSession(request, deps);
    return json(null, 204, [cookie]);
  }
  return known
    ? fail("method_not_allowed", "this method is not allowed here")
    : fail("not_found", "no such route");
}
