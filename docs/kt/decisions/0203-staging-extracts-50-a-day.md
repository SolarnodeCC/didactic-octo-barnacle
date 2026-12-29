---
title: "0203: Staging extracts 50 publications a day"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-29
related: [REQ-PROC-005, REQ-NFR-005]
---

# 0203: Staging extracts 50 publications a day

- Decision status: Accepted
- Date: 2026-12-29
- Changes: `ingestion.daily_extraction_limit` in staging ([ADR 0142](0142-daily-extraction-limit-400.md))
- Builds on: [ADR 0196](0196-daily-candidate-runs-in-staging.md), [ADR 0202](0202-staging-only.md)

## Context

Since ADR 0196 a candidate is used only when a candidate run picks it: 20 a day, the highest triage score first, then the newest. Extraction still admits 400 publications a day, which give about 350 candidates. Measured in staging on 2026-12-29:

| Triage score | Stored candidates | With a candidate run |
|---|---|---|
| 1.0 | 616 | 60 |
| 0.8 | 4,637 | 0 |
| 0.6 | 3,589 | 0 |

Between 11 and 37 publications with score 1.0 were admitted a day from 2026-12-18 to 12-29. At 20 runs a day, the candidates with a lower score are never reached. Extraction costs about EUR 0.79 a day, about EUR 24 a month, and 88 % of that is output tokens.

## Options considered

1. **Keep 400.** Pays for about 17 times the candidates that are used.
2. **50 a day in staging.** Covers every publication with score 1.0 on the measured days, with room for days without a candidate (14 to 20 % of extractions). Chosen by the owner on 2026-12-29.
3. **Raise the candidate runs instead.** 350 runs a day cost about EUR 590 a month.

## Decision

- The Worker variable `EXTRACTION_DAILY_LIMIT` sets `ingestion.daily_extraction_limit` per environment, as `CANDIDATE_DAILY_RUNS` does for the runs. Staging has `50`.
- The default stays 400, so the load test of ADR 0118 keeps testing the paced volume of ADR 0142.
- The admission still ranks by triage score, so the best publications go first.

## Consequences

- Extraction in staging falls to about EUR 3 a month at the measured cost per publication. The staging budget of ADR 0059 falls from EUR 4.56 to EUR 2.67 a day with the benchmark costs.
- A passing publication that is not admitted within `triage.admission_pool_days` leaves the pool as `daily-limit` and is not extracted later.
- Raise the limit together with `CANDIDATE_DAILY_RUNS`: 50 extractions give about 43 candidates.
- The quality rates of extraction are measured on 50 items a day of a higher mean score, so a `quality-drift` alert in the first days can come from this change.
