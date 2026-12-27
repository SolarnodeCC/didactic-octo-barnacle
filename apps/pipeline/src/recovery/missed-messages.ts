import { embedEnvelope, triageEnvelope, type PipelineDeps } from "../queue/deps.js";
import { sendEnvelopes } from "../queue/send.js";
import { shiftDays } from "../schedule/window.js";
import { registryIndexes } from "../store/embedding-index-repo.js";

/** Days back in which a publication without its message is looked for (ADR 0197). */
export const MISSED_MESSAGE_DAYS = 14;
/** Messages sent per step and day, so the sweep stays small next to the day's own work. */
export const MISSED_MESSAGES_PER_DAY = 1_000;

/**
 * Publications stored in the last `MISSED_MESSAGE_DAYS` full days for which the step's message
 * was never consumed. Each day is one query on `publication_created_at_idx`, so no single query
 * reads more than one day of publications.
 */
async function unprocessed(
  deps: PipelineDeps,
  day: string,
  /** The message ID is `prefix || publication ID || suffix`. */
  message: { Prefix: string; Suffix: string },
  result: { Sql: string; Values: string[] },
): Promise<string[]> {
  const ids: string[] = [];
  for (let back = 1; back <= MISSED_MESSAGE_DAYS && ids.length < MISSED_MESSAGES_PER_DAY; back++) {
    const { results } = await deps.Db.prepare(
      `SELECT p.id FROM publication p
       WHERE p.created_at >= ? AND p.created_at < ? AND p.retracted = 0
         AND NOT EXISTS (SELECT 1 FROM queue_message_log q WHERE q.message_id = ? || p.id || ?)
         AND NOT EXISTS (${result.Sql})
       ORDER BY p.created_at LIMIT ?`,
    )
      .bind(
        shiftDays(day, -back),
        shiftDays(day, 1 - back),
        message.Prefix,
        message.Suffix,
        ...result.Values,
        MISSED_MESSAGES_PER_DAY - ids.length,
      )
      .all<{ id: string }>();
    ids.push(...results.map((row) => row.id));
  }
  return ids;
}

/**
 * Sends the triage message of recent publications that never got one, for example because their
 * page was dead-lettered after it was stored (REQ-DATA-011 AC7, ADR 0197). A message that was
 * consumed, whatever its outcome, belongs to the re-drives and is left alone here.
 */
export async function sendMissedTriage(deps: PipelineDeps, day: string): Promise<number> {
  const queue = deps.Triage?.Queue;
  if (!queue) {
    return 0;
  }
  const ids = await unprocessed(
    deps,
    day,
    { Prefix: "triage:", Suffix: "" },
    { Sql: "SELECT 1 FROM triage_decision t WHERE t.publication_id = p.id", Values: [] },
  );
  await sendEnvelopes(queue, ids.map(triageEnvelope));
  deps.Log?.("triage.missed_sent", { day, sent: ids.length });
  return ids.length;
}

/** The same for the embedding of the current index; a backfill covers a new one (ADR 0056). */
export async function sendMissedEmbeddings(deps: PipelineDeps, day: string): Promise<number> {
  const embedding = deps.Embedding;
  if (!embedding?.Queue) {
    return 0;
  }
  const indexes = await registryIndexes(deps.Db, embedding.Environment);
  const current = indexes.find((index) => index.Current);
  if (!current) {
    return 0;
  }
  const ids = await unprocessed(
    deps,
    day,
    { Prefix: "embed:", Suffix: `:${current.Id}` },
    {
      Sql: "SELECT 1 FROM embedding e WHERE e.publication_id = p.id AND e.embedding_index_id = ?",
      Values: [current.Id],
    },
  );
  await sendEnvelopes(
    embedding.Queue,
    ids.map((id) => embedEnvelope(id, current.Id)),
  );
  deps.Log?.("embedding.missed_sent", { day, sent: ids.length });
  return ids.length;
}
