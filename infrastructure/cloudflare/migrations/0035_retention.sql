-- Data retention (REQ-NFR-015, ADR 0171). The recovery cron of the pipeline Worker starts one
-- `retention_run` per UTC day and deletes, in bounded batches, the records past the periods of
-- the privacy document; the row is the job's run report (REQ-NFR-008).
CREATE TABLE retention_run (
  id TEXT PRIMARY KEY NOT NULL,
  day TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  counts_json TEXT NOT NULL DEFAULT '{}',
  failures_json TEXT NOT NULL DEFAULT '[]'
);

-- Model call records older than 12 months are kept as daily totals only.
CREATE TABLE model_call_day (
  day TEXT NOT NULL,
  run_kind TEXT NOT NULL,
  step_name TEXT NOT NULL,
  agent TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL,
  call_kind TEXT NOT NULL,
  cost_currency TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  invalid_outputs INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_amount REAL NOT NULL DEFAULT 0,
  estimated_cost REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, run_kind, step_name, agent, model, call_kind, cost_currency)
);

-- The age of each class is read by index.
CREATE INDEX ingestion_run_started_idx ON ingestion_run (started_at);
CREATE INDEX user_session_created_idx ON user_session (created_at);
CREATE INDEX sign_in_link_created_idx ON sign_in_link (created_at);
CREATE INDEX sign_in_link_invitation_idx ON sign_in_link (invitation_id);
CREATE INDEX audit_event_created_idx ON audit_event (created_at);
CREATE INDEX invitation_updated_idx ON invitation (updated_at);
CREATE INDEX account_webhook_event_received_idx ON account_webhook_event (received_at);
