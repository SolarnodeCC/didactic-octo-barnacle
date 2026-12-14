-- Migration 0024: score model version 1 and the readiness of a score (REQ-SCORE-001,
-- REQ-SCORE-003, REQ-SCORE-008, ADR 0151). Version 1 has the weights of scoring.md and the
-- derivation rules of ADR 0005 as `packages/scoring` implements them; it is the active model,
-- so the scoring step of the candidate Workflow uses it instead of `placeholder-0`.
-- `readiness_json` holds the evidence levels and the readiness label of the score; scores of
-- `placeholder-0` have none.
-- Additive (expand only): a nullable column and a new row (REQ-NFR-020).
ALTER TABLE score ADD COLUMN readiness_json TEXT;

INSERT INTO score_model (id, version, weights_json, derivation_rule_version, currency_rates_json, active)
VALUES (
  'sm_v1',
  'v1',
  '{"ScientificNovelty":20,"MarketPotential":25,"CompetitiveGap":20,"TechnicalFeasibility":15,"StrategicRelevance":20}',
  'adr-0005-v1',
  '{"EUR":1,"USD":0.91}',
  1
);
