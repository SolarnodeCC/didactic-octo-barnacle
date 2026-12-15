---
title: "0152: Score calibration compares a blind owner ranking with one score model version"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-14
related: [REQ-SCORE-006, REQ-SCORE-007, REQ-TEST-005]
---

# 0152: Score calibration compares a blind owner ranking with one score model version

- Decision status: Proposed
- Date: 2026-12-14
- Builds on: [ADR 0072](0072-one-owner-reviews-the-golden-sets-with-agents.md), [ADR 0151](0151-scoring-engine-starts-before-the-phase-3-exit.md)

## Context

REQ-SCORE-006 asks for a calibration set of at least 60 opportunities ranked by reviewers, Spearman's rank correlation of at least 0.6 between the scores and that ranking, its 95 % confidence interval, and the band distribution with each new score model version. ADR 0072 makes the ranking the owner's own. The requirement leaves open how ties are treated, which interval is used, whether the threshold applies to the estimate or to the interval, and what "ranked by reviewers" means when the reviewer could see the scores.

On 2026-12-14 the owner asked to continue phase 4 with WP2. Staging holds no scored opportunity yet, so the calibration set itself waits for the candidate pipeline to produce at least 60 complete opportunities. The method can be fixed and tested now.

## Options considered

1. **Wait with WP2 until 60 scored opportunities exist.** The method would then be chosen while the first scores are in view.
2. **Fix the method and the set format now, before any score exists.** Chosen: the rules are set before the data that they judge.

## Decision

- **Blind ranking.** The owner ranks the set without seeing any score, band, category value, or readiness label. The set records `Blind: true`; a set without it is refused. Rank 1 is the opportunity the owner would pursue first. Equal ranks are allowed.
- **Set format.** A calibration set is a JSON file in `packages/scoring/evals/calibration/` with `SetId`, `RankedBy`, `RankedOn`, `Blind`, and `Entries` of `{ OpportunityId, Rank }`. An opportunity is ranked once; no rank is above the set size.
- **One model version per report.** The report pairs each ranked opportunity with its score under one score model version. An opportunity without a complete score under that version is listed as unscored and left out; the set must still have at least 60 scored opportunities.
- **Correlation.** Spearman's rho is the Pearson correlation of mid-ranks, so ties are exact. It is taken between the final score and the reversed rank, so that agreement is positive.
- **Interval.** The 95 % interval uses the Fisher transform with the standard error of Bonett and Wright (2000), sqrt((1 + rho² / 2) / (n − 3)).
- **Pass rule.** The report passes when at least 60 opportunities are scored and the estimate of rho is at least 0.6. The interval is reported next to it and does not decide: with 60 opportunities and rho near 0.6, the lower bound is near 0.4, so a rule on the lower bound would need a much larger set than REQ-SCORE-006 asks for. The threshold stays provisional until the owner confirms it before the first run (REQ-SCORE-006 AC2).
- **Band distribution.** The report counts the scored opportunities in each of the four bands (REQ-SCORE-006 AC3).
- **Code.** `packages/scoring` holds the method: `CalibrationSetSchema`, `spearman`, `spearmanInterval`, `bandDistribution`, and `calibrationReport`.

## Consequences

- WP2 step 1 is done when this decision is accepted: the method and the set format are tested in code.
- Step 2 needs at least 60 complete opportunities scored with `v1`, from the candidate pipeline in staging, a blind ranking page in the review tool (`apps/review`) that shows the owner each opportunity without its score, and a command that reads the scores from D1 and writes the report.
- A set with fewer than 60 scored opportunities never passes. The phase 3 golden-set run gives 33, so it can test the command but cannot calibrate.
- The calibration shows agreement with the owner, not with independent experts (OQ-044).
