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
- Step 2, built on 2026-12-14 at the owner's request:
  - **Ranking page.** The review tool (`apps/review`, page `/calibration`) draws a random set of complete opportunities whose current score is under the active model (60 by default), stores it in `calibration_set` and `calibration_entry` (migration 0025), and lets the owner order it with ties. While the set is open, the page and its routes show only the extraction candidate (finding, customer, why now, current alternative) and the publication; the score file and the report answer only after the owner finishes, which locks the order. One set is open at a time.
  - **Files.** A finished set downloads as the set file of `packages/scoring/evals/calibration/` (`RankedBy` is the owner, ADR 0072) and as a score file with the newest score of each opportunity per score model version.
  - **Command.** `pnpm --filter @roi/scoring calibrate -- --set <file> --scores <file>` prints the report and exits 0 when it passes and 1 when it does not, so a stored set can be checked again for each new score model version (REQ-SCORE-006 AC3). The page shows the same report.
  - **Reads.** Drawing the sample reads every opportunity once, by design; the other calibration reads use an index, except on the few calibration sets.
- The calibration run waits for at least 60 complete opportunities scored with `v1` in staging, from the candidate pipeline on real agents.
- A set with fewer than 60 scored opportunities never passes. The phase 3 golden-set run gives 33, so it can test the command but cannot calibrate.
- The calibration shows agreement with the owner, not with independent experts (OQ-044).
