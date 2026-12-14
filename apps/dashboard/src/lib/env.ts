import { getCloudflareContext } from "@opennextjs/cloudflare";
import { type ApiPort } from "./api";

/** The bindings of the dashboard Worker (wrangler.toml). */
export type DashboardEnv = { API: ApiPort; ENVIRONMENT: string };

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
