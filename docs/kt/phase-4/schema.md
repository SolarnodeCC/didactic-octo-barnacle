---
title: Phase 4 schema
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-22
related: [REQ-NFR-015, REQ-NFR-017, REQ-NFR-008, REQ-NFR-023, REQ-SCORE-003, REQ-ACC-001, REQ-SCORE-007, REQ-DASH-004, REQ-DASH-011, REQ-ADM-001, REQ-ADM-002, REQ-DASH-008, REQ-ADM-003, REQ-NFR-020, REQ-DATA-009, REQ-NFR-005]
---

# Phase 4 schema

The phase 4 migrations, from 0024. They are expand-only (ADR 0028, REQ-NFR-020) and follow the conventions of the [phase 2 schema](../phase-2/schema.md), which describes migrations 0009 to 0023 and the configuration keys and bindings.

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

Migration 0034 is `infrastructure/cloudflare/migrations/0034_rescore_job.sql` (ADR 0170; REQ-ADM-003). It adds the table `rescore_job` (`id`, `score_model_id`, `status` `running` or `complete`, `cursor`, `counts_json`, `failures_json`, `requested_by`, `created_at`, `updated_at`, `ended_at`) with a partial unique index that allows one running job and an index on `created_at`, and the index `score_opportunity_model_idx` on `score (opportunity_id, score_model_id, created_at)`. It is expand-only.

## Migration 0035: retention

Migration 0035 is `infrastructure/cloudflare/migrations/0035_retention.sql` (ADR 0171; REQ-NFR-015). It adds the table `retention_run` (`id`, `day` unique, `status` `running`, `succeeded`, or `failed`, `started_at`, `ended_at`, `counts_json`, `failures_json`), the table `model_call_day` with the daily totals of model calls older than 12 months (keyed by day, run kind, step, agent, model, call kind, and currency), and indexes on `ingestion_run (started_at)`, `user_session (created_at)`, `sign_in_link (created_at)`, `sign_in_link (invitation_id)`, `audit_event (created_at)`, `invitation (updated_at)`, and `account_webhook_event (received_at)`. It is expand-only.

## Migration 0036: latest output of an agent

Migration 0036 is `infrastructure/cloudflare/migrations/0036_agent_output_candidate_agent_index.sql` (ADR 0172; REQ-NFR-017). It adds the index `agent_output_candidate_agent_idx` on `agent_output (candidate_id, agent, created_at)`, so the opportunity list, its industry filter, and the detail read the latest output of one agent for a candidate by one index lookup. It is expand-only.

## Migration 0037: daily processing report indexes

Migration 0037 is `infrastructure/cloudflare/migrations/0037_processing_report_run_indexes.sql` (ADR 0180; REQ-NFR-008, REQ-NFR-023). It adds the indexes `triage_decision_run_idx` on `triage_decision (run_id)`, `extraction_result_run_idx` on `extraction_result (run_id)`, and `candidate_extraction_result_idx` on `candidate (extraction_result_id)`. The daily processing report then reads the decisions, extractions, and candidates of its own run. Without them, staging D1 scanned those tables and the admission report step failed on the CPU time limit. It is expand-only.

## Migration 0038: phase 1 measure indexes

Migration 0038 is `infrastructure/cloudflare/migrations/0038_measure_covering_indexes.sql` (ADR 0181; REQ-DATA-009, REQ-NFR-005). It adds the covering index `publication_measure_published_idx` on `publication (id, published_at)`, the index `publication_created_at_idx` on `publication (created_at)`, the covering index `source_record_measure_idx` on `source_record (publication_id, source)`, and the index `document_license_idx` on `document (license)`. The phase 1 measure then counts publications, licenses, and the stored-at range from those indexes. Without them, staging D1 loaded publication rows, including abstracts, and the measure failed with D1 error 7429. Abstract length is still read, in pages of source records. It is expand-only.

## Migration 0039: availability probe

Migration 0039 is `infrastructure/cloudflare/migrations/0039_availability_probe.sql` (ADR 0186; REQ-NFR-017). It adds `availability_probe` (`id`, `probed_at`, `target` `dashboard` or `api`, `ok`, `status`) and an index on `probed_at`. The recovery cron writes one row per target. It is expand-only.

## Migration 0040: opportunity mark of a vector

Migration 0040 is `infrastructure/cloudflare/migrations/0040_embedding_opportunity_mark.sql` (ADR 0198; REQ-API-006). It adds `embedding.opportunity_marked_at`, the time at which the vector of a publication with an opportunity got its `has_opportunity` metadata. Empty means not marked yet. It is expand-only.
