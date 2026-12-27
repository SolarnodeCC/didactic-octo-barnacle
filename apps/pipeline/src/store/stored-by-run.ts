import { type SqlDatabase } from "./sql.js";
import { type IngestResult } from "../ingest/ingest-page.js";

/** IDs per query; D1 allows 100 bound values in one statement. */
const CHUNK = 90;

/**
 * The publications of a page that this run stored for the first time: the ones this delivery
 * created, and the ones an earlier delivery of the same page created before it failed. A
 * publication from before the run is left out, also when the page updated it.
 */
export async function storedByRun(
  db: SqlDatabase,
  page: Pick<IngestResult, "CreatedIds" | "KnownIds">,
  runStartedAt: string,
): Promise<string[]> {
  const ids = new Set(page.CreatedIds);
  const known = [...new Set(page.KnownIds)].filter((id) => !ids.has(id));
  for (let start = 0; start < known.length; start += CHUNK) {
    const chunk = known.slice(start, start + CHUNK);
    const { results } = await db
      .prepare(
        `SELECT id FROM publication WHERE id IN (${chunk.map(() => "?").join(", ")}) AND created_at >= ?`,
      )
      .bind(...chunk, runStartedAt)
      .all<{ id: string }>();
    for (const row of results) {
      ids.add(row.id);
    }
  }
  return [...ids];
}
