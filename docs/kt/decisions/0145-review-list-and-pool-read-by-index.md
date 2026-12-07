---
title: "0145: The review list and the daily sample pool read by index"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-07
related: [REQ-REV-001, REQ-REV-006, REQ-NFR-020]
---

# 0145: The review list and the daily sample pool read by index

- Decision status: Accepted
- Date: 2026-12-07
- Builds on: [ADR 0116](0116-owner-review-frontend.md), [ADR 0124](0124-review-queue-tags-and-corrections.md), [ADR 0144](0144-review-reads-decisions-by-created-index.md)

## Context

ADR 0144 added `triage_decision_created_idx` on `triage_decision (created_at, id)` (migration 0021) and moved the queue's day list and the detail's previous and next lookups onto it. It left three statements of the owner review tool (`apps/review`) that still read the whole `triage_decision` table, about 64,000 rows on staging:

| Statement | Where | Why it reads every row |
| --- | --- | --- |
| The review list (REQ-REV-001) | `listPublications`, `apps/review/src/store.ts` | The cursor `DecidedAt < ? OR (DecidedAt = ? AND TriageId < ?)` sits on the outer query, so the index walk starts at the newest decision and skips every row newer than the cursor. The day filter `substr(t.created_at, 1, 10) = ?` is an expression no index holds, so the walk goes on to the oldest decision when the day has fewer rows than a page. |
| The sample pool of a day (REQ-REV-006) | `loadPool`, `apps/review/src/queue.ts` | The same `substr` day filter: a full table scan. |
| The first day of every prompt version (REQ-REV-006) | `loadPool` | `MIN(substr(created_at, 1, 10)) ... GROUP BY prompt_version` over `triage_decision` and `extraction_result`: two full scans and two temporary B-trees. |

The pool and the first-seen query run whenever a day's sample is shorter than the sample size, because the queue tops the sample up on every visit (ADR 0124). On a day with fewer decisions than the sample size, that is every queue visit.

## Options considered

1. **Row-value keyset and day range on `triage_decision`, and a walk over prompt versions with new indexes.** The list applies the cursor as `(t.created_at, t.id) < (?, ?)` and the day as `t.created_at >= ? AND t.created_at < ?` (the day and the next day) to `triage_decision` itself, orders by `t.created_at DESC, t.id DESC`, and limits before the per-row counts. The pool uses the same day range. Migration 0022 adds indexes on `(prompt_version, created_at)` of both tables, and the first-seen query walks the distinct versions and reads `MIN(created_at)` of each.
2. **Option 1 with the `GROUP BY` first-seen query kept.** With the new indexes, SQLite reads the grouped query from a covering index with no temporary B-tree, but still reads every index entry.
3. **No migration: cache the first-seen days in a table.** A table of versions and first days would need a write in the triage and extraction steps, which the review tool does not own (ADR 0116), for a read that the indexes answer.

## Decision

Option 1.

- **List:** without the reviewed filter, a `page` subquery joins `triage_decision` to `publication`, applies the filters, the day range, and the keyset, orders by `(created_at, id)` descending, and takes `Limit + 1` rows. The candidate and verdict counts are read for those rows only. The reviewed filter compares the counts, so with it the counts stay in the walk: SQLite still reads in index order from the day or cursor and stops when the page is full. Both shapes use the same column and count expressions.
- **Day range:** `dayRange(day)` in `store.ts` returns the day and the next calendar day. `created_at` is an ISO-8601 UTC time, so the range holds exactly the decisions whose first ten characters are the day. The query schemas accept any `YYYY-MM-DD`; a day that is not a calendar date, such as `2026-02-30`, gets the empty range `[day, day)` and matches nothing, as the `substr` comparison did.
- **First seen:** two recursive walks seek the next prompt version in `triage_decision_prompt_created_idx` and `extraction_result_prompt_created_idx`, and `substr(MIN(created_at), 1, 10)` of each version reads the first entry of its range. A prefix keeps the order of ISO-8601 times, so this is the same day as `MIN(substr(created_at, 1, 10))`. Triage decisions without a prompt version (rule decisions) are left out, as before.

The results are the same as before: the same rows in the same order, the same pages and cursors, and the same samples.

Integration tests in `apps/review` record the statements of real list and queue requests and plan them with `EXPLAIN QUERY PLAN` on the migrated in-memory schema without statistics. They fail when a list page reads `triage_decision` other than by the expected walk or seek of `triage_decision_created_idx`, when a page without the reviewed filter reads its counts before it is cut, when the pool does not seek the day range, when the first-seen query does not use the prompt version indexes, or when any of them sorts in a temporary B-tree.

## Consequences

- A list page reads about `Limit + 1` decisions from its day or cursor, however many decisions the table holds. With the reviewed filter, it reads the decisions it walks past until the page is full.
- The pool reads the decisions of its day, and the first-seen query about two index entries per prompt version.
- Migration 0022 is expand-only (REQ-NFR-020). Without it, each step of the version walk scans the table, which is worse than the grouped query, so apply it with or before the review worker deploy.
- Writes to `triage_decision` and `extraction_result` maintain one more index each, which is small next to the model call that produces each row.
- The verdict counts of each list and queue row still read the current verdicts (`CURRENT_REVIEW`) once per row. That cost grows with the stored verdicts, not the decisions, and is left for a later change.
