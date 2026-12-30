---
title: "0213: The Market Analysis eval checks the arithmetic of the TAM"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-AGENT-003, REQ-TEST-004, REQ-TEST-005]
---

# 0213: The Market Analysis eval checks the arithmetic of the TAM

- Decision status: Accepted
- Date: 2026-12-30
- Builds on: [ADR 0129](0129-market-and-competition-search-in-two-steps.md) (code checks only), [ADR 0087](0087-triage-passes-on-the-decision-with-a-signal-floor.md) (a floor next to the pass rate), [ADR 0212](0212-market-analysis-reasons-again.md)

## Context

Market Analysis without reasoning gave market sizes that did not follow from its own assumptions, while the golden set scored it higher than the setting with reasoning (ADR 0212). The labels bound the SAM within two decades, and nothing looked at the TAM.

The stored answers of the rounds of 2026-12-29, 31 per run, held the error already. Answers per run whose TAM is more than 1.6 times the stated figure times the stated share:

| Setting | Plain set, three runs | Adversarial set, three runs | Unreadable per run |
|---|---|---|---|
| Default reasoning | 0, 0, 0 | 0, 0, 1 | 2 to 5 |
| Effort `low` | 0, 0, 0 | not run | 4 to 6 |
| Thinking off | 12, 12, 12 | 14, 10, 12 | 0 to 2 |

## Options considered

1. **A check per entry.** An entry with a wrong TAM fails. Rejected: the assumptions are free text, one misread answer would fail an entry, and the configured setting is already close to its threshold (71.0 % in one run, limit 70 %).
2. **A limit per run, next to the pass rate.** Chosen.
3. **The model names the figure and the shares in fields, and code computes the TAM.** The error could not occur. It needs a new prompt, a new contract, and a benchmark round; it is the better step if the cost of this agent has to go down again.

## Decision

- `checkTamArithmetic` (`agents/extraction/src/analysis/market-arithmetic.ts`) reads the largest USD figure and the first share from the assumptions before the word SAM, converts at 1.1 USD per EUR, and calls the TAM `too-high` above 1.6 times the result. An answer without a readable figure, or that says it narrowed a figure but not by how much, is `unreadable`.
- `market-analysis.threshold.json` gets `tamArithmetic`: a run fails when more than 15 % of its answers are too high (`maxTooHigh`), or when fewer than 60 % can be read (`minReadable`), so another way of writing does not switch the check off unseen.
- The pass rate, its threshold, and the labels do not change.

## Consequences

- Every stored run without reasoning fails this check and every run with reasoning passes it. The limits were chosen with these results known.
- The check finds a TAM that is too high, not one that is too low, a wrong share, or a wrong geography.
- It runs in the evals only. Live output in staging is not checked.
