-- Migration 0042: the live judge and the daily review cases (ADR 0209; REQ-REV-013, REQ-REV-014).
-- Additive (expand only): two new tables (REQ-NFR-020, ADR 0028).

-- The day's sample of live output and what the judge said about it. The whole sample is written
-- as `pending` first, so a run that stops halfway continues with the same items. A target is
-- judged once. `reason` is model text and is cleared when an author of the publication is erased.
CREATE TABLE output_judgement (
  id TEXT PRIMARY KEY NOT NULL,
  day TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  target_kind TEXT NOT NULL CHECK (target_kind IN ('triage', 'candidate', 'agent-output')),
  target_id TEXT NOT NULL,
  publication_id TEXT NOT NULL REFERENCES publication (id),
  agent TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'judged', 'failed')),
  verdict TEXT CHECK (verdict IS NULL OR verdict IN ('correct', 'incorrect', 'unsure')),
  tags_json TEXT NOT NULL DEFAULT '[]',
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 400),
  model TEXT,
  rubric_version TEXT,
  created_at TEXT NOT NULL,
  judged_at TEXT,
  CHECK (status <> 'judged' OR verdict IS NOT NULL),
  UNIQUE (target_kind, target_id)
);

CREATE INDEX output_judgement_day_idx ON output_judgement (day, position);
CREATE INDEX output_judgement_publication_idx ON output_judgement (publication_id);

-- The few cases the owner reviews a day. `source` says why a case was picked; the review tool
-- shows it only after the owner's verdict. One case per publication a day, and a target is a
-- case once.
CREATE TABLE review_case (
  day TEXT NOT NULL,
  publication_id TEXT NOT NULL REFERENCES publication (id),
  target_kind TEXT NOT NULL CHECK (target_kind IN ('triage', 'candidate', 'agent-output')),
  target_id TEXT NOT NULL,
  agent TEXT,
  source TEXT NOT NULL CHECK (source IN ('user', 'judge', 'check', 'random')),
  position INTEGER NOT NULL CHECK (position >= 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (day, publication_id),
  UNIQUE (target_kind, target_id)
);
