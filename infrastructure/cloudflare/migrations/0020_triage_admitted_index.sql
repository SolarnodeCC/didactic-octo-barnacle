-- Migration 0020: an index for queueing the admitted extractions (REQ-PROC-005, REQ-PROC-010,
-- ADR 0141). Without it, the select of admitted publications without an extraction scans every
-- publication row and sorts the result. On staging on 2026-12-06 that took about 6 s, and the
-- next statement of the admission cron and of the recovery retry failed on an overloaded D1.
-- Additive (expand only): a new partial index (REQ-NFR-020).
CREATE INDEX triage_decision_admitted_idx ON triage_decision (admitted_on, publication_id)
  WHERE accepted = 1;
