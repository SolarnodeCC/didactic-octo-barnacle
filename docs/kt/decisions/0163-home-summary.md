---
title: "0163: Home reads one summary route, and the last visit is the user's previous session"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-DASH-011, REQ-SCORE-005, REQ-DATA-008, REQ-NFR-018]
---

# 0163: Home reads one summary route, and the last visit is the user's previous session

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Builds on: [ADR 0155](0155-data-api-list-detail-and-score-review.md), [ADR 0160](0160-dashboard-opportunity-list-and-detail.md)

## Context

REQ-DASH-011 asks Home to show what was scored since the user's last visit, how many of those are High or Exceptional, the total, the top opportunities, and the latest completed data update. The route catalog names `GET /api/v1/home`. Nothing stored a "last visit" yet.

## Decision

1. **Last visit.** The last visit is the latest `last_seen_at` of the user's sessions other than the current one. It stays fixed while the user works in one session, needs no new column, and is read within the user's organization. With no other session, it is a first visit. Two open sessions in two browsers see each other's activity as the last visit; that is accepted.
2. **Counts.** "Scored since the last visit" counts complete opportunities whose current score was created after the last visit, so a rescore counts as newly scored. High or Exceptional is the band of that score. Hidden and incomplete opportunities never count, and the total counts complete opportunities with a current score.
3. **Top.** The top five come from the ranked list, with its order and its fields.
4. **Data update.** The latest completed data update is the end time of the latest daily processing run that succeeded or ended `partial`; a running or failed run and other run kinds do not count.
5. **Page.** The dashboard's `/` shows the figures as one plain row without card wrappers (ADR 0024), the latest update, and the top five with links to the list and the priority matrix. A first visit shows the total only, with a note that later visits show what is new; a system without scored opportunities shows an explanation instead of zeros.

## Consequences

- The end-to-end test of REQ-DASH-011 runs in a browser against the Worker build ([ADR 0177](0177-end-to-end-tests-against-the-worker-build.md)).
