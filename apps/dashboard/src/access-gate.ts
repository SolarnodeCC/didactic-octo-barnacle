import {
  ACCESS_HEADER,
  accessRequired,
  verifyAccessToken,
  type AccessEnv,
  type AccessIdentity,
} from "@roi/access";

export type { AccessEnv };

/**
 * The Access identity of a staging request, a refusal, or null where Access is not the sign-in
 * (local, preview, and e2e; ADR 0193, ADR 0194). Unconfigured staging refuses every request.
 */
export async function accessGate(
  request: Request,
  env: AccessEnv,
): Promise<AccessIdentity | Response | null> {
  if (!accessRequired(env)) return null;
  const identity = await verifyAccessToken(env, request.headers.get(ACCESS_HEADER));
  return identity ?? new Response("Access denied", { status: 403 });
}
