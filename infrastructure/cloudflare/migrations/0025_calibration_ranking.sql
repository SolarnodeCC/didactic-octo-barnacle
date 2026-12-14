-- Score calibration (REQ-SCORE-006, ADR 0152): the owner's blind ranking of a sample of complete,
-- scored opportunities, written by the owner review tool (apps/review).

-- One calibration set: a random sample drawn once. `ranked_on` is set when the owner finishes the
-- ranking; the order is then read-only.
CREATE TABLE calibration_set (
  id TEXT PRIMARY KEY NOT NULL,
  -- The active score model when the sample was drawn; every entry had a score under it.
  score_model_id TEXT NOT NULL REFERENCES score_model (id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ranked_on TEXT
);

-- One opportunity of a set. `position` is the owner's order, 1 for the best; an entry tied with
-- the one before it shares its rank.
CREATE TABLE calibration_entry (
  set_id TEXT NOT NULL REFERENCES calibration_set (id),
  opportunity_id TEXT NOT NULL REFERENCES opportunity (id),
  position INTEGER NOT NULL CHECK (position >= 1),
  tied_with_previous INTEGER NOT NULL DEFAULT 0 CHECK (tied_with_previous IN (0, 1)),
  PRIMARY KEY (set_id, opportunity_id),
  UNIQUE (set_id, position)
);
