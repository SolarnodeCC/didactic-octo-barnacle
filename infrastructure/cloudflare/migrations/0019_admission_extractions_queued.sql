-- Migration 0019: the admission records when it queued its extractions (REQ-PROC-005,
-- REQ-PROC-010, ADR 0139). On staging on 2026-12-04 the admission completed but queueing its
-- extractions failed on an overloaded D1, and the recovery cron retried nothing because the
-- `admission_day` row existed. The recovery cron now also retries the queueing while this column
-- is empty. Days admitted before this migration are marked as queued, so nothing is sent twice.
-- Additive (expand only): a new nullable column (REQ-NFR-020).
ALTER TABLE admission_day ADD COLUMN extractions_queued_at TEXT;
UPDATE admission_day SET extractions_queued_at = ran_at WHERE extractions_queued_at IS NULL;
