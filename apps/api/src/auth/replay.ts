import { QueueMessageEnvelopeSchema, type QueueMessageEnvelope } from "@roi/models";

import { type SqlDatabase } from "../sql.js";

export type QueuePort = { send(body: unknown): Promise<void> };

export type ReplayQueues = {
  Publication: QueuePort;
  Document: QueuePort;
  Text: QueuePort;
  Model: QueuePort;
  Embedding: QueuePort;
};

export type ReplayOutcome = "replayed" | "not-dead-lettered" | "unknown-message";

/** The queue the pipeline sends this type to (ADR 0047, ADR 0053, ADR 0196). */
export function queueOf(queues: ReplayQueues, type: QueueMessageEnvelope["Type"]): QueuePort {
  if (type === "document.ingest") return queues.Document;
  if (type === "document.extract_text") return queues.Text;
  if (type === "publication.triage" || type === "publication.extract" || type === "candidate.run") {
    return queues.Model;
  }
  if (type === "publication.embed") return queues.Embedding;
  return queues.Publication;
}

/**
 * Sends a dead-lettered message again with its original ID (REQ-DATA-011 AC4). Consumers claim
 * by message ID, so a replay cannot create duplicates.
 */
export async function replayDeadLetter(
  db: SqlDatabase,
  queues: ReplayQueues,
  messageId: string,
  now: string,
): Promise<ReplayOutcome> {
  const row = await db
    .prepare("SELECT status, payload_json FROM queue_message_log WHERE message_id = ?")
    .bind(messageId)
    .first<{ status: string; payload_json: string | null }>();
  if (!row) return "unknown-message";
  if (row.status !== "dead-lettered" || row.payload_json === null) return "not-dead-lettered";

  const envelope = {
    ...QueueMessageEnvelopeSchema.parse(JSON.parse(row.payload_json)),
    Attempt: 0,
  };
  const run = envelope.Ids.RunId
    ? await db
        .prepare("SELECT status FROM ingestion_run WHERE id = ?")
        .bind(envelope.Ids.RunId)
        .first<{ status: string }>()
    : null;

  const statements = [
    db
      .prepare(
        "UPDATE queue_message_log SET status = 'pending', dead_letter = 0, attempts = 0, last_error = NULL, updated_at = ? WHERE message_id = ?",
      )
      .bind(now, messageId),
  ];
  if (run && run.status === "failed") {
    statements.push(
      db
        .prepare("UPDATE ingestion_run SET status = 'running', ended_at = NULL WHERE id = ?")
        .bind(envelope.Ids.RunId ?? ""),
    );
  }
  await db.batch(statements);

  try {
    await queueOf(queues, envelope.Type).send(envelope);
  } catch (error) {
    await db
      .prepare(
        "UPDATE queue_message_log SET status = 'dead-lettered', dead_letter = 1, updated_at = ? WHERE message_id = ?",
      )
      .bind(now, messageId)
      .run();
    if (run && run.status === "failed" && envelope.Ids.RunId) {
      await db
        .prepare("UPDATE ingestion_run SET status = 'failed', ended_at = ? WHERE id = ?")
        .bind(now, envelope.Ids.RunId)
        .run();
    }
    throw error;
  }
  return "replayed";
}
