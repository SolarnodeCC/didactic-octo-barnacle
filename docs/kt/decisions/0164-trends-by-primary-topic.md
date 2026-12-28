---
title: "0164: Trends count by month of publication and by the stored primary OpenAlex topic"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-DASH-003, REQ-DASH-006, REQ-DATA-001, REQ-NFR-020]
---

# 0164: Trends count by month of publication and by the stored primary OpenAlex topic

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0162](0162-priority-matrix.md), [ADR 0163](0163-home-summary.md)

## Context

REQ-DASH-003 asks for opportunities per industry over time, publications over time for the 20 most active OpenAlex topics with the rest as Other, and a date range of at most 24 months. The route catalog names `GET /api/v1/trends`. Publications stored their OpenAlex topics only inside `source_record` JSON, mixed with arXiv categories in `Publication.Topics`. A trial count of 24 months over that JSON on the staging database exceeded the D1 CPU limit and reset the database, so counting at read time from the JSON is not an option.

## Decision

1. **Topic.** The topic of a publication is its primary OpenAlex topic (`primary_topic.display_name`, or the first topic when OpenAlex names no primary one). It is stored in the new column `publication.primary_topic` (migration 0030). A publication found only on arXiv has no OpenAlex topic: it is counted as "without an OpenAlex topic" and shown as one number below the table, not as a topic series. arXiv categories are not mixed in.
2. **Filling older rows.** New and updated OpenAlex publications get the topic when they are stored. The recovery cron fills older rows in batches of 2000 from the stored OpenAlex source record, and marks each row checked (`primary_topic_checked`), so every row is read once.
3. **Counting.** Months are months of publication, in UTC. Topic counts leave retracted publications out and read only the covering index `(published_at, retracted, primary_topic)`; a test checks the query plans. Industry counts are complete opportunities by the industries of their latest Research Analyst output; an opportunity in two industries counts in both. Hidden and incomplete opportunities never count.
4. **Range.** `from` and `to` are months (`YYYY-MM`), at most 24 months apart. Without dates the range is the last 12 months up to the current month; with one end, it runs 12 months from or to that end. The trends page takes only the date range from the shared filter bar: the other filters describe opportunities, not publications, and would make the two tables count different sets.
5. **Display.** Each series is a row of a heat table: months across, the count printed in every cell, and the cell shaded in four steps of the table's largest count. The numbers carry the meaning, so the shading is never the only signal (REQ-DASH-006). This follows the chart choice of ADR 0162: no chart library.
6. **Navigation.** The top bar names the pages as `screens.md` does: Home, Opportunities, Matrix, Trends.

## Consequences

- Until the recovery cron has filled older rows, topic counts of older months are low; `WithoutTopic` shows how many publications have no topic yet.
- A new OpenAlex topic name starts a new series; topics are not merged across renames.
- REQ-DASH-003 asks for an end-to-end test. The route and page tests cover the acceptance criteria; the browser test runs against the Worker build ([ADR 0177](0177-end-to-end-tests-against-the-worker-build.md)).
