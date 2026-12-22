import { ACCESS_HEADER, AccessVerifier, normaliseTeamDomain } from "./access";

/** Bindings the staging Access gate reads (wrangler.toml, Product deploy). */
export type AccessEnv = {
  ENVIRONMENT?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
};

// Not `fetch` itself: calling it detached from the global scope fails in Workers.
const workerFetch: typeof fetch = (input, init) => fetch(input, init);

let verifier: { Key: string; Verifier: AccessVerifier } | null = null;

/**
 * Staging sits behind Cloudflare Access (ADR 0187). Local, preview, and e2e stay open so
 * the product sign-in tests can run without an Access application.
 */
export function accessRequired(env: AccessEnv): boolean {
  return env.ENVIRONMENT === "staging";
}

/** The Resend webhook cannot complete an Access login; the API still checks the signature. */
export function isProviderWebhook(path: string, method: string): boolean {
  return path === "/auth/webhooks/resend" && method === "POST";
}

function verifierFor(env: AccessEnv): AccessVerifier | null {
  const teamDomain = normaliseTeamDomain(env.ACCESS_TEAM_DOMAIN);
  const audience = (env.ACCESS_AUD ?? "").trim();
  if (!teamDomain || audience === "") {
    return null;
  }
  const key = `${teamDomain} ${audience}`;
  if (verifier?.Key !== key) {
    verifier = {
      Key: key,
      Verifier: new AccessVerifier({
        TeamDomain: teamDomain,
        Audience: audience,
        Fetch: workerFetch,
        Now: () => Date.now(),
      }),
    };
  }
  return verifier.Verifier;
}

/**
 * Refuses a staging request that has no valid Access token. Unconfigured staging refuses
 * every request except the provider webhook, which Access lets through on its own path.
 */
export async function refuseWithoutAccess(
  request: Request,
  env: AccessEnv,
): Promise<Response | null> {
  if (!accessRequired(env)) {
    return null;
  }
  const path = new URL(request.url).pathname;
  if (isProviderWebhook(path, request.method)) {
    return null;
  }
  const current = verifierFor(env);
  if (current === null) {
    return new Response("Access is not configured", { status: 403 });
  }
  const identity = await current.verify(request.headers.get(ACCESS_HEADER));
  if (identity === null) {
    return new Response("Access denied", { status: 403 });
  }
  return null;
}
