-- Rescore under a score model version (REQ-ADM-003, ADR 0170). One row per rescore an admin
-- starts; the recovery cron of the pipeline Worker scores the stored agent outputs in batches,
-- moves `cursor` past the opportunities it handled, and adds to the counts and failures, so the
-- row is the job's run report (REQ-NFR-008). At most one job runs at a time.
CREATE TABLE rescore_job (
  id TEXT PRIMARY KEY NOT NULL,
  score_model_id TEXT NOT NULL REFERENCES score_model (id),
  status TEXT NOT NULL CHECK (status IN ('running', 'complete')),
  cursor TEXT,
  counts_json TEXT NOT NULL DEFAULT '{}',
  failures_json TEXT NOT NULL DEFAULT '[]',
  requested_by TEXT REFERENCES app_user (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE UNIQUE INDEX rescore_job_running_uidx ON rescore_job (status) WHERE status = 'running';
CREATE INDEX rescore_job_created_idx ON rescore_job (created_at);

-- The latest score of an opportunity under one score model, for the rescore and the switch of
-- the active model.
CREATE INDEX score_opportunity_model_idx ON score (opportunity_id, score_model_id, created_at);
