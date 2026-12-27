import { publishedDay, upsertPublicationVectors, type VectorRecord } from "@roi/vector-store";

import { type PipelineDeps } from "../queue/deps.js";
import { registryIndexes } from "../store/embedding-index-repo.js";

/** Vectors marked per index and trigger; a day starts far fewer opportunities. */
export const MARK_PER_RUN = 100;
/** Vectorize returns at most 20 vectors per `getByIds`. */
const READ_BATCH = 20;

/** `CROSS JOIN` keeps this order: the opportunities are few, the embeddings are not. */
export const UNMARKED_SQL = `SELECT e.id AS embedding_id, p.id AS publication_id, p.published_at,
         (SELECT sr.source FROM source_record sr WHERE sr.publication_id = p.id
          ORDER BY sr.fetched_at, sr.id LIMIT 1) AS source
       FROM opportunity o
         CROSS JOIN candidate c ON c.id = o.candidate_id
         CROSS JOIN embedding e ON e.publication_id = c.publication_id AND e.embedding_index_id = ?
         CROSS JOIN publication p ON p.id = c.publication_id
       WHERE e.opportunity_marked_at IS NULL AND p.retracted = 0
       GROUP BY e.id LIMIT ?`;

type Row = {
  embedding_id: string;
  publication_id: string;
  published_at: string | null;
  source: string | null;
};

/**
 * Marks the vectors of publications that have an opportunity with `has_opportunity`, so search
 * by meaning ranks only those (REQ-API-006 AC1, ADR 0198). Run by the recovery cron: it picks up
 * new opportunities, the ones from before the mark existed, and a publication that was embedded
 * again. The stored vector is written back unchanged, with no model call. A vector that the
 * index does not return yet stays unmarked and is tried again on the next trigger.
 */
export async function markOpportunityVectors(deps: PipelineDeps): Promise<number> {
  const embedding = deps.Embedding;
  if (!embedding) {
    return 0;
  }
  let marked = 0;
  for (const entry of await registryIndexes(deps.Db, embedding.Environment)) {
    const index = embedding.Indexes[entry.Binding];
    if (!index) {
      continue;
    }
    const { results: rows } = await deps.Db.prepare(UNMARKED_SQL)
      .bind(entry.Id, MARK_PER_RUN)
      .all<Row>();
    for (let start = 0; start < rows.length; start += READ_BATCH) {
      const batch = rows.slice(start, start + READ_BATCH);
      const stored = new Map(
        (await index.getByIds(batch.map((row) => row.publication_id))).map((vector) => [
          vector.id,
          [...Array.from(vector.values)],
        ]),
      );
      const found = batch.filter((row) => stored.has(row.publication_id));
      if (found.length === 0) {
        continue;
      }
      // The vector first: when the D1 write fails, the next trigger writes the same vector again.
      await upsertPublicationVectors(
        index,
        found.map((row): VectorRecord => ({
          id: row.publication_id,
          values: stored.get(row.publication_id) ?? [],
          metadata: {
            source: row.source ?? "unknown",
            published_day: publishedDay(row.published_at),
            has_opportunity: 1,
          },
        })),
      );
      await deps.Db.prepare(
        `UPDATE embedding SET opportunity_marked_at = ? WHERE id IN (${found.map(() => "?").join(", ")})`,
      )
        .bind(deps.Now(), ...found.map((row) => row.embedding_id))
        .run();
      marked += found.length;
    }
  }
  if (marked > 0) {
    deps.Log?.("embedding.opportunities_marked", { marked });
  }
  return marked;
}
