-- Migration 0021: an index for the owner review tool's reads of triage decisions in decision
-- order (REQ-REV-002, REQ-REV-006, ADR 0143). Without it, the list of recent decision days and the
-- previous and next lookups of the detail scan every decision. D1 query insights on staging for
-- 2026-12-07, 10:55 to 11:15 UTC, showed the two queries reading 4.7 and 4.6 million rows over a
-- table of about 64,000 rows.
-- Additive (expand only): a new index (REQ-NFR-020).
CREATE INDEX triage_decision_created_idx ON triage_decision (created_at, id);
