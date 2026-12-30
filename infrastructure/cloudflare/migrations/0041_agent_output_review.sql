-- Migration 0041: verdicts of the owner review tool on the output of the six agents (ADR 0208;
-- REQ-REV-012). Additive (expand only): a new table that the pipeline never reads or writes
-- (REQ-NFR-020, ADR 0028). It is not `output_review`, because SQLite cannot widen the CHECK on
-- `output_review.target_kind` without rebuilding that table.

-- One row per verdict, with the rules of `output_review`: a newer row on the same output replaces
-- the current verdict, undo sets `withdrawn_at`, and `reviewer_opaque` is the Cloudflare Access
-- subject. `agent`, `model`, and `prompt_version` are copied from the judged output. `corrected`
-- says what the output should have been; the original stays in `agent_output`.
CREATE TABLE agent_output_review (
  id TEXT PRIMARY KEY NOT NULL,
  agent_output_id TEXT NOT NULL REFERENCES agent_output (id),
  publication_id TEXT NOT NULL REFERENCES publication (id),
  agent TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('correct', 'incorrect', 'unsure')),
  corrected TEXT CHECK (corrected IS NULL OR length(corrected) <= 2000),
  note TEXT CHECK (note IS NULL OR length(note) <= 500),
  tags_json TEXT NOT NULL DEFAULT '[]',
  reviewer_opaque TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  withdrawn_at TEXT
);

CREATE INDEX agent_output_review_output_idx ON agent_output_review (agent_output_id, created_at);
CREATE INDEX agent_output_review_publication_idx
  ON agent_output_review (publication_id, created_at);
