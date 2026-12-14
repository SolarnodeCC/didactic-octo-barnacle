---
title: "0147: A drift alert needs enough expected events behind the rate"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-14
related: [REQ-NFR-023, REQ-NFR-019]
---

# 0147: A drift alert needs enough expected events behind the rate

- Decision status: Accepted
- Date: 2026-12-14
- Builds on: [ADR 0071](0071-automatic-quality-monitoring-from-run-signals.md), [ADR 0115](0115-quality-section-as-built.md)

## Context

The quality section compares each rate with its median over the previous `monitor.baseline_days` and alerts on a relative move of more than `monitor.drift_band` (0.5), on a day with at least `monitor.min_daily_items` (20) items (REQ-NFR-023 AC3). A median of 0 never alerts.

The first day the monitor could alert on staging, 2026-12-12, it raised two `quality-drift` alerts (#253, #254): `extraction.drop_rate` and `extraction.quote_drop_rate` were 0 on 355 candidates, against a median of 0.00137. That median is about one dropped candidate in 730, so it stands for 0.49 expected drops on the day, and a day with none is the most likely outcome. A relative test cannot tell such a day from a real change. The owner ruled both alerts false alarms on 2026-12-14.

The same applies to any rare rate, such as `extraction.customer_quote_no_overlap` (median about 0.011, about 4 events on 364 candidates). A rise of a rare rate to many events is still a change worth an alert.

## Options considered

1. **A floor on expected events.** A rate can drift only when it stands for at least `monitor.min_expected_events` events on the day's items, either at the day's value or at the median: `max(value, median) × items ≥ monitor.min_expected_events`.
2. **An absolute band next to the relative one.** A move must also exceed a fixed difference in rate. One value cannot suit a pass rate near 0.1 and a drop rate near 0.001.
3. **A statistical test per metric**, such as a Poisson or binomial test. It is more exact, but harder to explain in a report line and needs a significance level per metric.

## Decision

Option 1, with `monitor.min_expected_events` set to 5. When the expected count is 5, a day with none has a probability of about 0.7 %, so a drop to 0 from that level is a real signal. Below it, a rate is reported with its median and never alerts, as a median of 0 already is.

The integration test `REQ-NFR-023: AC3 a rare rate that stands for fewer than monitor.min_expected_events events does not alert, while one that rises above them does` checks both directions.

## Consequences

- With today's volumes, `extraction.drop_rate`, `extraction.quote_drop_rate`, and `triage.repair_rate` no longer alert on a quiet day. They still alert when they rise to 5 or more events on a day and more than 50 % above their median.
- The rates with many events (the triage pass rate and signals, the extraction shares) behave as before.
- The new key is in [defaults](../architecture/defaults.md#quality-monitoring-phase-2) and the [phase 2 schema](../phase-2/schema.md); REQ-NFR-023 AC3 names it.
