-- When the vector of a publication with an opportunity got its `has_opportunity` metadata
-- (REQ-API-006, ADR 0198). Empty: not marked yet, so the recovery cron still does it.
-- Expand-only.
ALTER TABLE embedding ADD COLUMN opportunity_marked_at TEXT;
