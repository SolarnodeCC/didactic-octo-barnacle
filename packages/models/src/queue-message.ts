import { z } from "zod";

import { IsoDateTimeSchema, SourceNameSchema } from "./common.js";

/**
 * Message types of docs/kt/architecture/defaults.md. A type is added here when its
 * producer and consumer exist.
 */
export const QueueMessageTypeSchema = z.enum([
  "source.fetch_page",
  "document.ingest",
  "document.extract_text",
  "publication.triage",
  "publication.extract",
  "retraction.check_page",
  "publication.embed",
  "candidate.run",
]);

export type QueueMessageType = z.infer<typeof QueueMessageTypeSchema>;

export const QueueMessageStatusSchema = z.enum([
  "pending",
  "processing",
  "completed",
  "failed",
  "dead-lettered",
]);

export type QueueMessageStatus = z.infer<typeof QueueMessageStatusSchema>;

/** The only values a message may carry: IDs and a page number, never a payload. */
export const QueueMessageIdsSchema = z
  .object({
    RunId: z.string().min(1).optional(),
    Source: SourceNameSchema.optional(),
    Page: z.number().int().nonnegative().optional(),
    PublicationId: z.string().min(1).optional(),
    DocumentId: z.string().min(1).optional(),
    CandidateId: z.string().min(1).optional(),
    /** The `embedding_index` row a `publication.embed` message writes to (ADR 0056). */
    IndexId: z.string().min(1).optional(),
    /**
     * The last `source_record.id` of the previous arXiv page of a retraction check: the next
     * page starts after it, so no page reads the rows before it again (ADR 0140).
     */
    After: z.string().min(1).optional(),
  })
  .strict();

export type QueueMessageIds = z.infer<typeof QueueMessageIdsSchema>;

/** Typed queue envelope: schema version, IDs, and attempt (REQ-DATA-011 AC2). */
export const QueueMessageEnvelopeSchema = z
  .object({
    MessageId: z.string().min(1),
    Type: QueueMessageTypeSchema,
    SchemaVersion: z.string().min(1),
    Ids: QueueMessageIdsSchema,
    Attempt: z.number().int().nonnegative(),
  })
  .strict();

export type QueueMessageEnvelope = z.infer<typeof QueueMessageEnvelopeSchema>;

export const QueueMessageLogSchema = z.object({
  MessageId: z.string().min(1),
  Type: QueueMessageTypeSchema,
  SchemaVersion: z.string().min(1),
  Status: QueueMessageStatusSchema,
  Attempts: z.number().int().nonnegative(),
  DeadLetter: z.boolean(),
  LastError: z.string().nullable(),
  CreatedAt: IsoDateTimeSchema,
  UpdatedAt: IsoDateTimeSchema,
});

export type QueueMessageLog = z.infer<typeof QueueMessageLogSchema>;
