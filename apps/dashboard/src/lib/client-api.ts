import { z } from "zod";

// Zod's object parser first tries `new Function` to compile a faster parser. The browser runs under
// a content security policy without `unsafe-eval` (REQ-NFR-013 AC3), so that attempt is refused and
// reported as a violation; parse without it (ADR 0177).
z.config({ jitless: true });

/**
 * A state-changing call from the browser to the API (REQ-NFR-014): the CSRF token from
 * `GET /auth/csrf` goes into `X-CSRF-Token`, and the browser sends its own Origin and cookies.
 */

const CsrfSchema = z.object({ Token: z.string().min(1) });
const ErrorSchema = z.object({ Error: z.object({ Code: z.string(), Message: z.string() }) });

export type ApiResult =
  { Ok: true; Body: unknown } | { Ok: false; Status: number; Message: string };

const GENERIC_FAILURE = "The request did not go through. Try again in a moment.";

export async function callApi(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  body: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<ApiResult> {
  try {
    const csrf = CsrfSchema.safeParse(
      await (await fetcher("/auth/csrf", { credentials: "same-origin" })).json(),
    );
    if (!csrf.success) return { Ok: false, Status: 0, Message: GENERIC_FAILURE };
    const response = await fetcher(path, {
      method,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf.data.Token },
      body: JSON.stringify(body),
    });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) return { Ok: true, Body: data };
    const error = ErrorSchema.safeParse(data);
    return {
      Ok: false,
      Status: response.status,
      Message: error.success ? error.data.Error.Message : GENERIC_FAILURE,
    };
  } catch {
    return { Ok: false, Status: 0, Message: GENERIC_FAILURE };
  }
}
