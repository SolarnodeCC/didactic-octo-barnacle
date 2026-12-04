-- Migration 0018: the global model-call limit of phase 3 (REQ-AGENT-012, ADR 0017, ADR 0135).
-- Each model call records how long it waited for a slot and how many calls were in flight when
-- it held one, so the run report can state the peak concurrency and the total wait (AC4).
-- Additive (expand only): two new columns with defaults (REQ-NFR-020).
ALTER TABLE model_call ADD COLUMN wait_ms INTEGER NOT NULL DEFAULT 0 CHECK (wait_ms >= 0);
ALTER TABLE model_call ADD COLUMN concurrency INTEGER CHECK (concurrency IS NULL OR concurrency >= 1);
