-- Migration 0043: cases the owner confirmed as golden-set entries (ADR 0211; REQ-REV-016).
-- Additive (expand only): a new table that the pipeline never reads or writes (REQ-NFR-020,
-- ADR 0028).

-- One row per publication: the labels exactly as the owner saw and confirmed them, with the
-- title and abstract they quote. Confirming again replaces the row and withdrawing deletes it.
-- `confirmed_by_opaque` is the Cloudflare Access subject. The weekly export reads this table and
-- opens a draft pull request; it writes nothing back.
CREATE TABLE golden_case (
  publication_id TEXT PRIMARY KEY NOT NULL REFERENCES publication (id),
  labels_json TEXT NOT NULL,
  confirmed_by_opaque TEXT NOT NULL,
  confirmed_at TEXT NOT NULL
);
