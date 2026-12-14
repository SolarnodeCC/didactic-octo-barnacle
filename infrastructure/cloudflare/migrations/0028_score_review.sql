-- Score reviews (ADR 0155; REQ-SCORE-007, REQ-API-004). A review belongs to the organization of
-- the reviewer and to one score; it never changes the score. The latest review of the current
-- score defines its review state; earlier reviews stay as history. `user_id` is cleared when the
-- reviewer deletes their account, which leaves a deleted-user marker (REQ-ACC-008 AC2).

CREATE TABLE score_review (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organization (id),
  opportunity_id TEXT NOT NULL REFERENCES opportunity (id),
  score_id TEXT NOT NULL REFERENCES score (id),
  user_id TEXT REFERENCES app_user (id),
  state TEXT NOT NULL CHECK (state IN ('confirmed', 'disputed')),
  reason TEXT CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK (state = 'confirmed' OR reason IS NOT NULL)
);

CREATE INDEX score_review_score_idx ON score_review (organization_id, score_id, created_at);
CREATE INDEX score_review_opportunity_idx ON score_review (organization_id, opportunity_id, created_at);
CREATE INDEX score_review_user_idx ON score_review (user_id);

-- The ranked list reads the current score of complete opportunities by score.
CREATE INDEX opportunity_status_score_idx ON opportunity (pipeline_status, current_score_id);
