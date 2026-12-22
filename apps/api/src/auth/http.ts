import { type ApiErrorCode } from "@roi/models";

import { type z } from "zod";

import { CSRF_COOKIE, readCookie } from "./cookies.js";
import { type AuthDeps } from "./deps.js";
import { type MailMessage } from "./mail.js";
import { type OrgScope } from "./scoped.js";
import { constantTimeEqual } from "./tokens.js";

/** Responses, bodies, request integrity, the audit log, and email delivery of the auth routes. */

export const HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

/** The error codes of [api routes](docs/kt/architecture/api-routes.md#error-codes). */
export type ErrorCode = ApiErrorCode;

export const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  validation_error: 400,
  conflict: 409,
  rate_limited: 429,
  gone: 410,
  method_not_allowed: 405,
  unavailable: 503,
  internal_error: 500,
};

export function json(body: unknown, status = 200, cookies: string[] = []): Response {
  const headers = new Headers({ ...HEADERS, "Content-Type": "application/json; charset=utf-8" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(body === null ? null : JSON.stringify(body), { status, headers });
}

/**
 * The one error response (REQ-API-003 AC2): a stable code, a message, and a reference ID. A
 * server error passes the reference it logged, so a report can be matched to the log line.
 */
export function fail(
  code: ErrorCode,
  message: string,
  referenceId: string = crypto.randomUUID(),
): Response {
  return json({ Error: { Code: code, Message: message, ReferenceId: referenceId } }, STATUS[code]);
}

export const GENERIC_SIGN_IN = {
  Message: "If an account or invitation exists for this address, a link is on its way.",
};
export const LINK_NOT_VALID = "This link is no longer valid. Ask for a new one.";
export const BODY_LIMIT = 8 * 1024;
export const CSRF_MAX_AGE_SECONDS = 24 * 60 * 60;

export const iso = (ms: number) => new Date(ms).toISOString();

export function clientIp(request: Request): string {
  return (request.headers.get("CF-Connecting-IP") ?? "unknown").slice(0, 64);
}

export type Body = { Fields: Record<string, unknown>; Form: boolean };

/** A JSON object or an HTML form body of at most 8 KiB. */
export async function readBody(request: Request): Promise<Body | null> {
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
export function intact(request: Request, body: Body, siteOrigin: string): boolean {
  if (request.headers.get("Origin") !== siteOrigin) return false;
  const cookie = readCookie(request, CSRF_COOKIE);
  const field = body.Fields.csrf;
  const given = request.headers.get("X-CSRF-Token") ?? (typeof field === "string" ? field : null);
  return cookie !== null && given !== null && constantTimeEqual(cookie, given);
}

export function parse<T>(schema: z.ZodType<T>, fields: Record<string, unknown>): T | Response {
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
export async function audit(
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

export function auditTarget(metaJson: string): string | null {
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

/** The dashboard's continue screen (ADR 0186); it posts the token to `/auth/link/continue`. */
export function linkUrl(deps: AuthDeps, token: string): string {
  return `${deps.SiteOrigin}/link/continue?token=${token}`;
}

/**
 * Sends an email, after the response where the caller defers it. Returns the provider's ID, or
 * `failed` when the provider refused it or email is not configured. A failure is logged without
 * the address or the link.
 */
export function deliver(
  deps: AuthDeps,
  kind: string,
  mail: MailMessage,
): Promise<{ Id: string | null } | "failed"> {
  if (deps.Mailer === null) {
    deps.Log("auth.mail_not_configured", { Kind: kind });
    return Promise.resolve("failed");
  }
  return deps.Mailer.send(mail).then(
    (id) => ({ Id: id }),
    (caught: unknown) => {
      deps.Log("auth.mail_failed", {
        Kind: kind,
        Reason: caught instanceof Error ? caught.message : "unknown",
      });
      return "failed" as const;
    },
  );
}
