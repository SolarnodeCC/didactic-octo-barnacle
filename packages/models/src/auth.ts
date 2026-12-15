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

export const InvitationStateSchema = z.enum(["pending", "accepted", "expired", "revoked"]);
export type InvitationState = z.infer<typeof InvitationStateSchema>;

/** What Resend reported for the last invitation email (REQ-ACC-007 AC3); null before sending. */
export const InvitationDeliverySchema = z.enum(["sent", "failed", "bounced", "complained"]);
export type InvitationDelivery = z.infer<typeof InvitationDeliverySchema>;

export const InvitationViewSchema = z
  .object({
    Id: z.string(),
    Email: z.string(),
    Role: UserRoleSchema,
    State: InvitationStateSchema,
    Delivery: InvitationDeliverySchema.nullable(),
    ExpiresAt: z.string(),
    CreatedAt: z.string(),
  })
  .strict();
export type InvitationView = z.infer<typeof InvitationViewSchema>;

/** `GET /admin/invitations`. */
export const InvitationsResponseSchema = z
  .object({ Invitations: z.array(InvitationViewSchema) })
  .strict();

export const UserViewSchema = z
  .object({
    Id: z.string(),
    Email: z.string(),
    Name: z.string(),
    Role: UserRoleSchema,
    Status: z.enum(["active", "deactivated"]),
    CreatedAt: z.string(),
  })
  .strict();
export type UserView = z.infer<typeof UserViewSchema>;

/** `GET /admin/users`. */
export const UsersResponseSchema = z.object({ Users: z.array(UserViewSchema) }).strict();

/** `GET /auth/me`: a user, or an invited person who can only create the account. */
export const MeResponseSchema = z.discriminatedUnion("Kind", [
  z.object({ Kind: z.literal("user"), User: UserViewSchema, OrganizationId: z.string() }).strict(),
  z
    .object({
      Kind: z.literal("invited"),
      Email: z.string(),
      Role: UserRoleSchema,
      TermsVersion: z.string(),
    })
    .strict(),
]);
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const AuditEventViewSchema = z
  .object({
    Id: z.string(),
    ActorId: z.string().nullable(),
    Action: z.string(),
    TargetId: z.string().nullable(),
    CreatedAt: z.string(),
  })
  .strict();
export type AuditEventView = z.infer<typeof AuditEventViewSchema>;

/** `GET /admin/audit`: the newest 500 events of the organization. */
export const AuditResponseSchema = z.object({ Events: z.array(AuditEventViewSchema) }).strict();

/** `PATCH /auth/me` (REQ-ACC-010 AC1): only the name can change. */
export const UpdateMeRequestSchema = z.object({ Name: UserNameSchema }).strict();
export type UpdateMeRequest = z.infer<typeof UpdateMeRequestSchema>;

/** One of a user's recent sessions (REQ-ACC-010 AC2). No session identifier leaves the server. */
export const SessionViewSchema = z
  .object({
    CreatedAt: z.string(),
    LastSeenAt: z.string(),
    Device: z.string().nullable(),
    Current: z.boolean(),
    Active: z.boolean(),
  })
  .strict();
export type SessionView = z.infer<typeof SessionViewSchema>;

export const SessionsResponseSchema = z.object({ Sessions: z.array(SessionViewSchema) }).strict();
export type SessionsResponse = z.infer<typeof SessionsResponseSchema>;
