-- An admin rerun of a candidate is a new pipeline run (ADR 0166; REQ-ADM-002): `rerun_of` names
-- the run it reruns, and `reuse_completed` = 1 makes it reuse that run's completed steps, so it
-- starts at the first failed step. A rerun from the start has 0. Earlier runs keep their rows.
ALTER TABLE pipeline_run ADD COLUMN rerun_of TEXT REFERENCES pipeline_run (id);
ALTER TABLE pipeline_run ADD COLUMN reuse_completed INTEGER NOT NULL DEFAULT 0
  CHECK (reuse_completed IN (0, 1));
