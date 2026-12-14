---
title: Phase 3 schema
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-14
related: [REQ-AGENT-007, REQ-AGENT-012, REQ-AGENT-016, REQ-REV-009, REQ-REV-010, REQ-REV-011]
---

# Phase 3 schema

What phase 3 stores, and which migrations it needs. The migrations are in `infrastructure/cloudflare/migrations/`, expand-only, and described where they were added: migrations 0009 to 0020 in the [phase 2 schema](../phase-2/schema.md).

## Tables phase 3 uses

| Table | Migration | Phase 3 use |
|---|---|---|
| `pipeline_run`, `pipeline_step` | 0015 | One run per candidate and Workflow instance chain; one row per agent step with `running`, `complete`, or `failed` (ADR 0117, ADR 0134) |
| `agent_output`, `evidence` | 0015 | Each agent's output, and its evidence items (`publication-quote`, `external-url`) |
| `opportunity`, `score_model`, `score` | 0015, 0024 | The opportunity of a candidate, scored by `placeholder-0` until migration 0024 makes score model `v1` active (ADR 0151) |
| `redrive` | 0011 | Re-drive rows with `item_kind` `candidate` (ADR 0136) |
| `model_call` | 0009, 0010, 0018 | A row per model call and per search call (`call_kind` `search`), with `wait_ms` and `concurrency` from the model-call limit (ADR 0135) |
| `output_review` | 0014, 0016 | Owner review of triage and extraction output (ADR 0116, ADR 0124) |

## Migrations phase 3 added

- **0018: model-call wait and concurrency** (ADR 0135; REQ-AGENT-012 AC4). Added during phase 2; described in the [phase 2 schema](../phase-2/schema.md#migration-0018-model-call-wait-and-concurrency).

The candidate re-drive (ADR 0136) and the real agent steps (ADR 0134) needed no migration: they use the tables above.

## Still needed

- **WP8, review of agent output** (REQ-REV-009 to REQ-REV-011): `output_review` reviews triage decisions and extraction candidates only. Reviewing the output of the six agents, and drafting golden-set entries from it, needs a review target for `agent_output`. The migration is designed with WP8.
- **WP2 rollout:** a daily limit of candidate runs is a configuration key, not a column; it needs no migration.
- **WP9:** the opportunity ID in log lines (REQ-NFR-008 AC1) needs no migration.

The next free migration number is 0024 (0021 and 0022 are review-tool indexes, ADR 0144 and ADR 0145; 0023 holds the run report indexes, ADR 0146). Organization-scoped tables arrive with phase 4 (ADR 0019).
