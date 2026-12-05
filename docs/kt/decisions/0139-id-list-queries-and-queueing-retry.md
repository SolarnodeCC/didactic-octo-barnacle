---
title: "0139: ID-list queries search by the ID index, and the queueing of extractions is retried"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-05
related: [REQ-PROC-005, REQ-PROC-010, REQ-DATA-008, REQ-NFR-020]
---

# 0139: ID-list queries search by the ID index, and the queueing of extractions is retried

- Decision status: Accepted
- Date: 2026-12-05
- Builds on: [ADR 0127](0127-admission-cron-step-isolation.md), [ADR 0128](0128-admission-retry-and-alerts-without-d1.md)

## Context

From 2026-12-03 the staging admission cron failed every day with `D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window`: the `embedding-backfill` step on 2026-12-03, 12-04, and 12-05, and the `queue-extractions` step on 2026-12-04. The admission itself completed each day, but on 2026-12-04 none of its 100 admitted publications was queued for extraction that day. The recovery cron of ADR 0128 retried nothing, because the day already had its `admission_day` row. The re-drive of the next day picked them up, one day late.

D1 query insights for 10:55 to 11:10 UTC on 2026-12-05 show the cause. One statement read 5.97 million rows in 59 runs, about 100,000 a run:

```sql
SELECT message_id, status FROM queue_message_log
WHERE status IN ('completed', 'failed', 'dead-lettered') AND message_id IN (?, ?, ...)
```

The readiness check of the admission (`documentStates` in `apps/pipeline/src/triage/admission.ts`) runs it for each batch of 50 publications in the pool. Staging D1 keeps no table statistics (there is no `sqlite_stat1`). For a list of 50 IDs, SQLite then searches the index on `status`, which matches almost the whole queue log, instead of the unique index on `message_id`. The `UPDATE triage_decision ... WHERE status = 'awaiting-admission' AND publication_id IN (...)` statements of the admission and the retraction sweep do the same with the index on (`status`, `created_at`); they read 117,520 rows in the same window. Both costs grow with the pool of publications waiting for admission, which went from 480 to 2,209 between 2026-11-29 and 2026-12-05. With that much read, the later steps of the cron hit D1's resource window.

## Options considered

1. **Unary `+` on the status column** (`+status`) in every statement that filters by an ID list and a status. SQLite then cannot use an index on the status and searches the ID index. It is a change to the SQL only, needs no migration, and does not depend on statistics.
2. **Run `ANALYZE` on D1** so that the planner knows the status index is not selective. D1 does not run it by itself, the statistics go stale as the tables grow, and the plan would still depend on them.
3. **Filter the status in code** after a select by ID only. That fits the select, but not the updates.

For the queueing:

1. **Retry the queueing from the `*/30` recovery cron** while the day's admission has not recorded that its extractions were queued.
2. **Rely on the next day's re-drive**, which is what happened. That delays every admitted extraction by a day.

## Decision

Option 1 for the queries, and the recovery retry for the queueing.

- A statement that filters by an ID list and also by a status writes the status as `+status`. This covers the readiness check and the admission updates in `triage/admission.ts`, and the updates of the retraction sweep in `retraction/sweep.ts`. An integration test records every statement of the admission cron that has an ID list. It plans each one at the 50 IDs the cron binds per statement, on the migrated schema without statistics, and fails when a plan searches an index on a status.
- Migration 0019 adds `admission_day.extractions_queued_at`. The admission cron sets it once `queueAdmittedExtractions` has sent the day's extractions. From 11:15 UTC, a recovery trigger that finds an `admission_day` row without `extractions_queued_at` runs only the queueing again (`admission.retry_queue`) and then sets it. A day without the row is admitted as in ADR 0128. The migration marks the days admitted before it as queued, so nothing is sent twice when it is applied.

## Consequences

- The readiness check and the admission updates read about as many rows as they have IDs, so their cost no longer grows with the queue log or the pool.
- A failed queueing after a completed admission delays the day's extractions by at most one recovery interval after D1 recovers, instead of a day.
- An extract message that is queued twice is harmless: a repeated message stores no second result or candidate and calls no model again (REQ-PROC-010 AC7). The marker only keeps the retry from sending it again every 30 minutes.
- The growth of the pool itself is not changed here; the daily limit is a separate decision on the measured cost.
