-- The usage view reads the repair share of the agent outputs of a range of days (REQ-DASH-008,
-- ADR 0168); this index keeps that read to the range instead of the whole table.
CREATE INDEX agent_output_created_idx ON agent_output (created_at);
