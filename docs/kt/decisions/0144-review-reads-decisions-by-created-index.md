---
title: "0144: The review tool reads triage decisions in time order by index"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-07
related: [REQ-REV-002, REQ-REV-006, REQ-NFR-020]
---

# 0144: The review tool reads triage decisions in time order by index

- Decision status: Accepted
- Date: 2026-12-07
- Builds on: [ADR 0116](0116-owner-review-frontend.md), [ADR 0124](0124-review-queue-tags-and-corrections.md), [ADR 0141](0141-extraction-queueing-reads-admitted-by-index.md)

## Context

D1 query insights for the staging database `roi-staging` on 2026-12-07, 10:55 to 11:15 UTC, show two statements of the owner review tool (`apps/review`) that read the whole `triage_decision` table, about 64,000 rows, on every call:

| Statement | Where | Calls | Rows read | Total time |
| --- | --- | --- | --- | --- |
| `SELECT DISTINCT substr(created_at, 1, 10) AS day FROM triage_decision ORDER BY day DESC LIMIT 14` | the 14 recent decision days of the daily queue (REQ-REV-006 AC4), `apps/review/src/queue.ts` | 73 | 4.7 million | 2,049 ms |
| `SELECT publication_id FROM triage_decision WHERE created_at < ? OR (created_at = ? AND id < ?) ORDER BY created_at DESC, id DESC LIMIT 1` | the next older decision of the detail (REQ-REV-002), `apps/review/src/store.ts` | 93 | 4.6 million | 1,397 ms |

The detail also looks up the next newer decision with the same statement turned around (`>` and `ASC`), at the same cost.

No index on `triage_decision` starts with `created_at`: the table has its unique keys, (`status`, `created_at`), and the partial admitted index of ADR 0141. No index holds the expression `substr(created_at, 1, 10)`. With an index on (`created_at`, `id`), SQLite still plans the `OR` keyset as two index searches whose union it sorts in a temporary B-tree, so it reads every row before the cursor.

## Options considered

1. **An index on (`created_at`, `id`), a row-value keyset, and a walk over the days.** The neighbour lookups compare `(created_at, id) < (?, ?)`, which SQLite answers with one seek in the index and no sort. The day list walks the index in a recursive query: each step seeks the newest decision before the day found last, so 14 days take about 14 index entries.
2. **Read the days from `admission_day`.** That table holds one row per admission run (ADR 0055), not per decision day. Rule rejections, backfills, and decisions made before their first admission fall on days the review tool shows and `admission_day` does not have.
3. **Keep the `OR` keyset and add only the index.** The plan still reads every row before the cursor and sorts them.

## Decision

Option 1. Migration 0021 adds `triage_decision_created_idx` on `triage_decision (created_at, id)`. The previous and next lookups use row values:

```sql
SELECT publication_id FROM triage_decision
WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT 1
```

The list of recent decision days walks the index:

```sql
WITH RECURSIVE days(day) AS (
  SELECT (SELECT substr(created_at, 1, 10) FROM triage_decision ORDER BY created_at DESC LIMIT 1)
  UNION ALL
  SELECT (SELECT substr(t.created_at, 1, 10) FROM triage_decision t
          WHERE t.created_at < days.day ORDER BY t.created_at DESC LIMIT 1)
  FROM days WHERE days.day IS NOT NULL
  LIMIT 14
)
SELECT day FROM days WHERE day IS NOT NULL
```

`created_at` is an ISO-8601 UTC time, so `created_at < 'YYYY-MM-DD'` holds for exactly the decisions of earlier days. The results are the same as before: the same days in the same order, and the same neighbours, with ties on `created_at` broken by the triage ID.

Integration tests in `apps/review` record the statements of a real queue and detail request and plan them with `EXPLAIN QUERY PLAN` on the migrated in-memory schema without statistics. They fail when a plan reads `triage_decision` without `triage_decision_created_idx` or sorts in a temporary B-tree.

## Consequences

- The day list reads about one index entry per day, and each neighbour lookup reads one index entry and one row, however many decisions the table holds.
- The index grows with every decision. Writes to `triage_decision` maintain one more index, which is small next to the model call that produces each decision.
- Migration 0021 is expand-only (REQ-NFR-020). The review worker's statements work before it is applied, but they scan until it is, so apply it with or before the review worker deploy.
- The list's cursor and its day filter, the day filter of the sample pool, and the first-seen prompt versions still read the table by expression or by an `OR` keyset. [ADR 0145](0145-review-list-and-pool-read-by-index.md) moves them onto `triage_decision_created_idx` and the prompt version indexes of migration 0022.
