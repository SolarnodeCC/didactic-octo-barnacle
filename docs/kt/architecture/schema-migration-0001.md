---
title: Migration 0001 schema design
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-14
related: [REQ-NFR-020, REQ-DATA-005, REQ-DATA-007, REQ-DATA-011, REQ-NFR-018, REQ-ACC-002, REQ-ACC-004]
---

# Migration 0001 schema design

Physical D1 tables for the first SQL migration (`infrastructure/cloudflare/migrations/0001_init.sql`). Logical records are in [data model](data-model.md). Column names here are binding for migration 0001; later migrations use expand/contract (ADR 0020).

## Conventions

- Primary keys are `TEXT` ULIDs unless noted.
- Timestamps are ISO-8601 text in UTC.
- Booleans are `INTEGER` 0/1.
- Organization-scoped tables include `organization_id TEXT NOT NULL` (ADR 0019). Shared research tables do not.

## Shared research corpus

| Table | Key columns | Uniqueness / indexes |
|---|---|---|
| `publication` | `id`, `title`, `abstract`, `published_at`, `doi`, `arxiv_id`, `arxiv_version`, `citation_count`, `completeness` (`complete`/`incomplete`), `retracted` | UNIQUE `doi` where not null; UNIQUE `arxiv_id` where not null; index `published_at`; partial index `updated_at` where `completeness = 'incomplete'` (from migration 0023) |
| `source_record` | `id`, `publication_id`, `source` (`openalex`/`arxiv`), `source_work_id`, `fetched_at`, `metadata_license`, `raw_r2_key` | UNIQUE (`source`, `source_work_id`); index `publication_id` |
| `author` | `id`, `display_name`, `orcid` | UNIQUE `orcid` where not null |
| `authorship` | `publication_id`, `author_id`, `affiliation`, `position` | PRIMARY (`publication_id`, `author_id`) |
| `document` | `id`, `publication_id`, `pdf_r2_key`, `content_hash`, `license`, `extracted_text_r2_key`, `extractor_version`, `status` | UNIQUE `content_hash`; UNIQUE `publication_id` |
| `embedding` | `id`, `publication_id`, `vectorize_id`, `model_name`, `model_version`, `created_at` | UNIQUE (`publication_id`, `model_name`, `model_version`) |
| `ingestion_run` | `id`, `source`, `cursor`, `started_at`, `ended_at`, `counts_json`, `failures_json` | index `source`, `started_at` |
| `queue_message_log` | `id`, `message_id`, `type`, `schema_version`, `status`, `attempts`, `dead_letter`, `updated_at` | UNIQUE `message_id`; index `status`; index (`type`, `updated_at`) (from migration 0023) |
| `triage_decision` | `id`, `publication_id`, `score`, `accepted`, `reason`, `created_at` | index `publication_id` |
| `candidate` | `id`, `publication_id`, `finding`, `evidence_quote`, `created_at` | index `publication_id` |
| `pipeline_run` | `id`, `candidate_id`, `status`, `started_at`, `ended_at`, `cost_eur` | index `candidate_id`, `status` |
| `pipeline_step` | `id`, `pipeline_run_id`, `step_name`, `status`, `attempt`, `completed_at`, `error_json` | UNIQUE (`pipeline_run_id`, `step_name`) |
| `agent_output` | `id`, `pipeline_run_id`, `candidate_id`, `agent`, `envelope_json`, `output_json`, `created_at` | index `candidate_id`, `agent` |
| `evidence` | `id`, `agent_output_id`, `field`, `kind`, `quote`, `url`, `retrieved_at` | index `agent_output_id` |
| `model_call` | `id`, `pipeline_run_id`, `step_name`, `agent`, `model`, `prompt_version`, `attempt`, `input_tokens`, `output_tokens`, `latency_ms`, `cost_eur`, `estimated`, `outcome`, `call_kind` (`model`/`search`), `search_query`, `search_result_count` | index `pipeline_run_id`; no prompt or publication text |
| `opportunity` | `id`, `candidate_id`, `pipeline_status` (`complete`/`incomplete`/`hidden`), `hidden_reason`, `current_score_id` | UNIQUE `candidate_id` |
| `admin_action` | `id`, `actor_user_id`, `action`, `opportunity_id`, `reason`, `created_at` | index `opportunity_id` |
| `score_model` | `id`, `version`, `weights_json`, `derivation_rule_version`, `currency_rates_json`, `active` | UNIQUE `version` |
| `score` | `id`, `opportunity_id`, `score_model_id`, `categories_json`, `explanation_json`, `final_score`, `band`, `estimate_based`, `created_at` | index `opportunity_id` |

## Auth and tenancy

| Table | Key columns | Uniqueness / indexes |
|---|---|---|
| `organization` | `id`, `name`, `created_at` | one row in the MVP |
| `user` | `id`, `organization_id`, `email`, `name`, `role`, `status`, `terms_version`, `terms_accepted_at`, `created_at` | UNIQUE (`organization_id`, `email`) |
| `invitation` | `id`, `organization_id`, `email`, `role`, `inviter_user_id`, `token_hash`, `expires_at`, `status` | UNIQUE `token_hash`; index `organization_id`, `status` |
| `sign_in_link` | `id`, `user_id`, `token_hash`, `expires_at`, `used_at` | UNIQUE `token_hash` |
| `session` | `id`, `organization_id`, `user_id`, `token_hash`, `expires_at`, `created_at`, `revoked_at` | UNIQUE `token_hash`; index `user_id` |
| `csrf_token` | `id`, `token_hash`, `session_id` nullable, `expires_at` | UNIQUE `token_hash` |
| `audit_event` | `id`, `organization_id`, `actor_id_opaque`, `action`, `created_at`, `meta_json` | index `organization_id`, `created_at` |
| `delivery_event` | `id`, `invitation_id` nullable, `sign_in_link_id` nullable, `provider_event`, `created_at` | index `created_at` |
| `legal_document_version` | `id`, `kind` (`terms`/`privacy`), `version`, `published_at`, `body_r2_key` | UNIQUE (`kind`, `version`) |
| `score_review` | `id`, `organization_id`, `score_id`, `user_id`, `state`, `reason`, `created_at` | index `score_id`, `organization_id` |
| `opportunity_status_entry` | `id`, `organization_id`, `opportunity_id`, `user_id`, `status`, `note`, `created_at` | index `opportunity_id`, `organization_id` |

## Dual status

- `opportunity.pipeline_status` is system state: `complete`, `incomplete`, or `hidden` (REQ-SCORE-005, REQ-ADM-001).
- `opportunity_status_entry.status` is user decision state: `pursued`, `parked`, or `rejected` (REQ-DASH-004).
- List filters expose both: `pipeline_status` only to admins for hidden; `status` (decision) to all roles as a filter on the latest entry.

## Completeness

`publication.completeness` follows REQ-DATA-005: `complete` when title, abstract, authors, publication date, source, and source identifier are present; otherwise `incomplete`, with the missing fields recorded in `missing_fields_json`. A DOI or arXiv ID is not required. Opportunity completeness follows REQ-SCORE-005 (all five categories present).

## Implementation notes

- `infrastructure/cloudflare/migrations/0001_init.sql` currently holds the shared research corpus ingestion subset (`publication`, `source_record`, `author`, `authorship`, `document`, `ingestion_run`, `queue_message_log`). The other tables above are not in this file: it is frozen at the phase 1 ingestion tables, and each later phase adds its tables in a new numbered migration (ADR 0028).
- Additive columns not listed in the tables above, carrying fields of the `packages/models` contracts: `publication` (`topics_json`, `missing_fields_json`, `language`, `has_storable_pdf`, `created_at`, `updated_at`), `source_record` (`open_access_url`, `pdf_url`, `pdf_license`), `authorship` (`affiliations_json`; `affiliation` holds the first), `document` (`stored_at`), `ingestion_run` (`status`), `queue_message_log` (`last_error`, `created_at`).
- `0002_title_author_review.sql` adds `title_author_review` for title-and-first-author matches that wait for human review and are never auto-merged (REQ-DATA-007). Migration 0023 adds an index on its `created_at` for the run report (ADR 0146).
- `0004_ingestion_run_state.sql` adds `ingestion_run.window_from`, `page_cursor`, and `pages_done` (where a run starts and how far it has paged) and `queue_message_log.payload_json` (the envelope as sent, IDs only, so a dead-lettered message can be replayed). `ingestion_run.cursor` holds the end date of the window of a `succeeded` run and stays empty for a `partial` or `failed` run (REQ-DATA-009, REQ-DATA-011). It is an expand-only change (REQ-NFR-020).
- `0008_source_record_openalex_lower_idx.sql` adds an index on `source_record (source, lower(source_work_id))`, so the case-insensitive OpenAlex ID lookup of deduplication uses an index instead of scanning every OpenAlex source record (REQ-DATA-007, REQ-NFR-010). It is an expand-only change (REQ-NFR-020).
- `0007_ingestion_run_window_end.sql` adds `ingestion_run.window_end`, the end date of the window a run covers. A run that continues one that stopped at the page cap keeps the value of the first run of the chain, so the `succeeded` run that closes the chain stores that date in `cursor` (REQ-DATA-009, ADR 0035). It is an expand-only change (REQ-NFR-020).
- `0006_author_erasure.sql` adds `author_erasure` (`id`, `subject_hash` UNIQUE, `reason`, `erased_at`: the erasure list, ADR 0031) and `audit_event` with the columns listed above. `audit_event.organization_id` is empty for platform-level events on the shared research corpus, such as author erasure (ADR 0019); account events from phase 4 carry it. It also adds indexes on `authorship.author_id` and `lower(author.display_name)` (REQ-NFR-016).
- `0003_publication_title_author_key.sql` adds `publication.title_author_key`, the normalized title and first author (`titleAuthorReviewKey` in `packages/models`), with an index. The collector looks up title-and-first-author matches with it (REQ-DATA-007). It is an expand-only change (REQ-NFR-020).
- `0009_processing.sql` adds the phase 2 processing tables of the [phase 2 schema](../phase-2/schema.md): `processing_run`, `model_call`, `budget_day`, `embedding_index`, `embedding`, `triage_decision`, `extraction_result`, `candidate`, and `admission_day`, plus `publication.retraction_handled_at` and `document.failure_reason`. It replaces the planned `embedding`, `triage_decision`, `candidate`, and `model_call` rows above: `model_call` keys on (`run_kind`, `run_id`) and stores cost as `cost_amount` and `cost_currency`, and `embedding` is unique per (`publication_id`, `embedding_index_id`). `EXPECTED_PHASE2_TABLES` lists its columns. It is an expand-only change (REQ-NFR-020).
- `0010_model_call_cached_input_tokens.sql` adds `model_call.cached_input_tokens` (default 0, at most `input_tokens`): the input tokens served from the provider's prompt cache, billed at the cached-input price (ADR 0078). It is an expand-only change (REQ-NFR-020).
- `0011_recovery.sql` adds the `redrive` and `step_pause` tables and `queue_message_log.replay_count` and `dead_lettered_at`, for the automatic recovery of ADR 0063 (REQ-PROC-010, REQ-DATA-012; [phase 2 schema](../phase-2/schema.md)). `EXPECTED_PHASE2_TABLES` lists its columns. It is an expand-only change (REQ-NFR-020).
- `0012_processing_report.sql` adds `processing_run.report_json`, the stored processing run report (REQ-NFR-005 AC3, REQ-NFR-008 AC2; ADR 0114). `EXPECTED_PHASE2_TABLES` lists the column. It is an expand-only change (REQ-NFR-020).
- `0013_quality.sql` adds `extraction_result.quote_positions_json` and the `quality_metric` table, for the daily quality section (REQ-NFR-023; ADR 0071, ADR 0115). `EXPECTED_PHASE2_TABLES` lists them. It is an expand-only change (REQ-NFR-020).
- `0015_thin_slice.sql` adds `pipeline_run`, `pipeline_step`, `agent_output`, `evidence`, `opportunity`, `score_model`, and `score`, with the changes of [ADR 0117](../decisions/0117-thin-slice-runs-in-process.md), and seeds the `placeholder-0` score model (REQ-PROC-007). `EXPECTED_PHASE2_TABLES` lists them. It is an expand-only change (REQ-NFR-020).
- `source_record.source_work_id` holds the arXiv ID without its version, so all versions of a preprint share one source record; the version number is kept in `publication.arxiv_version` (REQ-DATA-002).
