---
title: "0196: Staging starts up to 20 candidate runs a day, before the phase 2 exit"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-PROC-007, REQ-AGENT-007, REQ-AGENT-016, REQ-NFR-005, REQ-NFR-010, REQ-ADM-002]
---

# 0196: Staging starts up to 20 candidate runs a day, before the phase 2 exit

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-24
- Builds on: [ADR 0059](0059-phase-2-budget-by-cost-component.md), [ADR 0113](0113-phase-2-budget-from-benchmark-and-measured-cost.md), [ADR 0117](0117-thin-slice-runs-in-process.md), [ADR 0118](0118-load-test-on-a-virtual-clock.md), [ADR 0134](0134-real-candidate-steps.md), [ADR 0136](0136-candidate-redrive.md), [ADR 0166](0166-admin-rerun-of-a-candidate.md)

## Context

The product site at `staging.wispel.cc` shows no opportunities. On 2026-12-24 the staging database held 201,129 publications and 7,033 candidates, and no pipeline run, opportunity, or score. The real agents and the scoring engine are built, but staging bound no candidate Workflow, and nothing sent `candidate.run` after extraction. The [phase 3 design](../phase-3/design.md#rollout) placed both after the phase 2 exit, which is still open.

The dashboard, the score review, the score calibration (at least 60 complete opportunities, ADR 0152), and the measured cost per opportunity all wait for these runs.

## Options considered

1. **Start now with a small daily limit.** The open phase 2 items do not block a candidate run technically. The owner chose this on 2026-12-24, at 20 a day.
2. **Wait for the phase 2 exit.** Nothing to judge in the product until then.
3. **Run every candidate.** Up to about 0.063 US dollars each, so about USD 440 for the 7,033 stored ones, before any output has been reviewed.

## Decision

- **Binding.** Staging binds the Workflow `roi-candidate-staging` as `CANDIDATE_WORKFLOW` in the pipeline Worker, and in the data API Worker across scripts, so an admin rerun works (REQ-ADM-002). Production stays without it until the phase 3 exit.
- **Daily start.** The admission cron ends with the step `queue-candidates`. It sends `candidate.run` for at most `candidate.daily_runs` candidates without a pipeline run. The Worker variable `CANDIDATE_DAILY_RUNS` sets it: 20 in staging, 0 where unset. Runs already started that day count. Re-drives keep their own cap (ADR 0136), and admin reruns are not counted.
- **Order.** The highest triage score first, then the newest candidate. Stored candidates compete with new ones, so the first days take the best of the backlog.
- **Search key.** While `SEARCH_PROVIDER_API_KEY` is missing nothing is queued, because Market Analysis and Competition would fail after the earlier agents were paid for. `Staging deploy` uploads the key from the GitHub environment `staging` and warns when it is not set.
- **Pace.** Runs start one a minute (`candidate.runs_per_minute`), after the day's paced extractions. Both use DeepSeek, whose limit is 20 requests a minute, and the extractions already use 18 (ADR 0142).
- **Budget.** The ADR 0059 formula gets a fourth part, daily candidate runs × the cost of a run. The estimate is USD 0.063: six basic searches at USD 0.008 (at most three queries for each of the two search agents, ADR 0129) and about USD 0.015 for the model calls in the benchmarks. The measured cost over all pipeline calls and searches per candidate replaces it, as for the other steps (ADR 0113).

## Consequences

- At 20 runs a day the candidate runs cost about EUR 1.13 a day by the estimate, and add EUR 1.69 to the daily budget with the 1.5 margin. The estimated staging budget becomes EUR 4.56. Environments without candidate runs keep their budget.
- The day's budget is stored on its first use, so the day of the deploy keeps the old limit. A run that meets a spent budget waits for a later day (REQ-AGENT-016 AC2).
- Opportunities appear from about 11:30 UTC, half an hour after the admission cron, on the first day with the deploy and the key. A rate of 20 a day gives the 60 opportunities of the calibration set in three days when every run completes.
- About 350 new candidates arrive a day, so most candidates are never run at this limit. Raising it is a reviewed change of `CANDIDATE_DAILY_RUNS`, with the measured cost behind it.
- When the whole admission cron fails, that day starts no candidate runs; the admission retry of ADR 0128 does not queue them.
- The phase 2 and phase 3 exits do not change. This only moves the rollout step forward.
