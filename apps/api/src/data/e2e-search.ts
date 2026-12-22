import { type SearchHit, type SearchResult } from "@roi/vector-store";

import { type SqlDatabase } from "../sql.js";
import { type SearchPort } from "./search.js";

/**
 * Search for the dashboard's end-to-end environment (REQ-DASH-015, ADR 0177). That environment
 * has no Workers AI and no Vectorize, so this port ranks seeded publications by how many query
 * words occur in the title, the abstract, or the finding. Staging and production keep the
 * vector search of ADR 0157.
 */

type Row = {
  id: string;
  title: string;
  abstract: string | null;
  finding: string | null;
};

function wordsOf(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word.length >= 2);
}

/** A search port that reads the seeded D1 rows and needs no model call. */
export function createE2eSearchPort(db: SqlDatabase): SearchPort {
  return async (query: string): Promise<SearchResult> => {
    const words = wordsOf(query);
    if (words.length === 0) return { Ok: true, Hits: [] };
    const rows = await db
      .prepare(
        `SELECT p.id AS id, p.title AS title, p.abstract AS abstract, c.finding AS finding
         FROM publication p
         LEFT JOIN candidate c ON c.publication_id = p.id`,
      )
      .all<Row>();
    const hits: SearchHit[] = [];
    for (const row of rows.results) {
      const haystack = `${row.title} ${row.abstract ?? ""} ${row.finding ?? ""}`.toLowerCase();
      const matched = words.filter((word) => haystack.includes(word)).length;
      if (matched === 0) continue;
      hits.push({ PublicationId: row.id, Score: matched / words.length });
    }
    hits.sort(
      (left, right) =>
        right.Score - left.Score || left.PublicationId.localeCompare(right.PublicationId),
    );
    return { Ok: true, Hits: hits };
  };
}
