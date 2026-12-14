# Calibration sets

A calibration set is the owner's blind ranking of at least 60 scored opportunities (REQ-SCORE-006, [ADR 0152](../../../../docs/kt/decisions/0152-score-calibration-method.md)). The owner ranks without seeing any score, band, category value, or readiness label (ADR 0072).

One file per set, named after its `SetId`:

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

Rank 1 is the opportunity the owner would pursue first. Equal ranks are allowed. `calibrationReport` in `packages/scoring` checks a set against the scores of one score model version and gives Spearman's rho, its 95 % interval, and the band distribution.

No set exists yet: staging has no scored opportunity.
