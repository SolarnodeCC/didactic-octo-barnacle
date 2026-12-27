---
title: "0197: Ingestion windows that finish"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-27
related: [REQ-DATA-002, REQ-DATA-007, REQ-DATA-009, REQ-DATA-011, REQ-NFR-010]
---

# 0197: Ingestion windows that finish

- Decision status: Proposed
- Date: 2026-12-27
- Changes: [ADR 0035](0035-ninety-day-window-and-resumable-runs.md) (which runs are continued, and what moves the window)
- Builds on: [ADR 0041](0041-short-backfill-and-primary-topic-scope.md), [ADR 0042](0042-arxiv-limit-on-first-submission-date.md), [ADR 0048](0048-openalex-publication-types-with-abstract.md), [ADR 0053](0053-phase-2-queue-topology.md)

## Context

On 2026-12-27 no source in staging finished its window any more.

- **arXiv.** The last `succeeded` run was on 2026-11-16. A run pages by offset, and arXiv answers offset 10,000 with an error. The window has grown past that, so every chain of runs fails there and starts again.
- **OpenAlex.** The last completed window ended on 2026-11-06. Every run since stopped at the cap of 50 pages with 1 to 7 failed items. A run with a failed item was not continued, so every run started at the newest works again. The days from 5 to 12 November hold 250 to 760 publications each, against a normal 3,000 to 4,500, and pass the 90-day limit from 3 February 2027.
- **Failed items.** All failures of the four latest OpenAlex runs were the same: the record brought a DOI or arXiv ID to its publication that another publication already holds, and the unique index refused the write.
- **Missed messages.** Triage and embedding messages were sent only for publications created by the current delivery of a page. When a page failed after storing them, its retry found them stored and sent nothing.

## Options considered

For the OpenAlex window:

1. **Continue from the saved cursor despite failed items.** The smallest change, but the feed is newest first and the window holds 198,054 works. New works would wait about six weeks, and the gap in November would be reached last, close to its limit.
2. **Newest works first in every run, then the rest of the window oldest first.** New works arrive daily, and the oldest days are saved first. It needs more pages a day than one lane.
3. **Raise the page cap only.** Every run still starts again after one failed item.

For arXiv:

1. **Page by a bound on the last update.** arXiv accepts `lastUpdatedDate` in a query, but a test returned entries outside the bound.
2. **Query one week of submission days at a time.** The `submittedDate` filter is already in use (ADR 0042).

For a DOI or arXiv ID held by another publication:

1. **Merge the two publications.** Correct when they are the same paper, but triage, embeddings, candidates, and scores refer to both, and a wrong ID in a source would join two papers for good.
2. **Leave the ID where it is and flag the pair.**

## Decision

- **OpenAlex** takes option 2. A run fetches up to 50 pages of the newest works, then up to 50 pages of the rest of the window, oldest first. The next run continues the second part. The window is complete when the second part reaches the oldest day the first run of the chain had fetched.
- **arXiv** takes option 2, with ranges of 7 days. Should a range ever hold more than 10,000 preprints, the run reports it as a failure and goes on with the next range.
- **Position.** `ingestion_run.page_cursor` holds the position of a run, without a schema change. A cursor in the old format is ignored, so the first run after the deploy starts the open window again.
- **After a failure** the next run continues too, but without the saved cursor or offset: OpenAlex from the day it had reached, arXiv from the start of its range.
- **Failed items** no longer hold a window open. An item that cannot be stored is tried again at the end of its page; if it fails again it stays in the run report and the run ends `partial`.
- **Held IDs** stay with the publication that has them. The record is stored without the ID, and the pair goes to `title_author_review`.
- **Messages** go to every publication the run stored for the first time, whichever delivery stored it. The admission cron also sends the messages that publications of the last 14 days never got, at most 1,000 per step a day.

## Consequences

- An OpenAlex run fetches up to 10,000 works instead of 5,000. In staging 50 pages took between 53 and 125 minutes, so a full run can take about four hours, from 06:00 UTC to around 10:00, before the admission at 11:00. arXiv pages share the queue and run in between.
- The missing days in November take about seven runs. The whole OpenAlex window takes about six weeks, because later days are mostly stored already but are read again. The arXiv window takes about six runs, and new preprints wait until it is complete.
- During the catch-up more publications a day are triaged and embedded, at about EUR 0.0001 each.
- The guarantee that the next run fetches a failed item again is gone. An item that fails twice is only in the run report.
- An update of a source record can still bring an ID that a second publication holds; a person decides on the flagged pair. No tool lists these pairs yet.
- Publications stored before processing was turned on are not picked up by the sweep; they are older than its 14 days.
