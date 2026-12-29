---
title: "0142: Daily extraction limit of 400 from the measured cost, and a triage pass rate that does not follow it"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-PROC-005, REQ-NFR-005, REQ-NFR-010, REQ-NFR-023]
---

# 0142: Daily extraction limit of 400 from the measured cost, and a triage pass rate that does not follow it

- Decision status: Accepted
- Date: 2026-12-06
- Builds on: [ADR 0059](0059-phase-2-budget-by-cost-component.md), [ADR 0113](0113-phase-2-budget-from-benchmark-and-measured-cost.md), [ADR 0115](0115-quality-section-as-built.md), [ADR 0118](0118-load-test-on-a-virtual-clock.md)

## Context

`ingestion.daily_extraction_limit` was 100, provisional until the volume was measured ([ingestion scope](../data-sources/ingestion-scope.md)). The staging days since 2026-11-28 have measured it:

- About 2,600 to 3,300 publications are triaged a day, and about 11 % pass the score cut, so about 300 to 400 a day wait for admission.
- With 100 admitted a day, the pool of publications waiting for admission grew from 480 to 2,209 between 2026-11-29 and 2026-12-05. Most passing publications leave the pool after `triage.admission_pool_days` as `daily-limit`, unextracted.
- The cost measured from 2026-11-29 to 2026-12-05 (`model_call`) is EUR 1.6524 for 23,094 triaged publications (about EUR 0.0000716 each), EUR 1.936 for 696 extracted publications (about EUR 0.00278 each), and EUR 0.6896 for the embeddings (about EUR 0.00003 a publication). The measured staging budget at a limit of 100 was about EUR 1.12 a day. The day spent EUR 0.38 to 0.43, and EUR 1.09 on 2026-12-05, when the 100 extractions of 2026-12-04 were re-driven.

The quality section also reports `triage.accept_rate`, the share of a run's model decisions with `accepted = 1`. The admission sets `accepted` under the daily limit (ADR 0055), so that rate measures the limit and the admission's timing, not the triage model. It would move with any new limit and raise a drift alert that says nothing about triage.

## Options considered

1. **400 a day**, about one day's passing publications. The owner chose it on 2026-12-06.
2. **Keep 100** and let the pool expire. Most publications that pass triage are never extracted.
3. **No limit.** The budget formula of ADR 0059 needs a limit, and the extraction volume would follow the ingestion volume unchecked.

For the metric:

1. **Rename the rate to `triage.pass_rate`** and count the decisions that passed the score cut: every model decision whose reason is not `low-score`, whatever the admission did with it later. A new name starts its own baseline instead of being compared with the old values.
2. **Keep `triage.accept_rate` with the new meaning.** Its 14-day baseline would mix both meanings and drift for two weeks.

## Decision

- `ingestion.daily_extraction_limit` is 400.
- `model.extraction_requests_per_minute` is 18, below the model's limit of 20. The load test of ADR 0118 at 400 admitted publications, paced at exactly 20 a minute, re-drove 7 extractions whose attempts all met a 429. At 18 and at 15, all 400 were extracted with no 429, done about 26 minutes after the 11:00 admission. The load test now checks that the paced extractions meet no 429. This is the step ADR 0118 named: the key is lowered when 429s cause re-drives.
- The quality section reports `triage.pass_rate` instead of `triage.accept_rate`. Admissions are in the run counts (`Admitted`, `DeferredDailyLimit`), not in a quality rate.

## Consequences

- The ADR 0059 budget follows the limit. With the measured costs, staging is about EUR 2.37 a day: (4,634 × 0.0000716 + 400 × 0.00278 + 4,634 × 0.00003) × 1.5. A day of about 3,000 triaged and 400 extracted publications spends about EUR 1.4. Before seven measured days, the estimate is EUR 2.87 in staging and production and EUR 2.18 in local and preview.
- Up to 400 extract messages are sent per admission, 3.3 seconds apart. The queueing reads the admitted decisions by index (ADR 0141), so it does not grow with the pool.
- Stored `triage.accept_rate` values stay in `quality_metric` as history. `triage.pass_rate` has no baseline on its first day and cannot alert then (ADR 0115).
- The limit stays configuration: a change is a reviewed pull request with the measured cost behind it.

## Later changes

- 2026-12-29: [ADR 0203](0203-staging-extracts-50-a-day.md) sets the limit to 50 in staging. 400 stays the default.
