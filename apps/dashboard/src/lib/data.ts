import { ApiErrorSchema } from "@roi/models";
import { cookies } from "next/headers";
import { type z } from "zod";
import { type ApiPort } from "./api";
import { apiBinding } from "./env";

/**
 * A read of the data API for a page (REQ-API-001, ADR 0160): the browser's cookies go along,
 * the answer is parsed with the schema of `packages/models` (REQ-API-003), and every failure
 * becomes one of a few outcomes the page knows how to show.
 */
export type ApiRead<T> =
  | { Kind: "ok"; Data: T }
  | { Kind: "signed-out" }
  | { Kind: "not-found" }
  | { Kind: "invalid"; Message: string }
  | { Kind: "unavailable"; Message: string }
  | { Kind: "error"; Reference: string | null };

const BINDING_ORIGIN = "https://api.internal";

export async function readApi<T>(
  api: ApiPort,
  cookie: string,
  path: string,
  schema: z.ZodType<T>,
): Promise<ApiRead<T>> {
  let response: Response;
  try {
    response = await api.fetch(
      new Request(`${BINDING_ORIGIN}${path}`, {
        headers: { Cookie: cookie, Accept: "application/json" },
      }),
    );
  } catch {
    return { Kind: "error", Reference: null };
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = schema.safeParse(body);
    return parsed.success ? { Kind: "ok", Data: parsed.data } : { Kind: "error", Reference: null };
  }
  const error = ApiErrorSchema.safeParse(body);
  const reference = error.success ? error.data.Error.ReferenceId : null;
  const message = error.success ? error.data.Error.Message : "";
  // A forbidden page reads the same as a missing one (REQ-DASH-014 AC1).
  if (response.status === 401) return { Kind: "signed-out" };
  if (response.status === 403 || response.status === 404) return { Kind: "not-found" };
  if (response.status === 400) return { Kind: "invalid", Message: message };
  if (response.status === 429 || response.status === 503) {
    return { Kind: "unavailable", Message: message };
  }
  return { Kind: "error", Reference: reference };
}

/** The same read with the current request's cookies and the API binding. */
export async function readFromPage<T>(path: string, schema: z.ZodType<T>): Promise<ApiRead<T>> {
  const jar = await cookies();
  const cookie = jar
    .getAll()
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
  return readApi(await apiBinding(), cookie, path, schema);
}
