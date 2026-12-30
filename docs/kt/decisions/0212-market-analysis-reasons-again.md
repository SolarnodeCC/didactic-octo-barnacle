---
title: "0212: Market Analysis reasons again"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-AGENT-003, REQ-NFR-005, REQ-NFR-006]
---

# 0212: Market Analysis reasons again

- Decision status: Accepted
- Date: 2026-12-30
- Changes: `model.market_analysis`, for which it reverses [ADR 0205](0205-no-reasoning-for-relevance-and-market-analysis.md)

## Context

ADR 0205 turned reasoning off for Relevance and Market Analysis, on a higher golden-set score, and asked to compare staging before and after. The first round without reasoning ran on 2026-12-30.

## Measurement

Market Analysis in staging, 20 candidates a day. TAM is the high end of the range:

| Day | Reasoning | Median TAM, EUR million | TAM with a source | Growth with a source |
|---|---|---|---|---|
| 2026-12-27 | default | 193 | 17 | 17 |
| 2026-12-28 | default | 448 | 18 | 20 |
| 2026-12-29 | default | 267 | 17 | 19 |
| 2026-12-30 | off | 1,905 | 10 | 15 |

The candidates differ from day to day, but the answers of 2026-12-30 also contradict their own assumptions:

- USD 1.14 billion "converted at 1.1 USD/EUR" is given as EUR 1.86 billion instead of about 1.04 billion.
- USD 213.7 million, converted and "narrowed to EU at 25-33%", is given as EUR 194 to 374 million instead of about 49 to 64 million.

The golden set scored the step higher without reasoning (88.2 against 79.6 %), so it does not catch this error. No answer was refused.

Relevance had no refused answers either, and its cost fell from EUR 0.041 to EUR 0.008 a day.

## Decision

- Market Analysis runs at the default reasoning of its model again.
- Relevance keeps running without reasoning.

## Consequences

- About EUR 2 a month of the saving of ADR 0205 is gone.
- The market figures of the 20 candidates of 2026-12-30 are unreliable. They are not run again by this change.
- Do not lower the reasoning of this step again on the golden-set score alone: first add a check that the figures follow from the stated source and shares.

## Later changes

- 2026-12-30: [ADR 0213](0213-market-evals-check-the-arithmetic.md) adds the check to the eval.
