---
title: "0181: WP4 round two on the second prompts; Competition is one entry short"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-17
related: [REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013, REQ-TEST-005, REQ-NFR-011]
---

# 0181: WP4 round two on the second prompts; Competition is one entry short

- Decision status: Proposed
- Date: 2026-12-17
- Changes: the prompts `market-analysis@2` and `competition@2`; the prompt versions of `model.market_analysis` and `model.competition` in [defaults](../architecture/defaults.md) and the pipeline configuration; the Rules of [Market Analysis](../agents/market-analysis.md) and [Competition](../agents/competition.md)
- Builds on: [ADR 0130](0130-market-golden-set-blind-cross-check.md), [ADR 0180](0180-wp4-round-selects-the-market-analysis-model.md)

## Context

Round one ([ADR 0180](0180-wp4-round-selects-the-market-analysis-model.md)) chose DeepSeek for Market Analysis and left Competition open. It found two failure patterns that the prompts could address:

- Both candidates sometimes gave the SAM in millions, because `market-analysis@1` did not name the unit of `Amount`.
- Both candidates marked competitors `Verified` on results that did not name them, although `competition@1` forbade it.

The second prompts change only that:

- **`market-analysis@2`** adds one sentence: "Amount is in whole currency units, never in thousands or millions: EUR 25 million is 25000000, not 25."
- **`competition@2`** adds two things:
  - A check before `Verified`: the cited result's title or snippet must contain the name, or its address must be the competitor's own site. A list article supports only the competitors its title or snippet names.
  - The name as the result writes it, without a qualifier in parentheses.

Round two ran both agents on these prompts, with both candidates, three runs, through `roi-evals` ([results](../test/wp4-benchmark-round-two-results.md)).

| Step | Candidate | Round one | Round two |
|---|---|---|---|
| Market Analysis | `gemma-4-26b-a4b-it`, thinking off | 27.3 / 24.2 / 24.2 % | 39.4 / 48.5 / 42.4 % |
| Market Analysis | `deepseek-v4.1-flash-1017` | 84.8 / 81.8 / 72.7 % | 84.8 / 84.8 / 72.7 % |
| Competition | `gemma-4-26b-a4b-it`, thinking off | 57.6 / 57.6 / 51.5 % | 75.8 / 81.8 / 69.7 % |
| Competition | `deepseek-v4.1-flash-1017` | 36.4 / 39.4 / 45.5 % | 69.7 / 66.7 / 66.7 % |

- **Market Analysis.** No answer gives the SAM in millions any more. DeepSeek still passes every run.
- **Competition.**
  - Unsupported `Verified` claims fall by about two thirds for both candidates.
  - Gemma's third run is one entry short: 23 of 33. One of its misses is an answer that broke the contract after three attempts, on an entry it passed in the other two runs.
  - Four entries fail for both candidates in every run, mostly on the same answer:
    - 002 and 005: Saturation 3 against `[1, 2]`.
    - 016: Fraud.net is not listed.
    - 035: Datacreds is not listed.

    The owner kept these labels in ADR 0130, after a blind labeler had also scored 005 higher. That labeler was one model; the round adds two candidates, three runs each.

## Decision

Proposed for the owner, who accepts it by merging the pull request:

1. **`market-analysis@2` replaces `market-analysis@1`.** Market Analysis stays on DeepSeek, chosen in ADR 0180; the round shows that the choice holds on the new prompt.
2. **`competition@2` replaces `competition@1`.** Both candidates are better on it. Competition stays open (decision rule 5 of the [model benchmark plan](../test/model-benchmark-plan.md)): no candidate meets the threshold in every run. Its provisional model stays DeepSeek in this pull request.
3. **Three questions for the owner** decide the next Competition round:
   - **Label review** of the four entries above, under [ADR 0072](0072-one-owner-reviews-the-golden-sets-with-agents.md): should 002 and 005 allow Saturation 3, and should Fraud.net (016) and Datacreds (035) stay required? The owner's earlier answer stands until changed. A change counts only if the owner would make it without the round, so that the threshold is not met by moving labels.
   - **Provisional model.** On `competition@2`, Gemma scores higher than DeepSeek in every run and costs about a tenth as much. Should it replace DeepSeek as the provisional model until the step is decided?
   - **Next round.** A Competition-only round on the answered labels, with both candidates, as in this ADR. If the labels stay and no candidate passes, `competition@3` would target the required competitors that both candidates leave out: a vendor whose own article lists others, and a current alternative.

## Consequences

- OQ-036 stays as in ADR 0180: answered for Market Analysis, open for Competition and the Startup Generator.
- The WP4 row of the [phase 3 exit evidence](../phase-3/exit-evidence.md) stays open.
- The candidate pipeline runs both new prompts as soon as this is merged. Every model call records its prompt version in `model_call`, so the calls of each version can be told apart.
- Round two cost EUR 1.18 (477 calls, USD 1.3247 in the gateway logs). With round one, WP4 has cost EUR 2.33 of the EUR 8 the owner approved for the two rounds.
