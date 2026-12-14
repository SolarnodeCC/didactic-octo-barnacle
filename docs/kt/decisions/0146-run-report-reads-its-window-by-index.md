---
title: "0146: The run report of an alert reads its run's window by index"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-14
related: [REQ-NFR-008, REQ-NFR-019, REQ-NFR-020]
---

# 0146: The run report of an alert reads its run's window by index

- Decision status: Accepted
- Date: 2026-12-14
- Builds on: [ADR 0128](0128-admission-retry-and-alerts-without-d1.md), [ADR 0139](0139-id-list-queries-and-queueing-retry.md), [ADR 0141](0141-extraction-queueing-reads-admitted-by-index.md)

## Context

A failed-run or dead-letter alert carries the run report of its ingestion run (`buildRunReport`, `apps/pipeline/src/report/build-run-report.ts`, REQ-NFR-008 AC2). The report counts what happened in the run's time window with three statements that no index served:

| Count | Statement | Plan on staging (2026-12-14) |
| --- | --- | --- |
| Incomplete records | `publication WHERE completeness = 'incomplete' AND updated_at` in the window | `SCAN publication`: about 167,000 rows with their abstracts |
| Flagged duplicates | `title_author_review WHERE created_at` in the window | `SCAN title_author_review` |
| Failed PDFs | `queue_message_log WHERE type = 'document.ingest' AND updated_at` in the window `AND (status = 'dead-lettered' OR (status = 'completed' AND ...))` | A multi-index OR on `queue_message_log_status_idx`, which reads every completed message of every run: about 189,000 rows |

On 2026-12-13 one arXiv page was dead-lettered three times, once and after each of two automatic replays. Each time the report failed with "D1 DB is overloaded" (`report.failed`), and the alert sink's read of `alert_state` right after it failed the same way. The sink then sent each alert as a first alert and stored nothing (ADR 0128), so the three repeats opened three issues (#252, #255, #256) instead of one issue with two comments (REQ-NFR-019 AC3).

## Options considered

1. **Indexes on the window columns.** A migration adds an index on `queue_message_log (type, updated_at)`, a partial index on `publication (updated_at)` where `completeness = 'incomplete'`, and an index on `title_author_review (created_at)`. The failed-PDF count writes its status test as `+status`, so the planner cannot pick the status index whatever statistics D1 holds.
2. **Counters on the run.** The collector counts incomplete records, flagged duplicates, and failed PDFs into `ingestion_run.counts_json` as it writes them. The document consumer does not know a run's counts row, and a replayed message would count twice.
3. **No report on dead-letter alerts.** The alert says less, and the daily processing report does not cover ingestion runs.

## Decision

Option 1. Migration 0023 adds the three indexes. The report's statements and results are otherwise unchanged.

An integration test in `apps/pipeline` records the statements of a real run report and plans them with `EXPLAIN QUERY PLAN` on the migrated in-memory schema without statistics. It fails when a statement scans `publication`, `title_author_review`, or `queue_message_log`, when the counts do not use the new indexes, or when the failed-PDF count uses `queue_message_log_status_idx`.

## Consequences

- A report reads the index entries of its own window: the publications made incomplete, the reviews flagged, and the document messages updated while the run was open.
- Migration 0023 is expand-only (REQ-NFR-020). Before it is applied the statements still work, but scan as before.
- Writes to `queue_message_log` maintain one more index. The partial index on `publication` holds only incomplete records, about 2 % of them on staging.
- The alert sink still sends an alert without its dedupe state when D1 fails (ADR 0128); this decision removes the alert's own cause of that failure, not the fallback.
