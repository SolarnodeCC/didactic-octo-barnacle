---
title: "0183: The WP4 round selects the Market Analysis model; Competition stays open"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013, REQ-TEST-005, REQ-NFR-011]
---

# 0183: The WP4 round selects the Market Analysis model; Competition stays open

- Decision status: Accepted by the owner on 2026-12-22
- Date: 2026-12-17
- Answers: OQ-036 for Market Analysis; Competition stays open
- Changes: `model.market_analysis` and `model.competition` in [defaults](../architecture/defaults.md); the row of OQ-036 in [open questions](../open-questions.md); the model table of the [agents](../agents/README.md)
- Builds on: [ADR 0129](0129-market-and-competition-search-in-two-steps.md), [ADR 0134](0134-real-candidate-steps.md), [ADR 0179](0179-market-and-competition-benchmark-step.md)

## Context

The WP4 round ran on 16 and 17 December 2026 on the confirmed golden sets and the recorded searches, with the benchmark step of ADR 0179, through the AI Gateway `roi-evals` ([results](../test/wp4-benchmark-round-results.md)). The owner approved a budget of at most EUR 5 for the round. Both agents ran on DeepSeek before the round, provisionally (ADR 0134).

| Step | Candidate | Pass rate per run | Bar 0.70 | p50 latency | Cost per item |
|---|---|---|---|---|---|
| Market Analysis | `gemma-4-26b-a4b-it`, thinking off | 27.3 / 24.2 / 24.2 % | fails | 6.9 s | EUR 0.00036 |
| Market Analysis | `deepseek-v4.1-flash-1017` | 84.8 / 81.8 / 72.7 % | passes | 25.8 s | EUR 0.00478 |
| Competition | `gemma-4-26b-a4b-it`, thinking off | 57.6 / 57.6 / 51.5 % | fails | 15.7 s | EUR 0.00046 |
| Competition | `deepseek-v4.1-flash-1017` | 36.4 / 39.4 / 45.5 % | fails | 19.7 s | EUR 0.00378 |

Decision rule 1 of the [model benchmark plan](../test/model-benchmark-plan.md) qualifies only a model that meets the threshold in every run; rule 3 puts quality before price for Market Analysis and Competition; rule 5 keeps a step with no qualifying candidate open.

- **Market Analysis.** Only DeepSeek qualifies. Gemma's answers match the contract, but in 39 of 99 it gives the SAM in millions, so the SAM check fails on 23 or 24 entries per run. Nine of DeepSeek's twelve SAM misses are the same slip: `market-analysis@1` does not say that `Amount` is in whole currency units. DeepSeek's third run passes by one entry (72.7 %).
- **Competition.** Neither candidate qualifies. Both mark competitors `Verified` while citing a result whose title and snippet neither name the competitor nor come from its site, against REQ-AGENT-013 AC4 and against the rule that `competition@1` already states. DeepSeek fails that check on 16 to 18 entries per run, Gemma on 8 or 9; Gemma also fails 6 to 8 required-competitor checks per run, DeepSeek 2 or 3. About a quarter of DeepSeek's failed claims carry a qualifier in parentheses, such as "Avantas (AMN Healthcare)", which the name match does not ignore; even if those passed, neither candidate would reach 0.70.

## Decision

Proposed for the owner, who accepts it by merging the pull request:

1. **Market Analysis: `@cf/deepseek-ai/deepseek-v4.1-flash-1017` at its default reasoning, chosen.** Prompts `search-queries@1` and `market-analysis@1`, `json-schema` output. It is the only qualifying candidate, and the configuration does not change: the pipeline already runs it (ADR 0134).
2. **Competition stays open (rule 5)** and keeps DeepSeek as its provisional model, so the candidate pipeline keeps running. Its result is not yet evidence for the phase 3 exit.
3. **Next for Competition: `competition@2`, then a Competition-only round** with both candidates and the same budget. The prompt should make the `Verified` rule harder to miss, for example by asking the model to quote the words of the cited result that name the competitor, and to give the name without a qualifier in parentheses. Whether the check should also match a name without its qualifier is the owner's decision; this ADR does not change the check after the round.
4. **Next for Market Analysis: `market-analysis@2`** states that `Amount` is in whole currency units, with an example. It is a prompt change, so it goes through the eval job of pull requests (ADR 0143) and does not reopen this choice unless the run falls below the threshold.

## Consequences

- OQ-036 is answered for triage, extraction, Research Analyst, Problem Discovery, Relevance, and Market Analysis; it stays open for Competition and the Startup Generator.
- The WP4 row of the [phase 3 exit evidence](../phase-3/exit-evidence.md) stays open until Competition meets its threshold.
- Market Analysis takes about 26 seconds per candidate at p50 and costs about EUR 48 per 10,000 candidates; it runs in the per-candidate Workflow, not in a user request.
- The round cost EUR 1.15 (484 calls, USD 1.2852 in the gateway logs), including about EUR 0.21 for runs redone after two container restarts.

## Later changes

- 2026-12-29: [ADR 0205](0205-no-reasoning-for-relevance-and-market-analysis.md) turns the reasoning of this step off.
- 2026-12-30: [ADR 0212](0212-market-analysis-reasons-again.md) turns the reasoning of Market Analysis on again.
