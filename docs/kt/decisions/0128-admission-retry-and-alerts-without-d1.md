---
title: "0128: Same-day admission retry and alerts without D1"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-02
related: [REQ-PROC-005, REQ-NFR-019, REQ-PROC-010]
---

# 0128: Same-day admission retry and alerts without D1

- Decision status: Accepted
- Date: 2026-12-02
- Builds on: [ADR 0127](0127-admission-cron-step-isolation.md), [ADR 0055](0055-daily-admission-and-budget-stop.md)

## Context

At 11:00:24 UTC on 2026-12-02, staging D1 answered every query with `D1_ERROR: internal error` for about 17 seconds. The step isolation of ADR 0127 worked: every step of the admission cron was logged as failed. But nothing retried the admission on the same day, so the day admitted nobody. No alert reached anyone either: the alert sink reads its dedupe table `alert_state` in the same D1 before it sends, so every alert failed with it.

## Options considered

1. **Retry inside the 11:00 handler** with a delay. A Worker cron has limited wall time, and an outage of minutes would outlast it.
2. **Retry from the `*/30` recovery cron** while the day has no `admission_day` row.
3. **A second fixed admission cron** later in the day. That adds a schedule, and it would not help if the outage lasted past it.

## Decision

Option 2, and alerts that do not depend on D1.

- From 11:15 UTC, so never in parallel with the 11:00 trigger, each recovery trigger checks for an `admission_day` row for the day. If there is none and triage is configured, it runs the admission and queues the admitted extractions. The row is written by a completed admission, so the retries stop once one succeeds. A failed retry is logged as `cron.step_failed` and alerted with the source `admission:retry`; the 24-hour dedupe keeps that to one issue.
- Only the admission is retried. The report of the previous run, the retraction sweep, and the re-drives catch up on the next day: the report picks up every closed run without a report, and the sweep and re-drives work from stored state.
- When the alert sink cannot read `alert_state`, it sends the alert as a first alert by issue and email and stores nothing (`alert.sent_without_state`).

## Consequences

- A D1 outage around 11:00 delays the admission by at most one recovery interval after it ends, instead of a day.
- During a D1 outage each alert can open its own issue, because there is no dedupe state. A few duplicate issues are better than an outage nobody hears of.
- A publication retracted since the last sweep can be admitted by a retry before the next day's sweep hides its output, as with ADR 0127.
