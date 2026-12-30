---
title: "0206: Quality drift is measured over seven days"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-30
related: [REQ-NFR-019, REQ-NFR-023]
---

# 0206: Quality drift is measured over seven days

- Decision status: Proposed
- Date: 2026-12-30
- Changes: how [ADR 0071](0071-automatic-quality-monitoring-from-run-signals.md) compares a rate with its baseline, and the 24-hour repeat of a `quality-drift` alert
- Builds on: [ADR 0147](0147-drift-alert-needs-expected-events.md), [ADR 0200](0200-reports-without-noise.md), [ADR 0203](0203-staging-extracts-50-a-day.md)

## Context

The monitor compares the rate of one day with the median of the 14 days before. Since ADR 0203 staging extracts 50 publications a day instead of 400, which gives about 43 candidates. Two things follow:

- A rate needs 5 events to alert (ADR 0147). On 43 candidates that is 12 %. On 2026-12-28 `extraction.customer_quote_no_overlap` was 2.5 % against 0.9 %; at today's volume that rise is one event and never alerts.
- A rate near 1 % has no event on most days, so its daily median is 0, and a baseline of 0 never alerts.

## Options considered

1. **Lower the floors of ADR 0147 and ADR 0200.** Rejected: it brings back the false alarms they removed.
2. **Compare a window of several days, weighted by items.** Chosen: it restores the events without changing the floors.
3. **Raise the extraction limit again.** Rejected: ADR 0203 lowered it for cost, and the extra candidates are not used.

## Decision

- A rate is taken over the last `monitor.window_days` (7), the report's day included, and compared with the `monitor.baseline_days` (14) before that window. Both are the events divided by the items, so a day counts by its items. The daily rates are already in `quality_metric`; there is no migration.
- The drift band and the floors of ADR 0147 and ADR 0200 stay the same and apply to the window. `monitor.min_daily_items` becomes `monitor.min_window_items`.
- Nothing alerts until a full window and baseline lie behind the first processing day: 20 days instead of 14.
- The same events stay in the window for seven days, so a metric alerts at most once in `monitor.window_days`. The alert sink skips the repeats, without a comment. The report still shows the drift on each day.
- The report shows the day's rate, the window, and the baseline.

## Consequences

- At 43 candidates a day, a rise from 0.9 % to 2.5 % is found within three weeks in about 80 % of simulated cases, and a rise from 3 % to 10 % in all of them.
- The same simulation gives about three false alarms a year for each rate between 1 % and 3 %, and almost none for a rate of 30 % or more. Raise `monitor.min_deviations` if that is too many in practice.
- A sudden change is seen later than before when it is small, because six earlier days dilute it. A large one still alerts the next day.
- The weeks after 2026-12-29 compare 50 extractions a day with 400 a day of a lower mean score, so an alert in those weeks can come from ADR 0203.
- A change of the same metric in the other direction within seven days of an alert raises no second alert.
