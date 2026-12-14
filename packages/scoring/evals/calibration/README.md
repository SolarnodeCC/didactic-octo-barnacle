# Calibration sets

A calibration set is the owner's blind ranking of at least 60 scored opportunities (REQ-SCORE-006, [ADR 0152](../../../../docs/kt/decisions/0152-score-calibration-method.md)). The owner ranks without seeing any score, band, category value, or readiness label (ADR 0072).

## Making a set

1. Open the review tool at `/calibration` and draw a set. The page shows each opportunity's extraction and publication, never its score.
2. Order the set, best first, and tie opportunities you cannot tell apart. Every change is saved.
3. Finish the ranking. The order is locked, and the page shows the report.
4. Download the set file and the score file, and add both here in a pull request: `cal-<id>.json` and `cal-<id>.scores.json`.

## Set file

```json
{
  "SetId": "cal-2027-01",
  "RankedBy": "@SolarnodeCC",
  "RankedOn": "2027-01-15",
  "Blind": true,
  "Entries": [
    { "OpportunityId": "opp_...", "Rank": 1 },
    { "OpportunityId": "opp_...", "Rank": 2 }
  ]
}
```

Rank 1 is the opportunity the owner would pursue first. Equal ranks are allowed.

## Report

From the repository root, after `pnpm build`:

```bash
pnpm --filter @roi/scoring calibrate -- --set "$PWD/packages/scoring/evals/calibration/cal-<id>.json" --scores "$PWD/packages/scoring/evals/calibration/cal-<id>.scores.json" --model v1
```

The command prints Spearman's rho, its 95 % interval, and the band distribution. It exits 0 when the report passes, 1 when it does not, and 2 on wrong arguments or files.

No set exists yet: staging has no scored opportunity.
