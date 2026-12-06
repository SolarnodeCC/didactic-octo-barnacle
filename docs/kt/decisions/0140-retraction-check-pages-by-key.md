---
title: "0140: The retraction check pages arXiv records by key, and arXiv requests may take 60 seconds"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-DATA-002, REQ-DATA-008, REQ-NFR-020]
---

# 0140: The retraction check pages arXiv records by key, and arXiv requests may take 60 seconds

- Decision status: Accepted
- Date: 2026-12-06
- Builds on: [ADR 0112](0112-retraction-check-asks-for-retracted-works.md), [ADR 0139](0139-id-list-queries-and-queueing-retry.md), [ADR 0035](0035-ninety-day-window-and-resumable-runs.md)

## Context

On Sunday 2026-12-06, after the retraction check of 08:00 to 08:49 UTC, staging D1 still answered `D1 DB is overloaded` to a read query at about 10:20 UTC. D1 query insights for that day put one statement at the top: 6.87 million rows read in 106 runs, 51 seconds of D1 time. It is the arXiv page of the weekly retraction check (`checkArxivPage` in `apps/pipeline/src/retraction/check.ts`):

```sql
SELECT sr.id, sr.source_work_id FROM source_record sr
JOIN publication p ON p.id = sr.publication_id
WHERE sr.source = 'arxiv' AND p.published_at >= ? AND p.created_at < ?
ORDER BY sr.id LIMIT 100 OFFSET ?
```

Without table statistics SQLite searches the index on `source`, reads every arXiv record of the database, sorts them, and skips `page × 100` of them. Each page therefore reads more than the one before; the run of 2026-12-06 checked 11,637 preprints in 117 pages. The cost grows with the square of the stored preprints.

Two smaller findings came with it:

- The retraction cron `0 8 * * 1` runs on Sunday, not on Monday as the documents said: Cloudflare cron triggers count the days of the week from 1 = Sunday. The runs `rc_2026-11-29` and `rc_2026-12-06` are both Sundays.
- The daily arXiv ingestion dead-letters a `source.fetch_page` message about twice a week around 07:30 UTC. Each of its three attempts stopped at the 15-second default request timeout of `fetchWithBackoff` while the arXiv API was slow.

## Options considered

1. **Keyset pagination**: each page starts after the last `source_record.id` of the page before (`sr.id > ?`), carried in the queue message. With `+sr.source` the planner walks the primary key from the cursor and needs no sort.
2. **A `(source, id)` index** with the OFFSET kept. The sort goes away, but every page still reads all rows before its offset.
3. **Load all IDs once** and send them in the messages. That moves the 11,637 IDs into queue messages, against the small messages of ADR 0112.

For the timeout:

1. **A longer timeout for arXiv requests only** (60 seconds), within the 15-minute limit of a queue consumer invocation.
2. **More attempts** at 15 seconds. A slow API stays slow within the backoff of one message.

## Decision

Option 1 for the pages, and option 1 for the timeout.

- The `retraction.check_page` message has an optional `Ids.After`: the last `source_record.id` of the previous arXiv page. The arXiv page selects `sr.id > After` in `id` order, and writes the source filter as `+sr.source`, so SQLite searches the primary-key range instead of the index on `source`. The message ID stays `retraction:<runId>:<source>:<page>`, so a repeated message is still a duplicate. A page after the first without `After`, queued before this change, is read by its offset once; the pages after it carry the cursor. No migration is needed.
- An integration test plans the arXiv page statement on the migrated schema without statistics and fails unless it searches the primary-key range (`id>?`) without a temporary sort. A second test checks that the pages ask arXiv for every stored preprint exactly once.
- `fetchArxivPage` and `fetchArxivByIds` use a request timeout of 60 seconds (`ARXIV_REQUEST_TIMEOUT_MS`) unless the caller sets one. Other sources keep the 15-second default.
- The documents name the retraction check as Sunday 08:00 UTC. The schedule itself is unchanged.

## Consequences

- Each arXiv page reads about 100 rows of `source_record` and their publications, so the check costs as many reads as preprints and no longer meets the daily 11:00 admission with a loaded database.
- A slow arXiv response gets four times longer before an attempt counts as failed. A page that still dead-letters loses nothing: a run with failed items is not continued, and the next day's window covers the same dates again (ADR 0035).
- A stored preprint that is created during a check is not in it (the `created_at` bound is unchanged); the next week's check reads it.
