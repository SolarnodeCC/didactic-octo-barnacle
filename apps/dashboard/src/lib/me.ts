import { MeResponseSchema } from "@roi/models";
import { type z } from "zod";

/**
 * `GET /auth/me` as the dashboard reads it (REQ-ACC-010), with the API's own schema
 * (REQ-API-005 AC1). Parsed, never cast: a response of another shape counts as no session.
 */
export const MeSchema = MeResponseSchema;
export type Me = z.infer<typeof MeSchema>;
export type SignedInUser = Extract<Me, { Kind: "user" }>;
