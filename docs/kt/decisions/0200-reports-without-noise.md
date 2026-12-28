---
title: "0200: Reports without noise"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-28
related: [REQ-DATA-012, REQ-NFR-019, REQ-NFR-023]
---

# 0200: Reports without noise

- Decision status: Proposed
- Date: 2026-12-28
- Builds on: [ADR 0063](0063-automatic-recovery-without-an-admin.md), [ADR 0147](0147-drift-alert-needs-expected-events.md), [ADR 0197](0197-ingestion-windows-that-finish.md)

## Context

Two signals on staging pointed at problems that were not there, and each made a staging day count as not clean (phase 2 exit).

- **Old pages.** An arXiv page that was still dead-lettered after two replays was listed as a failure in every later daily processing run. Pages of the runs of 2026-12-13, 12-16, and 12-24 closed each run since 2026-12-14 as `partial`, although later ingestion runs had taken over their window. A replay of such a page also reopened a finished run.
- **Chance.** Between 2026-12-12 and 12-26 eight rates passed the drift band. `extraction.customer_quote_no_overlap` did so four times, with 6 or 7 events where about 4 were expected. `extraction.repair_rate` did so once upwards (32 against 21) and three times downwards, which is an improvement. The floor of ADR 0147 keeps out rates of less than 5 events, but a count that small still moves by half from day to day by chance.

## Decision

1. A dead-lettered page of an ingestion run is neither replayed automatically nor listed in the processing run once a later run of the same source has started. The later run continues the window (REQ-DATA-009 AC4). The `dead-letter` alert is still sent when the page fails, the row stays in `queue_message_log`, and a person can still replay it.
2. A rate alerts only when the day's events also lie at least `monitor.min_deviations` (3) standard deviations from the events the median predicts. The standard deviation is the square root of the expected count.

## Consequences

- On the stored rates of 2026-12-12 to 12-26 the second rule leaves one of the eight alerts: the fall of `extraction.repair_rate` on 2026-12-20, from 21 expected repairs to 5.
- At an expected count of 4, a day needs 10 events to alert; at 21, it needs 35. A smaller lasting change moves the median and is visible in the report, but raises no alert.
- Days that already closed `partial` stay as they are.
