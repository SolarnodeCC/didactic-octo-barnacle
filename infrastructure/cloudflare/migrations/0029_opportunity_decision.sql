-- Decision status of an opportunity (ADR 0156; REQ-DASH-004). A decision belongs to the
-- organization of the user who records it; the latest decision of the organization is the
-- opportunity's status there, and earlier decisions stay as history. `score_id` is the score that
-- was current when the decision was made, for the calibration export (ADR 0025). A decision never
-- changes the score or a ranking. `user_id` is cleared when the user deletes their account, which
-- leaves a deleted-user marker (REQ-ACC-008 AC2).

CREATE TABLE opportunity_decision (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organization (id),
  opportunity_id TEXT NOT NULL REFERENCES opportunity (id),
  score_id TEXT REFERENCES score (id),
  user_id TEXT REFERENCES app_user (id),
  status TEXT NOT NULL CHECK (status IN ('pursued', 'parked', 'rejected')),
  note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL
);

CREATE INDEX opportunity_decision_opportunity_idx
  ON opportunity_decision (organization_id, opportunity_id, created_at);
CREATE INDEX opportunity_decision_user_idx ON opportunity_decision (user_id);
