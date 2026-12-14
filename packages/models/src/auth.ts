import { z } from "zod";

/**
 * Contracts of the auth and admin API of `apps/api` (ADR 0011, ADR 0018, ADR 0153; REQ-ACC-001
 * to REQ-ACC-004, REQ-ACC-006, REQ-ACC-009, REQ-NFR-012). The request schemas are validated by
 * the Worker; the response types are shared with the dashboard.
 */

export const UserRoleSchema = z.enum(["viewer", "analyst", "admin"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

/** An email address, trimmed and lower case; at most 254 characters. */
export const EmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** A user's name: 1 to 100 characters after trimming (REQ-ACC-010 AC1). */
export const UserNameSchema = z.string().trim().min(1).max(100);

export const SignInRequestSchema = z.object({ Email: EmailSchema }).strict();
export type SignInRequest = z.infer<typeof SignInRequestSchema>;

/** A link token: 32 random bytes in base64url (REQ-ACC-002 AC3). */
export const LinkTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

export const CreateAccountRequestSchema = z
  .object({ Name: UserNameSchema, TermsVersion: z.string().min(1).max(40) })
  .strict();
export type CreateAccountRequest = z.infer<typeof CreateAccountRequestSchema>;

export const CreateInvitationRequestSchema = z
  .object({ Email: EmailSchema, Role: UserRoleSchema })
  .strict();
export type CreateInvitationRequest = z.infer<typeof CreateInvitationRequestSchema>;

export const UpdateUserRequestSchema = z.union([
  z.object({ Role: UserRoleSchema }).strict(),
  z.object({ Status: z.literal("deactivated") }).strict(),
]);
export type UpdateUserRequest = z.infer<typeof UpdateUserRequestSchema>;

export type InvitationState = "pending" | "accepted" | "expired" | "revoked";

export type InvitationView = {
  Id: string;
  Email: string;
  Role: UserRole;
  State: InvitationState;
  ExpiresAt: string;
  CreatedAt: string;
};

export type UserView = {
  Id: string;
  Email: string;
  Name: string;
  Role: UserRole;
  Status: "active" | "deactivated";
  CreatedAt: string;
};

/** `GET /auth/me`: a user, or an invited person who can only create the account. */
export type MeResponse =
  | { Kind: "user"; User: UserView; OrganizationId: string }
  | { Kind: "invited"; Email: string; Role: UserRole; TermsVersion: string };

export type AuditEventView = {
  Id: string;
  ActorId: string | null;
  Action: string;
  TargetId: string | null;
  CreatedAt: string;
};
