/**
 * The phase 1 measurements, one read-only query each (docs/kt/data-sources/ingestion-scope.md,
 * "Measure in phase 1"). The names are the keys of the results; the CLI runs them one by
 * one against D1, and the tests run the same text against a database with the real
 * migrations.
 *
 * Staging D1 has no table statistics, so the corpus reads name the covering indexes of
 * migration 0038 (ADR 0181). Quality still needs each abstract length, and one query over
 * every abstract overloads D1, so that measurement is a page of source records.
 */
export type MeasurementQuery = { Name: MeasurementName; Sql: string };

export type MeasurementName =
  | "runs_per_day"
  | "publications_per_publication_day"
  | "quality_by_source"
  | "documents_by_license"
  | "document_messages"
  | "dead_letters"
  | "overview";

/** Source records read by one quality query. Each page loads that many publication rows. */
export const MEASURE_PAGE_SIZE = 500;

const SAFE_ID = /^[A-Za-z0-9_-]*$/;

/**
 * One page of the quality measurement, ordered by source-record id. `afterId` is empty on
 * the first page. The id is limited to the characters the store uses, so it can be written
 * into the statement that `wrangler d1 execute --command` runs.
 */
export function qualityPageSql(afterId: string, pageSize: number = MEASURE_PAGE_SIZE): string {
  if (!SAFE_ID.test(afterId)) {
    throw new Error("A quality page cursor is not a source-record id.");
  }
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    throw new Error("A quality page size must be a positive integer.");
  }
  return `SELECT s.id AS id, s.source AS source, p.id AS publication_id, p.completeness AS completeness,
  p.has_storable_pdf AS has_storable_pdf, length(p.abstract) AS abstract_chars
FROM source_record s JOIN publication p ON p.id = s.publication_id
WHERE s.id > '${afterId}' ORDER BY s.id LIMIT ${pageSize}`;
}

export const MEASUREMENT_QUERIES: readonly MeasurementQuery[] = [
  {
    Name: "runs_per_day",
    Sql: `SELECT substr(started_at, 1, 10) AS day, source, COUNT(*) AS runs,
  SUM(status = 'succeeded') AS succeeded, SUM(status = 'partial') AS partial, SUM(status = 'failed') AS failed,
  SUM(json_extract(counts_json, '$.Fetched')) AS fetched, SUM(json_extract(counts_json, '$.Created')) AS created,
  SUM(json_extract(counts_json, '$.Updated')) AS updated, SUM(json_extract(counts_json, '$.Skipped')) AS skipped,
  SUM(json_extract(counts_json, '$.Failed')) AS failed_items, SUM(json_extract(counts_json, '$.DeadLettered')) AS dead_lettered,
  SUM(pages_done) AS pages, ROUND(AVG((julianday(ended_at) - julianday(started_at)) * 86400)) AS avg_seconds
FROM ingestion_run GROUP BY day, source ORDER BY day, source`,
  },
  {
    // The arrival rate by publication date does not depend on when we ingested, so the
    // 90-day backfill of the first run already gives a daily rate. The covering indexes
    // keep the read off the publication row, which holds the abstract.
    Name: "publications_per_publication_day",
    Sql: `SELECT p.published_at AS day, s.source AS source, COUNT(DISTINCT p.id) AS publications
FROM publication p INDEXED BY publication_measure_published_idx
JOIN source_record s INDEXED BY source_record_measure_idx ON s.publication_id = p.id
WHERE p.published_at IS NOT NULL GROUP BY p.published_at, s.source ORDER BY p.published_at, s.source`,
  },
  {
    Name: "quality_by_source",
    Sql: qualityPageSql(""),
  },
  {
    Name: "documents_by_license",
    Sql: "SELECT license, COUNT(*) AS documents FROM document INDEXED BY document_license_idx GROUP BY license ORDER BY documents DESC",
  },
  {
    Name: "document_messages",
    Sql: `SELECT status, CASE WHEN last_error IS NULL THEN 'none' ELSE substr(last_error, 1, instr(last_error || ':', ':') - 1) END AS reason,
  COUNT(*) AS messages
FROM queue_message_log WHERE type = 'document.ingest' GROUP BY status, reason ORDER BY messages DESC`,
  },
  {
    Name: "dead_letters",
    Sql: "SELECT type, COUNT(*) AS messages FROM queue_message_log WHERE status = 'dead-lettered' GROUP BY type",
  },
  {
    Name: "overview",
    Sql: `SELECT (SELECT COUNT(*) FROM publication) AS publications,
  (SELECT MIN(created_at) FROM publication) AS first_stored_at, (SELECT MAX(created_at) FROM publication) AS last_stored_at,
  (SELECT COUNT(*) FROM title_author_review) AS duplicates_flagged,
  (SELECT COUNT(*) FROM ingestion_run WHERE failures_json LIKE '%page cap%') AS runs_stopped_by_page_cap,
  (SELECT COUNT(*) FROM alert_state) AS alert_keys, (SELECT COALESCE(SUM(occurrences), 0) FROM alert_state) AS alerts,
  (SELECT COUNT(*) FROM author_erasure) AS erasures`,
  },
];
