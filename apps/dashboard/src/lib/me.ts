import { UserRoleSchema } from "@roi/models";
import { z } from "zod";

/**
 * `GET /auth/me` as the dashboard reads it (REQ-ACC-010). Parsed, never cast: a response of
 * another shape counts as no session.
 */
export const MeSchema = z.discriminatedUnion("Kind", [
  z.object({
    Kind: z.literal("user"),
    OrganizationId: z.string(),
    User: z.object({
      Id: z.string(),
      Email: z.string(),
      Name: z.string(),
      Role: UserRoleSchema,
      Status: z.enum(["active", "deactivated"]),
      CreatedAt: z.string(),
    }),
  }),
  z.object({
    Kind: z.literal("invited"),
    Email: z.string(),
    Role: UserRoleSchema,
    TermsVersion: z.string(),
  }),
]);
export type Me = z.infer<typeof MeSchema>;
export type SignedInUser = Extract<Me, { Kind: "user" }>;
