-- The latest output of one agent for a candidate (REQ-NFR-017 AC1, ADR 0172). The opportunity
-- list reads the Research Analyst industries and the Startup Generator name of each row, and
-- its industry filter runs per opportunity; with only `agent_output_candidate_idx` and
-- `agent_output_agent_idx`, SQLite can pick the agent index and read every Research Analyst
-- output per row, which took seconds at 10,000 opportunities.
CREATE INDEX agent_output_candidate_agent_idx ON agent_output (candidate_id, agent, created_at);
