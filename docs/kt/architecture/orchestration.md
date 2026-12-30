---
title: Pipeline orchestration
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-AGENT-007, REQ-AGENT-009, REQ-AGENT-011, REQ-AGENT-012, REQ-AGENT-013, REQ-PROC-004, REQ-PROC-005, REQ-PROC-006, REQ-SCORE-007, REQ-ADM-002]
---

# Pipeline orchestration

This document describes how one publication becomes zero or more scored opportunities. The runtime is decided in ADR 0003 and the service mapping in ADR 0004. Numeric defaults and queue types are in [defaults](defaults.md).

## Core workflow mapping

| Core workflow step ([overview](../overview.md)) | Component | Requirement |
|---|---|---|
| Scientific Research | Collector and triage | REQ-DATA-001, REQ-DATA-002, REQ-PROC-005 |
| Problem Discovery | Research Analyst, then Problem Discovery | REQ-AGENT-001, REQ-AGENT-002 |
| Market Analysis | Market Analysis | REQ-AGENT-003 |
| Competitive Analysis | Competition | REQ-AGENT-004 |
| Software Opportunity Discovery | Opportunity extraction | REQ-PROC-004 |
| Startup Generation | Startup Generator | REQ-AGENT-005 |
| Business Case Creation | Startup Generator (BusinessCase) | REQ-AGENT-005 |
| Opportunity Scoring | Relevance, then the scoring engine | REQ-AGENT-006, REQ-SCORE-001 |

In the running pipeline, extraction comes first: it turns a publication into candidates, and the agents analyze each candidate. The extraction output contract is in [opportunity extraction](../agents/opportunity-extraction.md).

## Pipeline

```text
publication
  └─ triage (rules, then a cheap model)            REQ-PROC-005, REQ-PROC-006
      └─ opportunity extraction → 0..N candidates   REQ-PROC-004
          └─ per candidate:
              Research Analyst                      REQ-AGENT-001
              Problem Discovery                     REQ-AGENT-002
              ├─ Market Analysis      (parallel)    REQ-AGENT-003  (search tool, REQ-AGENT-013)
              ├─ Competition          (parallel)    REQ-AGENT-004  (search tool, REQ-AGENT-013)
              └─ Relevance            (parallel)    REQ-AGENT-006
              Startup Generator                     REQ-AGENT-005
              scoring engine (plain code)           REQ-SCORE-001
```

Market Analysis, Competition, and Relevance depend only on the Research Analyst and Problem Discovery outputs, so they run in parallel. The Startup Generator waits for Market Analysis, Competition, and Relevance because it uses all three (constraints and effort from Relevance shape NextSteps and KeyRisks).

## Choreography

```text
Cron (OpenAlex / arXiv)
  → collector Workflow (pagination, dedup, source_record)
      → queue document.ingest (license-gated PDF, REQ-DATA-004)
          → document consumer → queue document.extract_text → text consumer
      → queue publication.embed → embedding consumer          (parallel, ADR 0053)
      → queue publication.triage → triage consumer             (parallel, ADR 0053)
          (rules, then cheap model; a pass waits for admission)
Daily admission cron (ADR 0055)
  → re-drives failed work (ADR 0063), then ranks the pool
  → admits ready publications up to the daily limit (ADR 0065)
      → queue publication.extract
          → extraction consumer → 0..N candidates
              → for each candidate: queue candidate.run (from phase 3)
                  → one Cloudflare Workflow per candidate
                     (agents + scoring; see diagram above)
```

- Publication-level steps (triage, extraction) are Queue consumers in `apps/pipeline`, not the per-candidate Workflow.
- The admission cron runs each of its steps (report, retraction sweep, missed triage and embedding messages, re-drives, admission, queueing extractions, embedding backfill) on its own: a failed step raises a `failed-run` alert and the later steps still run (ADR 0127).
- If the day's admission did not complete, the `*/30` recovery cron runs it again from 11:15 UTC until an `admission_day` row exists, and alerts are sent even when D1 cannot be read (ADR 0128). If the admission completed but its extractions were not queued (`admission_day.extractions_queued_at` empty), the recovery cron runs only the queueing again (ADR 0139).
- From 13:00 UTC the same recovery cron, as its last step, lets the live judge read a few outputs of the day's sample and then makes the review cases (REQ-REV-013, REQ-REV-014, ADR 0209).
- Extraction enqueues at most `extraction.max_candidates_per_publication` `candidate.run` messages.
- The Workflow step names match `pipeline_step.step_name` in [schema migration 0001](schema-migration-0001.md): `research_analyst`, `problem_discovery`, `market_analysis`, `competition`, `relevance`, `startup_generator`, `scoring`.
- Idempotency key for a queue message is `message_id` in `queue_message_log`. Idempotency key for a Workflow step is `(pipeline_run_id, step_name)`.

## Scheduled ingestion

- A cron trigger starts one run per source (`0 6 * * *` OpenAlex, `30 7 * * *` arXiv, UTC). The run row stores its window start, which is the end of the last window that was fetched to its end minus `ingestion.overlap_days`, or `ingestion.backfill_days` back for a first run, and never further back than `ingestion.max_age_days`. A run also stores no publication dated more than `ingestion.max_age_days` before its own day (ADR 0041).
- Each page is one `source.fetch_page` message. The consumer claims the message in `queue_message_log`, fetches the page, stores it, and writes the counts, the next page cursor, and the message state in one batch. A repeated delivery finds the message `completed` and does nothing.
- The next page is queued before that batch is written. If the Worker stops in between, the same page is stored again, which changes nothing, and the next page is the same message.
- The last page closes the run: `succeeded`, or `partial` when an item failed or the page cap was reached. A run that fetched its window to the end stores the window end, also when it ends `partial` because of a failed item. A run that did not, because of the page cap or a failure, keeps its position in `page_cursor`; the next run of that source continues the same window there, and the run that finishes the window stores the window end of the first run of the chain (ADR 0035, ADR 0197). Stored publications are not duplicated (REQ-DATA-001, REQ-DATA-002).
- An OpenAlex run has two parts: up to `ingestion.max_pages_per_run` pages of the newest works (the head), and then up to `ingestion.openalex_tail_pages_per_run` pages of the rest of the window, oldest first (the tail). An arXiv run reads its window in ranges of `ingestion.arxiv_range_days` submission days, newest range first (ADR 0197).
- Every publication a run stores for the first time gets its triage and embedding messages before the page is committed. The admission cron sends the messages of publications of the last 14 days that never got one, at most 1,000 per step a day (ADR 0197).
- After a page is stored, each publication with a PDF URL and a license that allows storage gets a `document.ingest` message on the document queue, which runs apart from the pages (ADR 0047), unless it has a document or a finished message. The consumer takes the URL and license from the stored source record, fetches the file with the PDF fetcher, and stores it under `pdfs/<sha256>.pdf` in R2 with a `document` row. A file that can never work (not a PDF, too large, refused URL, 404) completes the message with the reason in `last_error`; a timeout or 5xx is retried and can be dead-lettered. A PDF problem never fails an ingestion run.
- A message that fails its retries goes to the dead-letter queue. The dead-letter consumer marks it, counts it in its run, and closes that run as `failed`. Replaying the message reopens the run, and the page can finish it.
- A new start is skipped while the previous run of that source is `running`, until it is older than `ingestion.run_timeout_hours`.

## Run reports and alerts

- A run report (`RunReport` in `packages/models`) is built from the run row and the message log: status, window, pages, counts, failed items with short reasons, the dead-lettered messages of the run, and three data-quality counters (incomplete records, duplicates flagged, failed PDFs). It holds IDs, counts, and shortened reasons, never publication text (REQ-NFR-008).
- A processing run report (`ProcessingReport`, phase 2) holds a processing run's counts, its failed-final items, the day's budget, and its model cost by step, per publication, and per opportunity. The admission cron closes and reports each day the morning after, into `processing_run.report_json` (REQ-NFR-005 AC3, ADR 0114).
- Alerts today: a dead-lettered message (`dead-letter`, which also closes its run as failed), a scheduled start that fails (`failed-run`), a run that outlived `ingestion.run_timeout_hours` (`run-timeout`), a `budget-stop` once on the day the model budget runs out (REQ-NFR-005 AC2), a paused step, a quality drift, and an `availability-breach` when the month-to-date probe share is below 99.5 % (REQ-NFR-017 AC3, ADR 0186), an `availability-unmeasured` when Access stops the probe (ADR 0199), and a `quality-pattern` once for an error the owner found repeatedly (ADR 0210).
- An alert opens a GitHub issue with the label `alert` and sends a plain-text email. The key is the type, the environment, and the source (or message type). A repeat within 24 hours of the first alert adds a comment to the issue and sends nothing else. State is kept in `alert_state` and written only after a channel delivered, so an alert nobody received is tried again (REQ-NFR-019).
- Each channel fails on its own and never stops the pipeline: a failure is logged without secrets and the other channel still delivers.

## State and durability

- Each step is a durable step: its output is stored with the run ID before the next step starts (REQ-AGENT-007). A resumed run skips completed steps.
- Steps pass record IDs, not large payloads. Each step loads its inputs from storage.
- The candidate is the unit of work. One failed candidate does not stop the other candidates of the same publication.
- `pipeline_step` rows record per-step completion so resume does not invent state.

## Retries and failure

| Failure | Handling |
|---|---|
| Output is correct but wrapped wrongly | Repaired by plain code and validated; no attempt is used (REQ-AGENT-011). |
| Output does not match the contract | Retry with the validation errors, up to three attempts (REQ-AGENT-009). |
| Too many model calls in flight | The call waits for a free slot in the `ModelLimiter` Durable Object; waiting is not an attempt and is not part of the latency. The slot is held only for the provider call, and a lease expires after `model.semaphore_lease_ms` (REQ-AGENT-012, ADR 0135). |
| Evidence quote not found in the input | Treated as invalid output. |
| Provider error, rate limit (429), or timeout | Retry with backoff, honoring `Retry-After`; counts toward the same attempt limit. |
| Daily budget reached | No new runs start; running steps finish (REQ-NFR-005). |
| Final failure | Step marked failed with its reason and errors stored; the opportunity is incomplete and not scored (REQ-SCORE-005) until a re-drive succeeds (ADR 0063). A candidate step is not retried by the Workflow (`retries.limit` 0), because `callModel` already made its attempts; its failure is recorded for the re-drive as content (`invalid-output`) or transient (any other reason) (ADR 0134). |
| Failed or budget-deferred work | Re-driven by the daily cron within limits, from the first failed step (REQ-PROC-010, REQ-AGENT-016, ADR 0063). A candidate run is re-driven as a new Workflow instance `<run>-r<n>` of the same pipeline run; its failed steps count as one item, and a `candidate.run` that arrives with the budget spent is written `budget-deferred` for a later day (ADR 0136). |
| A step failing for most calls | The step pauses after more than `recovery.breaker_failure_share` provider errors in an hour, sends one `step-paused` alert, and resumes after a successful probe (ADR 0063). |

## Models and prompts

- The model for each agent is configuration, not code. Every call goes through AI Gateway (REQ-NFR-003) and one shared model-call helper (ADR 0003).
- Prompts live in `packages/prompts`, one versioned prompt per agent. The version is stored in the output envelope (see [contract conventions](../agents/contract-conventions.md)).
- Changing a prompt or a model triggers the evals for that agent (REQ-TEST-004).
- Temperature and other sampling settings are part of the model configuration and are versioned with it.
- The candidate Workflow runs the real agents where Workers AI is bound and the stubs of the thin slice otherwise; every agent, the Startup Generator included, is real since WP5 (ADR 0134, ADR 0138). A configuration check rejects a model that is not an exact, priced model ID (REQ-AGENT-014 AC1).

## Recovery

Recovery needs no person (ADR 0063). The daily cron re-drives failed and budget-deferred work from the first failed step, reusing completed steps: transient failures up to `recovery.max_redrives` times, content failures once and then only after a model or prompt change (REQ-PROC-010, REQ-AGENT-016). Dead-lettered messages are replayed automatically, at most twice (REQ-DATA-012). Work that uses up its re-drives is marked `failed-final` and listed in the run report.

An admin can still rerun a failed or incomplete candidate from the first failed step (REQ-ADM-002), for example after a prompt fix. A rerun creates a new pipeline run; completed steps are not repeated.

## Human review

The pipeline has no review step. Analysts review scores after scoring, in the dashboard: a review annotates the score and never changes it or triggers a rerun (REQ-SCORE-007, ADR 0007). What happened to an opportunity is recorded as a status, separate from the score (REQ-DASH-004).
