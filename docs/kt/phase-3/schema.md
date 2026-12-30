---
title: Phase 3 schema
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-AGENT-007, REQ-AGENT-012, REQ-AGENT-016, REQ-REV-009, REQ-REV-010, REQ-REV-011, REQ-REV-012, REQ-REV-013, REQ-REV-014]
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
| `agent_output_review` | 0041 | Owner review of agent output (ADR 0208) |
| `output_judgement`, `review_case` | 0042 | What the live judge said about the daily sample, and the daily review cases (ADR 0209) |
| `golden_case` | 0043 | Golden-set labels the owner confirmed (ADR 0211) |

## Migrations phase 3 added

- **0018: model-call wait and concurrency** (ADR 0135; REQ-AGENT-012 AC4). Added during phase 2; described in the [phase 2 schema](../phase-2/schema.md#migration-0018-model-call-wait-and-concurrency).
- **0041: review of agent output** (ADR 0208; REQ-REV-012). `agent_output_review` (`id`, `agent_output_id`, `publication_id`, `agent`, `verdict`, `corrected`, `note`, `tags_json`, `reviewer_opaque`, `model`, `prompt_version`, `created_at`, `withdrawn_at`), with the limits and the rule for the current verdict of `output_review`. Indexes on (`agent_output_id`, `created_at`) and (`publication_id`, `created_at`). The pipeline reads it only to leave reviewed output out of the daily cases.
- **0042: live judge and review cases** (ADR 0209; REQ-REV-013, REQ-REV-014). `output_judgement` holds the day's sample, one row per target, `pending` until it is `judged` or `failed`, with the verdict, tags, reason, model, and rubric version. `review_case` holds the cases of a day with their `source` (`user`, `judge`, `check`, `random`) and position, one per publication a day. The pipeline writes both; the review tool only reads them.
- **0043: golden cases** (ADR 0211; REQ-REV-016). `golden_case` holds one row per publication: the labels the owner confirmed, with the title and abstract they quote, the Access subject, and the time. The review tool writes it, and the weekly export only reads it. A row is kept while its publication is kept.

The candidate re-drive (ADR 0136) and the real agent steps (ADR 0134) needed no migration: they use the tables above.

## Still needed

- **WP8:** golden-set entries from verdicts on agent output have no design yet (ADR 0208).
- **WP2 rollout:** a daily limit of candidate runs is a configuration key, not a column; it needs no migration.
- **WP9:** the opportunity ID in log lines (REQ-NFR-008 AC1) needs no migration.

Migrations 0024 to 0040 were added by later work, most of it in the [phase 4 schema](../phase-4/schema.md). Organization-scoped tables arrive with phase 4 (ADR 0019).
