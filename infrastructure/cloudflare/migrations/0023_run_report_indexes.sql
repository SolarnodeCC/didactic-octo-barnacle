-- Migration 0023: indexes for the run report of an ingestion run (REQ-NFR-008, REQ-NFR-019,
-- ADR 0146). The report is built for every failed-run and dead-letter alert. Without these
-- indexes it reads every publication, every title-and-author review, and every completed queue
-- message to count the few of the run's own time window; on staging that overloaded D1, so the
-- alert's dedupe state could not be read and each repeat opened a new issue.
-- Additive (expand only): new indexes (REQ-NFR-020).
CREATE INDEX queue_message_log_type_updated_idx ON queue_message_log (type, updated_at);
CREATE INDEX publication_incomplete_updated_idx ON publication (updated_at)
  WHERE completeness = 'incomplete';
CREATE INDEX title_author_review_created_idx ON title_author_review (created_at);
