import { type UserRole } from "@roi/models";

import { type AuthDeps } from "./deps.js";
import { iso } from "./http.js";
import { type OrgScope } from "./scoped.js";
import { hashToken, newToken } from "./tokens.js";

/** Stores a pending invitation (REQ-ACC-002) and returns its token, which only a caller can send. */
export async function insertInvitation(
  scope: OrgScope,
  deps: AuthDeps,
  email: string,
  role: UserRole,
  invitedBy: string | null,
): Promise<{ Id: string; Token: string }> {
  const id = deps.NewId();
  const token = newToken();
  const now = deps.Now();
  await scope.run(
    `INSERT INTO invitation (organization_id, id, email, role, invited_by, token_hash, expires_at,
       status, created_at, updated_at)
     VALUES (:org, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    id,
    email,
    role,
    invitedBy,
    await hashToken(token),
    iso(now + deps.Config.InvitationTtlMs),
    iso(now),
    iso(now),
  );
  return { Id: id, Token: token };
}
