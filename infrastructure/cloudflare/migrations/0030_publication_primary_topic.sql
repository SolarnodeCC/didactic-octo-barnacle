-- The primary OpenAlex topic of a publication, for topic trends (ADR 0164; REQ-DASH-003).
-- Ingestion sets it from the OpenAlex record; an arXiv-only publication has none. Rows that
-- existed before this migration start unchecked, and the recovery cron fills them in batches
-- from `topics_json`, then marks them checked. Adding a column with a constant default does
-- not rewrite the table.

ALTER TABLE publication ADD COLUMN primary_topic TEXT;
ALTER TABLE publication ADD COLUMN primary_topic_checked INTEGER NOT NULL DEFAULT 0
  CHECK (primary_topic_checked IN (0, 1));

-- The trends count reads this index only: publications per month and topic in a date range.
CREATE INDEX publication_published_topic_idx ON publication (published_at, retracted, primary_topic);

-- The backfill finds its next batch without a table scan.
CREATE INDEX publication_topic_unchecked_idx ON publication (id) WHERE primary_topic_checked = 0;
