import { hasSpaceOrControl } from "./safe";

/**
 * The page a user returns to after sign-in (REQ-DASH-014 AC2). Only a path of this site is
 * accepted, so the value cannot send the user to another site.
 */

/** The cookie that holds the requested page while the sign-in link is on its way. */
export const NEXT_PATH_COOKIE = "__Host-roi_next";
export const NEXT_PATH_MAX_AGE_SECONDS = 60 * 60;

/** The query parameter of the sign-in page after "Sign out" (src/edge.ts ends the Access session). */
export const SIGNED_OUT_PARAM = "signed-out";

/** The request header that carries the requested page from the Worker edge (src/edge.ts) to the pages. */
export const PATH_HEADER = "x-roi-path";

const MAX_PATH_LENGTH = 512;

/** The path to return to, or null when the value is not a path of this site. */
export function safeNextPath(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value.length === 0 || value.length > MAX_PATH_LENGTH) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  if (hasSpaceOrControl(value) || value.includes("\\")) return null;
  // Resolving against a fixed origin catches any other form that leaves the site.
  const resolved = new URL(value, "https://dashboard.invalid");
  if (resolved.origin !== "https://dashboard.invalid") return null;
  // The API's own pages and the sign-in pages are never a target.
  const path = resolved.pathname;
  if (path.startsWith("/api/") || path.startsWith("/auth/") || path === "/sign-in") return null;
  return `${path}${resolved.search}`;
}

/**
 * The sign-in page that returns to `path` (REQ-DASH-014 AC2). `expired` says that the browser
 * still held a session cookie, so the page can tell the user that the session ended.
 */
export function signInPath(path: string | null, expired: boolean): string {
  const params = new URLSearchParams();
  if (expired) params.set("expired", "1");
  const next = safeNextPath(path);
  if (next !== null && next !== "/") params.set("next", next);
  const query = params.toString();
  return query === "" ? "/sign-in" : `/sign-in?${query}`;
}
