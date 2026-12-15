import { getCloudflareContext } from "@opennextjs/cloudflare";
import { type ApiPort } from "./api";

/** The bindings of the dashboard Worker (wrangler.toml). */
export type DashboardEnv = { API: ApiPort; ENVIRONMENT: string; SUPPORT_EMAIL?: string };

function isApiPort(value: unknown): value is ApiPort {
  return (
    typeof value === "object" &&
    value !== null &&
    "fetch" in value &&
    typeof value.fetch === "function"
  );
}

/** The API binding of this request; it is required, so a Worker without it fails loudly. */
export async function apiBinding(): Promise<ApiPort> {
  const { env } = await getCloudflareContext({ async: true });
  const binding: unknown = Reflect.get(env, "API");
  if (!isApiPort(binding)) throw new Error("the dashboard Worker has no API service binding");
  return binding;
}

/** A plain address: one `@`, no spaces, and no characters that would break a `mailto:` link. */
const ADDRESS = /^[^\s@<>"'?&#]+@[^\s@<>"'?&#]+\.[^\s@<>"'?&#]+$/u;

/** The support address of this environment (REQ-ACC-011 AC1), or null while none is set. */
export function supportAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim();
  return ADDRESS.test(address) ? address : null;
}

/** The `SUPPORT_EMAIL` variable of this Worker, checked with `supportAddress`. */
export async function supportEmail(): Promise<string | null> {
  const { env } = await getCloudflareContext({ async: true });
  return supportAddress(Reflect.get(env, "SUPPORT_EMAIL"));
}
