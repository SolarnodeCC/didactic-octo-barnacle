-- Migration 0022: indexes for the owner review tool's first-seen prompt versions (REQ-REV-006,
-- ADR 0144). The daily queue marks the decisions of prompt versions first seen within three days.
-- Without these indexes, finding the first day of every version groups every triage decision and
-- every extraction result; with them, it walks the distinct versions and reads the first entry of
-- each.
-- Additive (expand only): new indexes (REQ-NFR-020).
CREATE INDEX triage_decision_prompt_created_idx ON triage_decision (prompt_version, created_at);
CREATE INDEX extraction_result_prompt_created_idx ON extraction_result (prompt_version, created_at);
