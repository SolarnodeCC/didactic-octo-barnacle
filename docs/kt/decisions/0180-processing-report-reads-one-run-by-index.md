---
title: "0180: The daily processing report reads one run by index"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-NFR-005, REQ-NFR-008, REQ-NFR-019, REQ-NFR-023, REQ-NFR-020]
---

# 0180: The daily processing report reads one run by index

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-21
- Builds on: [ADR 0127](0127-admission-cron-step-isolation.md), [ADR 0146](0146-run-report-reads-its-window-by-index.md)

## Context

The admission cron reports yesterday's daily run first (`reportProcessingRuns`, `apps/pipeline/src/report/processing-report.ts`, and the quality section in `quality.ts`). On 2026-12-16, 12-17, 12-19, and 12-21 that step failed on staging with `D1_ERROR: D1 DB exceeded its CPU time limit and was reset` (issues #312, #316, #317, #319). The later admission steps still ran (ADR 0127), but a failed report is an alert, so those days are not clean, and the seven-day count of the phase 2 exit cannot restart while the report keeps failing.

`EXPLAIN QUERY PLAN` on the migrated schema, without table statistics, as staging D1 plans a query, shows three scans:

| Statement | Plan |
| --- | --- |
| Triage rates: `triage_decision WHERE run_id = ? AND model IS NOT NULL` | `SCAN triage_decision` |
| Quality extractions and the opportunity count: `extraction_result WHERE run_id = ?` | `SCAN extraction_result`, or `SCAN candidate` and then a lookup of each extraction |
| Quality candidates: `candidate` joined to `extraction_result` on `extraction_result_id` | `SCAN candidate` |

`triage_decision` holds one row per publication. The scan grows with the corpus, which is why the report could succeed on earlier days and then hit the CPU limit. ADR 0146 indexed the ingestion run report. The daily processing report was not part of that change.

## Options considered

1. **Indexes on the run and the extraction.** Migration 0037 adds `triage_decision (run_id)`, `extraction_result (run_id)`, and `candidate (extraction_result_id)`. The statements stay as they are.
2. **Store the quality counts on the run as it proceeds.** A replayed step would have to avoid counting twice, and the report would no longer be a read of the stored rows.
3. **Skip the quality section when the report is slow.** The daily report would lose REQ-NFR-023, and the cost section would still scan.

## Decision

Option 1. An integration test records the statements of `buildProcessingReport` and `qualitySection` and plans them with `EXPLAIN QUERY PLAN`. It fails when a statement scans `triage_decision`, `extraction_result`, or `candidate`, and when the run reads do not use the new indexes.

## Consequences

- A daily report reads the decisions, extractions, and candidates of its own run.
- Migration 0037 is expand-only (REQ-NFR-020). Until it is applied, the statements still work and still scan.
- Each triage decision, extraction, and candidate write maintains one more index.
- The fix reaches staging only after the migration is applied and the Worker is deployed. The failed days stay open until a later admission stores the missing reports.
