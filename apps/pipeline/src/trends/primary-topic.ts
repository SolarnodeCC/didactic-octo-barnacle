import { z } from "zod";

import { parseJsonWith } from "../parse-json.js";
import { type PipelineDeps } from "../queue/deps.js";

/**
 * Fills the primary OpenAlex topic of publications stored before migration 0030 (ADR 0164,
 * REQ-DASH-003). Ingestion sets the topic of new publications; this step reads a batch of
 * unchecked rows on each recovery cron, derives the topic from `topics_json`, and marks the rows
 * checked. A topic that ingestion set in the meantime is kept.
 */

/** Rows per recovery cron: about two days for the staging corpus at every 30 minutes. */
export const PRIMARY_TOPIC_BATCH = 2000;

/** Statements per D1 batch. */
const WRITE_CHUNK = 100;

/** An arXiv category such as `cs.CL`, `hep-th`, or `physics.optics`: not an OpenAlex topic. */
const ARXIV_CATEGORY = /^[a-z-]+(?:\.[A-Za-z-]+)?$/u;

/**
 * The OpenAlex topic in a stored topic list. The OpenAlex mapper lists each topic before its
 * field and subfield, in OpenAlex's order, so the first entry that is not an arXiv category is
 * the first OpenAlex topic. Only for a publication with an OpenAlex record.
 */
export function primaryTopicOf(topics: readonly string[], hasOpenAlex: boolean): string | null {
  if (!hasOpenAlex) return null;
  return topics.find((topic) => !ARXIV_CATEGORY.test(topic)) ?? null;
}

const TopicsSchema = z.array(z.string());

/** A stored list that does not parse gives no topic, so the row is still marked checked. */
function storedTopics(text: string): string[] {
  try {
    return parseJsonWith(TopicsSchema, text, "publication.topics_json");
  } catch {
    return [];
  }
}

export async function backfillPrimaryTopics(
  deps: Pick<PipelineDeps, "Db">,
  limit: number = PRIMARY_TOPIC_BATCH,
): Promise<number> {
  const { results } = await deps.Db.prepare(
    `SELECT p.id, p.topics_json,
            EXISTS (SELECT 1 FROM source_record r
                    WHERE r.publication_id = p.id AND r.source = 'openalex') AS has_openalex
     FROM publication p
     WHERE p.primary_topic_checked = 0
     LIMIT ?`,
  )
    .bind(limit)
    .all<{ id: string; topics_json: string; has_openalex: number }>();
  const statements = results.map((row) =>
    deps.Db.prepare(
      `UPDATE publication SET primary_topic = coalesce(primary_topic, ?), primary_topic_checked = 1
       WHERE id = ?`,
    ).bind(primaryTopicOf(storedTopics(row.topics_json), row.has_openalex === 1), row.id),
  );
  for (let start = 0; start < statements.length; start += WRITE_CHUNK) {
    await deps.Db.batch(statements.slice(start, start + WRITE_CHUNK));
  }
  return results.length;
}
