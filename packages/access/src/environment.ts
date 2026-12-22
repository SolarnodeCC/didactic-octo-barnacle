import { AccessVerifier, normaliseTeamDomain, type AccessIdentity } from "./access.js";

/** The variables that turn Access sign-in on (wrangler.toml, `Product deploy`). */
export type AccessEnv = {
  ENVIRONMENT?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
};

// Not `fetch` itself: calling it detached from the global scope fails in Workers.
const workerFetch: typeof fetch = (input, init) => fetch(input, init);

let cached: { Key: string; Verifier: AccessVerifier } | null = null;

/**
 * Staging signs in with Cloudflare Access only (ADR 0194). Local, preview, and e2e keep
 * invitations and sign-in links. The dashboard and the API both ask this one function.
 */
export function accessRequired(env: AccessEnv): boolean {
  return env.ENVIRONMENT === "staging";
}

/** The identity of a valid token; null for any other token, and always while unconfigured. */
export async function verifyAccessToken(
  env: AccessEnv,
  token: string | null,
): Promise<AccessIdentity | null> {
  const teamDomain = normaliseTeamDomain(env.ACCESS_TEAM_DOMAIN);
  const audience = (env.ACCESS_AUD ?? "").trim();
  if (teamDomain === null || audience === "") return null;
  const key = `${teamDomain} ${audience}`;
  if (cached?.Key !== key) {
    cached = {
      Key: key,
      Verifier: new AccessVerifier({
        TeamDomain: teamDomain,
        Audience: audience,
        Fetch: workerFetch,
        Now: () => Date.now(),
      }),
    };
  }
  return cached.Verifier.verify(token);
}
