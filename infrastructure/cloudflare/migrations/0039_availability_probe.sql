-- Availability probes of the dashboard and the API (REQ-NFR-017 AC3, ADR 0186).
-- The recovery cron writes one row per target every 30 minutes. Rows older than 40 days
-- are deleted by the same job. Expand-only.
CREATE TABLE availability_probe (
  id TEXT PRIMARY KEY NOT NULL,
  probed_at TEXT NOT NULL,
  target TEXT NOT NULL CHECK (target IN ('dashboard', 'api')),
  ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
  status INTEGER
);

CREATE INDEX availability_probe_probed_at_idx ON availability_probe (probed_at);
