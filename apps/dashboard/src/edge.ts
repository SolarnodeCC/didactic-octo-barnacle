import { type AccessEnv, accessGate } from "./access-gate";
import { type ApiPort, forwardToApi } from "./lib/api";
import {
  BRIEF_CONTENT_SECURITY_POLICY,
  BRIEF_PATH,
  SECURITY_HEADERS,
  contentSecurityPolicy,
  newNonce,
} from "./lib/csp";
import {
  NEXT_PATH_COOKIE,
  NEXT_PATH_MAX_AGE_SECONDS,
  PATH_HEADER,
  SIGNED_OUT_PARAM,
  safeNextPath,
} from "./lib/next-path";

/** What the edge of the dashboard Worker needs: the API binding and the staging Access gate. */
export type EdgeEnv = { API: ApiPort } & AccessEnv;

/** The Next.js app, as the OpenNext build serves it. */
export type RenderPage = (request: Request) => Promise<Response>;

/**
 * The entry of the dashboard Worker in front of the Next.js app (ADR 0159):
 * - `/api/` and `/auth/` go to the API Worker unchanged, so the dashboard and the API are one
 *   site and share the session cookie (ADR 0016);
 * - every page gets a fresh script nonce in its Content Security Policy and the other security
 *   headers (REQ-NFR-013 AC3);
 * - on staging every request needs a Cloudflare Access token, and `/sign-in` signs in with it
 *   (ADR 0194);
 * - `/` returns to the page that was requested before sign-in (REQ-DASH-014 AC2).
 */
/**
 * `/admin/` is both the dashboard's admin pages and the admin API (ADR 0165): a page is read
 * with GET, and the pages read the admin API on the server through the binding, so only a write
 * goes to the API from the browser.
 */
function isAdminWrite(path: string, method: string): boolean {
  return (path === "/admin" || path.startsWith("/admin/")) && method !== "GET" && method !== "HEAD";
}

export async function handle(
  request: Request,
  env: EdgeEnv,
  render: RenderPage,
): Promise<Response> {
  const access = await accessGate(request, env);
  if (access instanceof Response) return access;

  const url = new URL(request.url);
  const path = url.pathname;
  // A service token (the availability probe) has no address and gets the page itself.
  if (path === "/sign-in" && request.method === "GET" && (access?.Email ?? null) !== null) {
    return accessSignInRedirect(url);
  }
  if (
    path === "/api" ||
    path.startsWith("/api/") ||
    path === "/auth" ||
    path.startsWith("/auth/") ||
    isAdminWrite(path, request.method)
  ) {
    return forwardToApi(env.API, request);
  }

  const hasNextCookie = path === "/" && readCookie(request, NEXT_PATH_COOKIE) !== null;
  if (hasNextCookie) {
    const next = safeNextPath(readCookie(request, NEXT_PATH_COOKIE));
    if (next !== null && next !== "/") {
      const redirect = new Response(null, {
        status: 303,
        headers: { Location: new URL(next, url).href, "Set-Cookie": CLEAR_NEXT_PATH },
      });
      return secured(redirect, contentSecurityPolicy(newNonce()));
    }
  }

  const policy = contentSecurityPolicy(newNonce());
  const headers = new Headers(request.headers);
  // Next.js reads the nonce from the policy on the request and puts it on its own scripts.
  headers.set("Content-Security-Policy", policy);
  headers.set(PATH_HEADER, `${path}${url.search}`);
  const page = await render(new Request(request, { headers }));
  // The brief is API HTML with untrusted text: it keeps the API's stricter policy.
  const response = secured(
    new Response(page.body, page),
    BRIEF_PATH.test(path) ? BRIEF_CONTENT_SECURITY_POLICY : policy,
  );
  if (hasNextCookie) response.headers.append("Set-Cookie", CLEAR_NEXT_PATH);
  return response;
}

/**
 * Where Access is the sign-in, the sign-in page has nothing to ask (ADR 0194): it goes to the
 * API, which starts a session, and the requested page waits in the cookie as it does for an
 * emailed link. After "Sign out" it ends the Access session instead, or the next page would
 * sign the user in again.
 */
function accessSignInRedirect(url: URL): Response {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (url.searchParams.has(SIGNED_OUT_PARAM)) {
    headers.set("Location", new URL("/cdn-cgi/access/logout", url).href);
  } else {
    headers.set("Location", new URL("/auth/access", url).href);
    const next = safeNextPath(url.searchParams.get("next"));
    if (next !== null) {
      headers.set(
        "Set-Cookie",
        `${NEXT_PATH_COOKIE}=${encodeURIComponent(next)}; Path=/; Max-Age=${NEXT_PATH_MAX_AGE_SECONDS}; Secure; SameSite=Lax`,
      );
    }
  }
  return secured(new Response(null, { status: 303, headers }), contentSecurityPolicy(newNonce()));
}

/** A `__Host-` cookie is only replaced by one with the same attributes. */
const CLEAR_NEXT_PATH = `${NEXT_PATH_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;

function secured(response: Response, policy: string): Response {
  response.headers.set("Content-Security-Policy", policy);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  return response;
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (header === null) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}
