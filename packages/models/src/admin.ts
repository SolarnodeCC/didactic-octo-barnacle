import { z } from "zod";

import { ErasureReasonSchema } from "./erasure.js";
import { SessionViewSchema, UserRoleSchema } from "./auth.js";

/**
 * Contracts of the remaining admin routes of phase 4: queue replay, the data-subject export,
 * author erasure, and one run report (REQ-DATA-011, REQ-NFR-016, REQ-NFR-019, ADR 0030).
 */

export const ReplayQueueRequestSchema = z
  .object({ MessageId: z.string().trim().min(1).max(200) })
  .strict();
export type ReplayQueueRequest = z.infer<typeof ReplayQueueRequestSchema>;

export const ReplayQueueResponseSchema = z
  .object({
    MessageId: z.string().min(1),
    Outcome: z.enum(["replayed", "not-dead-lettered", "unknown-message"]),
  })
  .strict();
export type ReplayQueueResponse = z.infer<typeof ReplayQueueResponseSchema>;

export const EraseAuthorRequestSchema = z.object({ Reason: ErasureReasonSchema }).strict();
export type EraseAuthorRequest = z.infer<typeof EraseAuthorRequestSchema>;

export const EraseAuthorResponseSchema = z
  .object({
    Outcome: z.enum(["erased", "already-erased"]),
    ErasureId: z.string().min(1),
    AuthorshipsRemoved: z.number().int().min(0).optional(),
    PublicationsUpdated: z.number().int().min(0).optional(),
  })
  .strict();
export type EraseAuthorResponse = z.infer<typeof EraseAuthorResponseSchema>;

/** `GET /admin/dsar/:userId`: the personal data of one user, without session tokens. */
export const DsarResponseSchema = z
  .object({
    User: z
      .object({
        Id: z.string(),
        Name: z.string(),
        Email: z.string(),
        Role: UserRoleSchema,
        Status: z.enum(["active", "deactivated"]),
        CreatedAt: z.string(),
      })
      .strict(),
    Sessions: z.array(SessionViewSchema),
    Reviews: z.array(
      z
        .object({
          Id: z.string(),
          OpportunityId: z.string(),
          ScoreId: z.string(),
          State: z.enum(["confirmed", "disputed"]),
          Reason: z.string().nullable(),
          CreatedAt: z.string(),
        })
        .strict(),
    ),
    Decisions: z.array(
      z
        .object({
          Id: z.string(),
          OpportunityId: z.string(),
          ScoreId: z.string().nullable(),
          Status: z.enum(["pursued", "parked", "rejected"]),
          Note: z.string().nullable(),
          CreatedAt: z.string(),
        })
        .strict(),
    ),
  })
  .strict();
export type DsarResponse = z.infer<typeof DsarResponseSchema>;

/** `GET /admin/runs/:id`: one stored run and its report when the run has written one. */
export const AdminRunResponseSchema = z
  .object({
    Id: z.string().min(1),
    Kind: z.enum(["ingestion", "processing", "pipeline", "retention"]),
    Status: z.string().min(1),
    StartedAt: z.string().nullable(),
    EndedAt: z.string().nullable(),
    Report: z.unknown().nullable(),
  })
  .strict();
export type AdminRunResponse = z.infer<typeof AdminRunResponseSchema>;
