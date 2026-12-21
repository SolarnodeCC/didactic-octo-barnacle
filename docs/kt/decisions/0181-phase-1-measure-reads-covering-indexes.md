---
title: "0181: The phase 1 measure reads covering indexes and pages abstract length"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-21
related: [REQ-DATA-009, REQ-NFR-005, REQ-NFR-020]
---

# 0181: The phase 1 measure reads covering indexes and pages abstract length

- Decision status: Proposed
- Date: 2026-12-21
- Builds on: [ADR 0032](0032-phase-1-cost-per-publication-is-an-estimate.md), [ADR 0146](0146-run-report-reads-its-window-by-index.md)

## Context

`Staging measure` and the weekly staging checks run the phase 1 measurements as read-only queries (`infrastructure/cloudflare/src/measure/queries.ts`, ADR 0032). The last report that completed was the weekly check of 2026-11-30. Manual runs on 2026-12-03 and 2026-12-14, and the runs on 2026-12-21, failed with D1 error 7429 (`D1 DB is overloaded` or `D1 DB exceeded its CPU time limit`). Staging D1 has no table statistics (ADR 0146). `EXPLAIN QUERY PLAN` on the migrated schema shows why the corpus reads are expensive:

| Measurement | Plan before this change |
| --- | --- |
| Publications per publication day | `SCAN source_record`, then `SEARCH publication` by primary key, which loads the abstract |
| Quality by source | The same publication lookup, and `length(abstract)` for every joined row |
| Documents by license | `SCAN document` |
| Overview `MIN`/`MAX(created_at)` | `SEARCH publication` with no index |

The weekly workflow pipes the CLI to `tee` under `bash -e` without `pipefail`, so a failed measure left the job successful and the alert job did not run. The manual workflow failed only because the next line read the JSON file the CLI had not written.

## Options considered

1. **Covering indexes, and page the abstract lengths.** Migration 0038 adds indexes that hold only the columns the volume, license, and overview reads need. Those queries name the indexes with `INDEXED BY`, because without statistics the planner otherwise keeps the primary-key lookup. Quality still needs each abstract's length, so the CLI reads source records in pages of 500 and aggregates the same counts.
2. **Store `length(abstract)` on `publication`.** A covering index could then answer quality without reading abstracts. D1 cannot add a `STORED` generated column to an existing table, a `VIRTUAL` column is computed from the abstract on read, and one `UPDATE` of every staging abstract exceeds the D1 write limit.
3. **Page every corpus query and add no index.** The measure would stay correct, and each run would make hundreds of remote queries and still load abstracts for the volume count.

## Decision

Option 1. The report keeps the same figures: publications stay distinct per source, and the mean abstract length stays the mean over joined source records, including empty abstracts as length 0. An integration test plans the rewritten statements without table statistics and fails when volume, license, or overview reads the `publication` or `document` table, and when a quality page is not limited. The measure workflows set `pipefail`, so a failed CLI fails the job.

## Consequences

- After migration 0038, volume, license, and overview read index entries. Quality reads at most 500 publication rows per query.
- Until 0038 is applied, the rewritten volume query fails because the named index is missing. `Staging deploy` applies pending migrations.
- Each publication and source-record write maintains one more index. `document` writes maintain the license index.
- A failed weekly measure now fails the job and opens or updates the staging alert issue.
- The fix is confirmed only when a staging measure run completes. This change does not rerun that workflow.
