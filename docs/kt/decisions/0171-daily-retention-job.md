---
title: "0171: A daily retention run of the recovery cron deletes records past their period in bounded batches"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-NFR-015, REQ-NFR-008, REQ-NFR-019, REQ-NFR-005, REQ-NFR-009, REQ-ACC-008]
---

# 0171: A daily retention run of the recovery cron deletes records past their period in bounded batches

- Decision status: Accepted by the owner on 2026-12-22
- Date: 2026-12-15
- Builds on: [ADR 0063](0063-automatic-recovery-without-an-admin.md), [ADR 0170](0170-rescore-job-and-active-score-model.md)

## Context

REQ-NFR-015 asks for a retention period per class of stored data and a scheduled job that deletes records past their period and reports counts. The [privacy](../architecture/privacy.md) document lists the periods. The pipeline Worker already has five cron triggers, and its recovery cron runs every 30 minutes. The tables to trim share the D1 database with the API, and a large unbounded delete can overload D1, as a heavy aggregate did once in staging.

## Decision

1. **Run.** The recovery cron of the pipeline Worker continues the day's `retention_run` (migration 0035), starting it on the first cron of a UTC day. No new cron trigger is added.
2. **Batches.** Each cron deletes at most 1,000 rows per class, and folds at most 3 days of old model calls. The run stays `running` while a class had a full batch, and ends `succeeded` when every class had less.
3. **Classes and periods.** Run reports (`ingestion_run`, `processing_run`, `rescore_job`, `retention_run`) after 12 months, never a running one. Sessions and sign-in links after 6 months. Audit events after 6 months. Invitations 30 days after acceptance, revocation, or expiry, together with the links and sessions of the invitation. Provider webhook event IDs after 30 days; they only guard against a replay within minutes.
4. **Model calls.** A model call older than 12 months is added to `model_call_day`, the daily totals per run kind, step, agent, model, call kind, and currency (calls, invalid outputs, tokens, cost, and estimated cost), and deleted in the same batch, so no call is counted twice or lost. The totals hold no IDs, prompts, or text.
5. **Raw source records.** No raw source payload is stored: `source_record.raw_r2_key` is never written, so the class has nothing to reduce. The privacy document says so.
6. **Report and alert.** The run row keeps the counts per class and the failures; a class that fails is named in it, the run ends `failed`, and a `failed-run` alert with source `retention` is raised (REQ-NFR-019). The other classes still run, and the next day's run tries again.
7. **Indexes.** Migration 0035 adds an index on the age column of each class that had none, and on `sign_in_link.invitation_id`; a test checks that no retention statement scans a table.

## Consequences

- A backlog, such as the first run in an environment, is worked off over several crons of the same day without a large delete.
- The usage view (ADR 0168) reads at most 92 days, well inside the 12 months of model call records.
- The periods are proposals until legal confirms them; a change is a change of `RETENTION_PERIODS` and of the privacy document.
- Restored backups (REQ-NFR-015 AC3) are not part of this run; the erasure list of the privacy document covers them.
