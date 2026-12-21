-- The daily processing report reads one run (REQ-NFR-008, REQ-NFR-005, REQ-NFR-023, ADR 0180).
-- Without these indexes, and with no table statistics on staging D1, the report scans every
-- triage decision, every extraction, and every candidate. On 2026-12-16, 12-17, 12-19, and
-- 12-21 that scan hit the D1 CPU time limit and the admission step `report` failed.
CREATE INDEX triage_decision_run_idx ON triage_decision (run_id);
CREATE INDEX extraction_result_run_idx ON extraction_result (run_id);
CREATE INDEX candidate_extraction_result_idx ON candidate (extraction_result_id);
