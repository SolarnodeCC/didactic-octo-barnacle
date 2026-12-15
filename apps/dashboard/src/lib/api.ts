import { type Me, MeSchema } from "./me";

/** The API Worker as the dashboard sees it: the service binding `API` (ADR 0159). */
export type ApiPort = { fetch(request: Request): Promise<Response> };

/** The base URL of requests through the binding; the API reads only the path and the headers. */
const BINDING_ORIGIN = "https://api.internal";

/**
 * The current session's principal, or null when the request has no valid session. Only the
 * cookie header goes to the API; any failure counts as signed out.
 */
export async function readSession(api: ApiPort, cookie: string | null): Promise<Me | null> {
  if (cookie === null || cookie === "") return null;
  let response: Response;
  try {
    response = await api.fetch(
      new Request(`${BINDING_ORIGIN}/auth/me`, {
        headers: { Cookie: cookie, Accept: "application/json" },
      }),
    );
  } catch {
    return null;
  }
  if (response.status !== 200) return null;
  const parsed = MeSchema.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

/**
 * Forwards a browser request for `/api/` or `/auth/` to the API Worker unchanged, so that the
 * API sees the browser's Origin, cookie, and CSRF header (REQ-NFR-014). Redirects are passed
 * back to the browser, not followed.
 */
export function forwardToApi(api: ApiPort, request: Request): Promise<Response> {
  return api.fetch(new Request(request, { redirect: "manual" }));
}
