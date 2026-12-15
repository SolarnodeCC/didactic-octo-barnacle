---
title: Phase 2 schema, configuration, and bindings
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-14
related: [REQ-NFR-020, REQ-NFR-008, REQ-NFR-019, REQ-NFR-011, REQ-PROC-001, REQ-PROC-006, REQ-PROC-009, REQ-DATA-006, REQ-DATA-008, REQ-PROC-007, REQ-REV-001, REQ-REV-002, REQ-REV-003, REQ-REV-006]
---

# Phase 2 schema, configuration, and bindings

The migrations are expand-only (ADR 0028, REQ-NFR-020) and follow the conventions of [schema migration 0001](../architecture/schema-migration-0001.md): ULID text keys, ISO-8601 UTC text times, and booleans as 0/1. When a migration lands, its tables move into that document's implementation notes and `EXPECTED_PHASE1_TABLES` gains a phase 2 list.

## Migration 0009: processing

It extends the tables planned in schema migration 0001 with the fields that REQ-PROC-006, REQ-PROC-009, and REQ-NFR-011 require and that the planned columns lack.

| Table | Columns | Keys and indexes |
|---|---|---|
| `processing_run` | `id`, `kind` (`daily`, `backfill`, `retraction-check`, `slice`), `day`, `status`, `started_at`, `ended_at`, `counts_json`, `failures_json`, `report_json` (from migration 0012) | UNIQUE (`kind`, `day`) for `daily`; index `day` |
| `model_call` | `id`, `run_kind` (`processing`, `pipeline`), `run_id`, `step_name`, `agent`, `publication_id`, `candidate_id`, `model`, `prompt_version`, `attempt`, `input_tokens`, `cached_input_tokens` (from migration 0010), `output_tokens`, `latency_ms`, `cost_amount`, `cost_currency`, `price_table_version`, `estimated`, `outcome` (`ok`, `invalid-output`, `provider-error`), `gateway_request_id`, `call_kind` (`model`, `search`), `search_query`, `search_result_count`, `created_at`, `wait_ms` and `concurrency` (from migration 0018) | index (`run_kind`, `run_id`); index `created_at`. No prompt or publication text |
| `budget_day` | `day`, `limit_amount`, `spent_amount`, `currency`, `stopped_at`, `alerted_at` | PRIMARY `day` |
| `embedding_index` | `id`, `binding`, `vectorize_name`, `model_name`, `model_version`, `dimensions`, `metric`, `current`, `backfill_started_at`, `backfill_done_at` | UNIQUE `vectorize_name`; at most one row with `current = 1` |
| `embedding` | `id`, `publication_id`, `embedding_index_id`, `vectorize_id`, `model_name`, `model_version`, `input_kind` (`title-abstract`, `title-only`), `created_at` | UNIQUE (`publication_id`, `embedding_index_id`) |
| `triage_decision` | `id`, `publication_id`, `run_id`, `status` (`decided`, `awaiting-admission`), `accepted`, `score`, `reason`, `signal_named_party`, `signal_stated_harm`, `signal_trigger`, `signal_existing_alternative`, `signal_adoptable`, `notes`, `model`, `prompt_version`, `admitted_on`, `created_at`, `updated_at` | UNIQUE `publication_id`; index (`status`, `created_at`); partial index (`admitted_on`, `publication_id`) where `accepted = 1` (from migration 0020); index (`created_at`, `id`) (from migration 0021); index (`prompt_version`, `created_at`) (from migration 0022) |
| `extraction_result` | `id`, `publication_id`, `run_id`, `model`, `prompt_version`, `input_mode` (`abstract`, `full-text`), `confidence`, `notes`, `candidate_count`, `created_at` | UNIQUE `publication_id`; index (`prompt_version`, `created_at`) (from migration 0022) |
| `candidate` | `id`, `publication_id`, `extraction_result_id`, `finding`, `evidence_quote`, `customer`, `customer_quote`, `why_now`, `why_now_quote`, `current_alternative`, `alternative_quote`, `hidden_reason`, `created_at` | index `publication_id` |
| `admission_day` | `day`, `daily_limit`, `admitted`, `deferred`, `ran_at`, `extractions_queued_at` (from migration 0019) | PRIMARY `day` |

Added columns:

- `publication.retraction_handled_at` (REQ-DATA-008).
- `document.failure_reason` (REQ-DATA-006). `document.status` gains the values `text-extracted` and `text-failed`. The column has no check constraint today, so this needs no table rebuild.

Migration 0009 is `infrastructure/cloudflare/migrations/0009_processing.sql`. The daily limit of `admission_day` is named `daily_limit`, because `LIMIT` is an SQL keyword. `triage_decision.reason` is empty only while a passing publication waits for its first admission; the row contracts are in `packages/models/src/processing.ts` and `model-call.ts`.

## Re-drive state (ADR 0063)

The `redrive` table (`item_kind` (`publication`, `candidate`), `item_id`, `step`, `failure_class` (`transient`, `content`), `count`, `last_attempt_at`, `last_model`, `last_prompt_version`, `final`), UNIQUE (`item_kind`, `item_id`, `step`), arrives with migration 0011 (WP6). `processing_run.failures_json` lists the items marked `failed-final` that day.

Signals are nullable: a rule rejection has no signals, no model, and no prompt version (REQ-PROC-006 AC2). The signal columns carry a `signal_` prefix because `trigger` is an SQL keyword. A publication is triaged once; triaging again with a new prompt version is a backfill that replaces the row, and its model calls stay recorded.

## Migration 0010: cached input tokens

`model_call.cached_input_tokens` (INTEGER, NOT NULL, default 0, between 0 and `input_tokens`): the input tokens the provider served from its prompt cache, as Workers AI reports them in `usage.prompt_tokens_details.cached_tokens`. They are a part of `input_tokens` and are billed at the cached-input price of the price table, so the stored cost can be recomputed from the row and its `price_table_version` ([ADR 0078](../decisions/0078-cached-input-tokens-in-the-cost-estimate.md)). The column is added with `ALTER TABLE ... ADD COLUMN`: rows written before it, and a Worker that does not write it, read 0. Migration 0010 is `infrastructure/cloudflare/migrations/0010_model_call_cached_input_tokens.sql`.

## Migration 0013: quality

Migration 0013 is `infrastructure/cloudflare/migrations/0013_quality.sql` (WP9; REQ-NFR-023, ADR 0071, ADR 0115). It is expand-only.

| Table or column | Columns | Notes |
|---|---|---|
| `extraction_result.quote_positions_json` | ten counts, default `[]` | Kept quotes by the tenth of the sent text they start in |
| `quality_metric` | `day`, `metric`, `value`, `items` | PRIMARY (`day`, `metric`); each day's quality rates, the baseline of the drift check |

## Migration 0012: processing report

`processing_run.report_json` (TEXT, NULL until reported): the `ProcessingReport` of the run, written once the run is finished (WP9; REQ-NFR-005 AC3, REQ-NFR-008 AC2, ADR 0114). It holds IDs, counts, and amounts, never publication text. Migration 0012 is `infrastructure/cloudflare/migrations/0012_processing_report.sql`, added with `ALTER TABLE ... ADD COLUMN`, so it is expand-only.

## Migration 0011: recovery

Migration 0011 is `infrastructure/cloudflare/migrations/0011_recovery.sql` (WP6; REQ-PROC-010, REQ-DATA-012, ADR 0063). It is expand-only.

| Table or column | Columns | Notes |
|---|---|---|
| `redrive` | `id`, `item_kind`, `item_id`, `step`, `failure_class`, `count`, `last_attempt_at`, `last_failed_at`, `last_model`, `last_prompt_version`, `final`, `created_at`, `updated_at` | UNIQUE (`item_kind`, `item_id`, `step`); index (`step`, `final`). `count` is the number of re-drives made; `last_failed_at` dates the failure, so a content failure waits until the next day |
| `queue_message_log.replay_count`, `queue_message_log.dead_lettered_at` | | Automatic dead-letter replays, at most two per message ID, each `recovery.dead_letter_replay_hours` after the dead letter |
| `step_pause` | `step`, `paused_at`, `last_probe_at`, `resumed_at`, `alerted_at` | The breaker: a step is paused while `resumed_at` is empty |

## Migration 0014: output review

`output_review` (`id`, `target_kind` (`triage`, `candidate`), `target_id`, `publication_id`, `verdict` (`correct`, `incorrect`, `unsure`), `corrected` (at most 2,000 characters), `note` (at most 500 characters), `reviewer_opaque`, `model`, `prompt_version`, `created_at`; index (`target_kind`, `target_id`, `created_at`) and (`publication_id`, `created_at`)): the verdicts of the owner review tool (ADR 0116, REQ-REV-003). The newest row per target is the current verdict. Only `apps/review` writes it; the pipeline never reads it. Migration 0014 is `infrastructure/cloudflare/migrations/0014_output_review.sql` and is expand-only.

## Migration 0015: thin slice

ADR 0054 planned this migration as 0010; it became 0011 when migration 0010 went to cached input tokens (ADR 0078), 0012 when migration 0011 went to recovery (WP6), 0014 when migrations 0012 and 0013 went to the processing report and quality monitoring (WP9), and 0015 when 0014 went to output review (ADR 0116).

Migration 0015 is `infrastructure/cloudflare/migrations/0015_thin_slice.sql` (WP10; REQ-PROC-007, ADR 0117). It is expand-only. It adds the tables of schema migration 0001 for the pipeline, with these changes:

- `pipeline_run`, with `cost_eur` stored as `cost_amount` and `cost_currency`, and `processing_run_id` for the run that started it.
- `pipeline_step` (status `running`, `complete`, `failed`; UNIQUE `pipeline_run_id`, `step_name`), `agent_output`, and `evidence` with the contract's `publication_id` and `note`.
- `opportunity` (UNIQUE `candidate_id`; `hidden_reason` is `retracted`; `created_at`, `updated_at`), `score_model`, and `score` with `weighted_sum`.
- The seed row of `score_model` version `placeholder-0`: the ADR 0005 rules with equal weights, not active.

It adds no organization-scoped table. Those arrive with phase 4 (ADR 0019).

## Migration 0016: review queue

Migration 0016 is `infrastructure/cloudflare/migrations/0016_review_queue.sql` (ADR 0124; REQ-REV-006 to REQ-REV-008). It is expand-only, and only `apps/review` reads or writes what it adds.

| Table or column | Columns | Notes |
|---|---|---|
| `output_review.tags_json` | | Error tags of the verdict as a JSON array (`tags-v1`); `[]` for rows written before it |
| `output_review.corrected_json` | | Structured correction as JSON: corrected triage signals or changed candidate fields |
| `output_review.withdrawn_at` | | Set by undo; the newest verdict per target that is not withdrawn is current |
| `review_sample` | `day`, `publication_id`, `stratum`, `position`, `created_at` | PRIMARY KEY (`day`, `publication_id`); index (`day`, `position`). The daily sample, drawn once and topped up, never reshuffled |

## Migration 0017: retraction sweep index

Migration 0017 is `infrastructure/cloudflare/migrations/0017_retraction_pending_index.sql` (ADR 0127; REQ-DATA-008). It adds the partial index `publication_retraction_pending_idx` on `publication (id)` where `retracted = 1 AND retraction_handled_at IS NULL`, so the retraction sweep of the admission cron no longer scans every publication. It is expand-only.

## Configuration keys

New keys for [defaults](../architecture/defaults.md). They are added there in the pull request that first reads them. WP4 added the `text.*` keys. WP6 reads `triage.accept_score_cut`, `ingestion.daily_extraction_limit`, `extraction.full_text_wait_hours`, the `recovery.*` keys, and a provisional `budget.daily_eur` (see [defaults](../architecture/defaults.md)); WP9 replaces it with the computed limit and adds the `budget.expected_daily_*` and `budget.measured_cost_*` keys (ADR 0113). WP7 reads `extraction.max_candidates_per_publication` (an existing key, `3`) and adds `extraction.generic_customer_terms`. WP1 added `processing.enabled`, `triage.admission_pool_days`, `extraction.full_text_max_chars`, `embedding.batch_size`, `retraction.lookback_days`, and `model.price_table_version`; ADR 0088 added `model.triage` and ADR 0091 `model.extraction`.

| Key | Default | Notes |
|---|---|---|
| `processing.enabled` | `false` | Turns the phase 2 consumers on per environment |
| `triage.admission_pool_days` | `7` | How long a passing publication waits for admission (ADR 0055) |
| `extraction.full_text_max_chars` | `24000` | Cut before the call; the quote check uses the cut text |
| `text.max_pdf_bytes` | `20971520` (20 MiB) | From measured peak memory, WP4 ([design](design.md#full-text), ADR 0009) |
| `text.max_pages` | `100` | From measured peak memory and CPU, WP4 (ADR 0009) |
| `text.min_chars` | `200` | Less text means no usable text layer, as in a scan (ADR 0009) |
| `text.backfill_per_run` | `500` | Stored PDFs without text queued at each ingestion start, WP4 |
| `embedding.batch_size` | `50` | Messages per embedding call |
| `budget.expected_daily_triaged`, `budget.expected_daily_embeddings` | `4634` (staging, production), `100` (local, preview) | Largest measured day until a steady state is known (ADR 0059); Worker variables per environment (ADR 0113) |
| `budget.measured_cost_days`, `budget.measured_cost_min_items` | `7`, `20` | When a step's measured cost replaces its estimate (ADR 0113) |
| `retraction.lookback_days` | `30` | How far back the weekly retraction check looks (ADR 0061) |
| `model.price_table_version` | `2026-11-11` | Versioned price table in `infrastructure/cloudflare`, used when the gateway gives no cost (REQ-NFR-011 AC2); cached input tokens at the cached-input price (ADR 0078) |
| `model.triage` | `@cf/google/gemma-4-26b-a4b-it`, thinking off, `triage@2`, `json-schema` | Chosen by benchmark round two ([ADR 0088](../decisions/0088-benchmark-round-two-selects-the-triage-model.md)); temperature and output budget come with the prompt version |
| `model.extraction` | `@cf/deepseek-ai/deepseek-v4.1-flash-1017`, default reasoning, `extraction@4`, `json-schema` | Chosen by benchmark round three ([ADR 0091](../decisions/0091-benchmark-round-three-selects-the-extraction-model.md)); temperature and output budget come with the prompt version |
| `model.embedding` | `embedding.model` until the embedding benchmark of ADR 0010 (OQ-005) | Model name, version, sampling settings, and the reasoning setting when not the model's default (ADR 0086) |
| `extraction.generic_customer_terms` | `users`, `end users`, `people`, `persons`, `individuals`, `humans`, `everyone`, `society`, `the public` | A `Customer` equal to one of these fails its candidate (ADR 0066) |
| `extraction.full_text_wait_hours` | `24` | How long admission waits for full text before it admits on the abstract (ADR 0065) |
| `recovery.max_redrives` | `3` | Re-drives of a transient failure, at most one a day (ADR 0063) |
| `recovery.max_redrives_per_day` | `20` | Items re-driven a day; re-driven extractions also count toward the daily limit (ADR 0063) |
| `recovery.dead_letter_replay_hours` | `6` | Delay before a dead letter is replayed, at most twice (ADR 0063) |
| `recovery.breaker_failure_share` | `0.5` | Share of `provider-error` calls in an hour that pauses a step (ADR 0063) |
| `recovery.breaker_min_calls` | `10` | Calls a step needs in the hour before its share is judged, so one failed call does not pause it (WP6) |
| `monitor.baseline_days` | `14` | Days in the rolling median of each quality rate; no drift alert before that many days (ADR 0071) |
| `monitor.drift_band` | `0.5` | Relative move from the median that counts as drift (ADR 0071) |
| `monitor.min_daily_items` | `20` | Fewest items behind a rate before it can alert (ADR 0071) |
| `monitor.min_expected_events` | `5` | Fewest events a rate stands for, at the day's value or at the median, before it can alert (ADR 0147) |
| `monitor.near_duplicate_cosine` | `0.92` | Publication-vector cosine for counting possible near-duplicate opportunities (ADR 0071) |

Schedules: admission at `0 11 * * *` UTC, after both ingestion crons, with the re-drive before it; the recovery check (dead-letter replay and breaker probe) every 30 minutes, `*/30 * * * *`. The retraction check stays `0 8 * * 1`, which Cloudflare runs on Sunday (ADR 0140). The thin slice has no cron: it runs from `pnpm --filter @roi/pipeline slice` (ADR 0117).

## Bindings

| Binding | Resource | Environments |
|---|---|---|
| `AI` | Workers AI, called with the gateway `roi-<env>` | all |
| `PUBLICATION_VECTORS` | Vectorize `roi-publications-<env>`, 768 dimensions, cosine (ADR 0027), metadata indexes `source` and `published_day` | all |
| `TEXT_QUEUE` | `roi-texts-<env>` and `roi-texts-dlq-<env>` | all |
| `EMBEDDING_QUEUE` | `roi-embeddings-<env>` and `roi-embeddings-dlq-<env>` | all |
| `MODEL_QUEUE` | `roi-models-<env>` and `roi-models-dlq-<env>` | all |
| `CANDIDATE_WORKFLOW` | Workflow class `CandidateWorkflow` | local and preview in phase 2 |

The gateway and Vectorize index are already in the bootstrap list (`infrastructure/cloudflare/src/bootstrap.ts`). The queues, the metadata indexes, and the Workflow are added there first. Secrets: none new. Workers AI and AI Gateway are reached through bindings, and the eval judge keys of [operations](../operations.md) stay in the `evals` environment.

## Migration 0018: model-call wait and concurrency

Migration 0018 is `infrastructure/cloudflare/migrations/0018_model_call_wait.sql` (ADR 0135; REQ-AGENT-012 AC4). It adds `model_call.wait_ms`, the time a call waited for a slot of the global limit (default 0), and `model_call.concurrency`, the calls in flight once it held its slot (null without a limiter). The processing run report reads them for its `Concurrency` section. It is expand-only.

## Migration 0019: extractions queued

Migration 0019 is `infrastructure/cloudflare/migrations/0019_admission_extractions_queued.sql` (ADR 0139; REQ-PROC-005, REQ-PROC-010). It adds `admission_day.extractions_queued_at`, set by the admission cron once the day's admitted extractions are queued; while it is empty, the recovery cron retries the queueing. It sets the column to `ran_at` for days admitted before it. It is expand-only.

## Migration 0020: admitted decisions index

Migration 0020 is `infrastructure/cloudflare/migrations/0020_triage_admitted_index.sql` (ADR 0141; REQ-PROC-005, REQ-PROC-010). It adds the partial index `triage_decision_admitted_idx` on `triage_decision (admitted_on, publication_id)` where `accepted = 1`, so queueing the admitted extractions reads the admitted decisions in queueing order instead of scanning every publication. It is expand-only.

## Migration 0021: decisions by time index

Migration 0021 is `infrastructure/cloudflare/migrations/0021_triage_created_index.sql` (ADR 0144; REQ-REV-002, REQ-REV-006). It adds the index `triage_decision_created_idx` on `triage_decision (created_at, id)`, so the review tool's list of recent decision days and the previous and next lookups of its detail read a few index entries instead of every decision. It is expand-only.

## Migration 0022: prompt version by time indexes

Migration 0022 is `infrastructure/cloudflare/migrations/0022_prompt_version_created_index.sql` (ADR 0145; REQ-REV-006). It adds the indexes `triage_decision_prompt_created_idx` on `triage_decision (prompt_version, created_at)` and `extraction_result_prompt_created_idx` on `extraction_result (prompt_version, created_at)`, so the review queue finds the first day of every prompt version by reading about two index entries per version instead of grouping every decision and extraction. It is expand-only.

## Migration 0023: run report indexes

Migration 0023 is `infrastructure/cloudflare/migrations/0023_run_report_indexes.sql` (ADR 0146; REQ-NFR-008, REQ-NFR-019). It adds the index `queue_message_log_type_updated_idx` on `queue_message_log (type, updated_at)`, the partial index `publication_incomplete_updated_idx` on `publication (updated_at)` where `completeness = 'incomplete'`, and the index `title_author_review_created_idx` on `title_author_review (created_at)`. The run report of a failed-run or dead-letter alert then reads the entries of its run's window instead of every publication and every completed queue message, which overloaded D1 on staging. It is expand-only.

## Migration 0024: score model version 1

Migration 0024 is `infrastructure/cloudflare/migrations/0024_score_model_v1.sql` (ADR 0151; REQ-SCORE-001, REQ-SCORE-003, REQ-SCORE-008). It adds the nullable column `score.readiness_json`, which holds the evidence levels and the readiness label of a score, and the row `sm_v1` of `score_model`: version `v1`, the weights of [scoring](../scoring.md), rule version `adr-0005-v1`, the currency table EUR 1 and USD 0.91, and `active = 1`. The scoring step of the candidate Workflow uses the active model, so new scores are `v1`; scores of `placeholder-0` keep their version and have no readiness. It is expand-only.

## Migration 0025: calibration ranking

Migration 0025 is `infrastructure/cloudflare/migrations/0025_calibration_ranking.sql` (ADR 0152; REQ-SCORE-006). It adds `calibration_set`, one random sample of complete opportunities whose current score is under the active score model, with `ranked_on` set when the owner finishes the ranking, and `calibration_entry`, the owner's order of the set: `position` 1 is the best, and `tied_with_previous` shares the rank of the entry before. Only the owner review tool writes them. It is expand-only.

## Migration 0026: accounts

Migration 0026 is `infrastructure/cloudflare/migrations/0026_accounts.sql` (ADR 0153; REQ-ACC-001 to REQ-ACC-006, REQ-NFR-018). It adds `organization` with the one row `org_default`; `app_user` (unique lower-case email, role, status, accepted terms version); `invitation` (role, inviting admin, token hash, expiry, and status `pending`, `accepted`, or `revoked`); `sign_in_link` (a one-time link of a user or of a pending invitation, with `used_at`); and `user_session` (token hash, owner, last seen, expiry, and `ended_at`). Every row carries `organization_id`, and tokens are stored only as SHA-256 hashes. Account events go to `audit_event` of migration 0006. Only `apps/api` writes these tables. It is expand-only.

## Migration 0027: account email delivery

Migration 0027 is `infrastructure/cloudflare/migrations/0027_account_email_delivery.sql` (ADR 0154; REQ-ACC-007). It adds `delivery_email_id` and `delivery_state` (`sent`, `failed`, `bounced`, or `complained`) to `invitation`, with an index on the email ID, and `account_webhook_event`, the IDs of Resend webhook deliveries already handled, which holds no email address. It is expand-only.

## Migration 0028: score review

Migration 0028 is `infrastructure/cloudflare/migrations/0028_score_review.sql` (ADR 0155; REQ-SCORE-007, REQ-API-004). It adds `score_review`: one row per review, with the organization key, the opportunity, the score it applies to, the user (cleared when the account is deleted), the state (`confirmed` or `disputed`), a reason of at most 500 characters that a dispute requires, and the time. Its indexes serve the review state per score and the history per opportunity. It also adds `opportunity_status_score_idx` on `opportunity (pipeline_status, current_score_id)`. It is expand-only.

## Migration 0029: opportunity decision

Migration 0029 is `infrastructure/cloudflare/migrations/0029_opportunity_decision.sql` (ADR 0156; REQ-DASH-004). It adds `opportunity_decision`: one row per decision, with the organization key, the opportunity, the score that was current then, the user (cleared when the account is deleted), the status (`pursued`, `parked`, or `rejected`), an optional note of at most 500 characters, and the time. Its index serves the status and history per opportunity. It is expand-only.

## Migration 0030: primary topic of a publication

Migration 0030 is `infrastructure/cloudflare/migrations/0030_publication_primary_topic.sql` (ADR 0164; REQ-DASH-003). It adds `publication.primary_topic` (the primary OpenAlex topic, or null), `publication.primary_topic_checked` (0 until the recovery cron has read the stored OpenAlex record), the covering index `publication_published_topic_idx` on `(published_at, retracted, primary_topic)` for the trend counts, and the partial index `publication_topic_unchecked_idx` for the rows still to fill. It is expand-only.

## Migration 0031: admin action

Migration 0031 is `infrastructure/cloudflare/migrations/0031_admin_action.sql` (ADR 0165; REQ-ADM-001 to REQ-ADM-003). It adds `admin_action`: one row per hide, unhide, rerun, or rescore of an opportunity, with the organization key, the opportunity, the user (cleared when the account is deleted), the action, a reason of at most 500 characters that a hide requires, and the time. Its index serves the latest action per opportunity. It is expand-only.

## Migration 0032: pipeline run rerun

Migration 0032 is `infrastructure/cloudflare/migrations/0032_pipeline_run_rerun.sql` (ADR 0166; REQ-ADM-002). It adds `pipeline_run.rerun_of`, the run an admin rerun follows, and `reuse_completed`, which is 1 when the rerun reuses the steps completed in that chain and 0 for a rerun from the first step. Existing runs get null and 0. It is expand-only.

## Migration 0033: agent output index

Migration 0033 is `infrastructure/cloudflare/migrations/0033_agent_output_created_index.sql` (ADR 0168; REQ-DASH-008). It adds the index `agent_output_created_idx` on `agent_output (created_at)`, so the usage view reads the repair share of a range of days without scanning the table. It is expand-only.

## Search calls in `model_call`

From ADR 0157, the data API records each search embedding as a `model_call` row with `run_kind` `processing`, `run_id` `api-search-<day>`, and `step_name` `search`. That run ID names no `processing_run` row. Its cost counts toward the day's `budget_day`, and `search_query` stays empty: the query text is never stored. No migration is needed.
