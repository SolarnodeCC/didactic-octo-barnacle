---
title: "0141: Queueing the admitted extractions reads the admitted decisions by index"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-PROC-005, REQ-PROC-010, REQ-NFR-020]
---

# 0141: Queueing the admitted extractions reads the admitted decisions by index

- Decision status: Accepted
- Date: 2026-12-06
- Builds on: [ADR 0127](0127-admission-cron-step-isolation.md), [ADR 0139](0139-id-list-queries-and-queueing-retry.md)

## Context

ADR 0139 took the readiness check of the admission from 5.97 million rows read to 7,758 on the staging run of 2026-12-06. The admission cron still failed that day with `D1 DB is overloaded. Too many resources consumed within a 10 second window`:

- At 11:01 UTC the `queue-extractions` step sent the 97 admitted extractions, which then ran, but its update of `admission_day.extractions_queued_at` failed. The `embedding-backfill` step after it failed too.
- At 11:30 UTC the recovery retry of ADR 0139 failed on the same update, with nothing else running on D1.

The worker logs show the same gap of 5 to 6 seconds both times, between the start of the select in `queueAdmittedExtractions` (`apps/pipeline/src/extraction/queue-extractions.ts`) and the failing statement. The select has no publication ID to start from:

```sql
SELECT td.publication_id FROM triage_decision td
JOIN publication p ON p.id = td.publication_id
WHERE td.accepted = 1 AND p.retracted = 0
  AND NOT EXISTS (SELECT 1 FROM extraction_result er WHERE er.publication_id = td.publication_id)
  AND NOT EXISTS (SELECT 1 FROM queue_message_log q WHERE q.message_id = 'extract:' || td.publication_id)
ORDER BY td.admitted_on, td.publication_id LIMIT ?
```

`EXPLAIN QUERY PLAN` on staging gives `SCAN p`, a lookup of each publication's decision, and `USE TEMP B-TREE FOR ORDER BY`. Every publication row is read, abstracts included, to find the few hundred admitted ones. No index covers `accepted`. The query does not appear in D1 query insights, so the evidence is the plan and the timing in the logs.

## Options considered

1. **A partial index** on `triage_decision (admitted_on, publication_id)` where `accepted = 1`. It holds only the admitted decisions, in the order of the select, so SQLite walks it and needs no sort. This follows the partial index of ADR 0127 (migration 0017).
2. **Force the join order** with `CROSS JOIN`, starting from `triage_decision`. That still scans every decision and sorts.
3. **Queue only the IDs the admission returns.** The select also picks up admitted publications whose message was lost (ADR 0055), which the returned IDs would miss.

## Decision

Option 1. Migration 0020 adds `triage_decision_admitted_idx` on `triage_decision (admitted_on, publication_id)` where `accepted = 1`. The SQL is unchanged. An integration test records the select during the admission cron and plans it on the migrated schema without statistics; it fails when the plan scans `publication` or sorts in a temporary B-tree.

## Consequences

- The select reads as many index entries as there are admitted decisions, plus one lookup per entry. With the daily limit, that grows by the limit per day, not with every ingested publication.
- The update that marks the day as queued, and the recovery retry of ADR 0139, no longer follow a statement that used up D1's resource window.
- The index is small: only admitted decisions are in it. It is expand-only (REQ-NFR-020).
