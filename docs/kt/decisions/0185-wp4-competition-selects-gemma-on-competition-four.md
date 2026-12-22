---
title: "0185: Competition selects Gemma on competition@4"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-AGENT-004, REQ-AGENT-013, REQ-TEST-005, REQ-NFR-011]
---

# 0185: Competition selects Gemma on competition@4

- Decision status: Accepted by the owner on 2026-12-22
- Date: 2026-12-17
- Answers: OQ-036 for Competition
- Changes:
  - the prompts `competition@3` and `competition@4`;
  - `model.competition` in [defaults](../architecture/defaults.md) and the pipeline configuration;
  - the Rules of [Competition](../agents/competition.md);
  - the row of OQ-036 in [open questions](../open-questions.md).
- Builds on: [ADR 0130](0130-market-golden-set-blind-cross-check.md), [ADR 0183](0183-wp4-round-selects-the-market-analysis-model.md), [ADR 0184](0184-wp4-round-two-on-the-second-prompts.md)

## Context

After round two the owner kept the four Competition labels of ADR 0130 and made Gemma Competition's provisional model ([ADR 0184](0184-wp4-round-two-on-the-second-prompts.md)). Gemma had passed two runs on `competition@2` and was one entry short in the third. A diagnostic run on `competition@2` showed three causes on the entries that both candidates missed ([results](../test/wp4-competition-rounds-three-and-four-results.md)):

- The current alternative was left out when it was not software.
- The vendor whose own site a result is on was not listed.
- Regulators and service firms were counted as direct competitors, which raised Saturation.

Each new prompt addressed what the previous one left:

- **`competition@3`** adds four rules:
  - List the vendor whose own site a result comes from.
  - Keep the current alternative even when it is a framework, a standard, a method, or a manual process.
  - With more than ten candidates, keep product vendors before service firms and regulators.
  - Score Saturation on the established products that solve this specific problem.
- **`competition@4`** repeats the `Verified` rule for the current alternative. On `competition@3` Gemma had marked the alternative `Verified` without a `Source`, which the contract refuses.

| Prompt | Candidate | Pass rate per run | Bar 0.70 | p50 latency | Cost per item |
|---|---|---|---|---|---|
| `competition@2` | `gemma-4-26b-a4b-it`, thinking off | 75.8 / 81.8 / 69.7 % | fails | 16.2 s | EUR 0.00048 |
| `competition@2` | `deepseek-v4.1-flash-1017` | 69.7 / 66.7 / 66.7 % | fails | 23.5 s | EUR 0.00499 |
| `competition@3` | `gemma-4-26b-a4b-it`, thinking off | 72.7 / 72.7 / 72.7 % | passes, with 1 to 3 contract failures per run | | EUR 0.00060 |
| `competition@3` | `deepseek-v4.1-flash-1017` | 57.6 % (one run) | fails | | EUR 0.00614 |
| `competition@4` | `gemma-4-26b-a4b-it`, thinking off | 75.8 / 84.8 / 81.8 % | passes | 15.4 s | EUR 0.00047 |

## Decision

Proposed for the owner, who accepts it by merging the pull request:

1. **Competition: `@cf/google/gemma-4-26b-a4b-it` with thinking off, chosen.**
   - Prompts `search-queries@1` and `competition@4`, `json-schema` output.
   - Gemma meets the threshold in every run with no contract failure, and it is the cheapest candidate (decision rule 2 of the [model benchmark plan](../test/model-benchmark-plan.md)).
   - DeepSeek met the threshold on none of the three earlier prompts and did worse on `competition@3` than on `competition@2`. It was not run on `competition@4`, so it cannot be shown to be "clearly better", which rule 2 needs to justify its tenfold cost.
2. **`competition@4` replaces `competition@2`.** `competition@3` was never configured on its own; the version history stays in the prompt file.
3. **The four kept labels stay.** Gemma still misses them in every run, as it misses 006. Every run passes with them in the set.

## Consequences

- **OQ-036** is answered for triage, extraction, Research Analyst, Problem Discovery, Relevance, Market Analysis, and Competition. It stays open for the Startup Generator (WP5).
- **WP4 exit.** Both agents of WP4 meet their thresholds in benchmark rounds. The WP4 row of the [phase 3 exit evidence](../phase-3/exit-evidence.md) is met once this ADR is accepted and the eval job of the pull request passes in `evals`. That job first needs R2 read on `roi-search-fixtures-staging` for the token of that environment (ADR 0179).
- **Risk of fitting the set.** Four prompt versions were measured on the same 33 entries. Each change states a general rule, not an entry, but the set is no longer unseen.
  - The daily judge sample of [ADR 0081](0081-workers-ai-judge-for-a-daily-sample-of-live-output.md) and the eval job on prompt changes ([ADR 0143](0143-eval-job-on-pull-requests.md)) show whether the pass rate holds on live output.
  - A fall below the threshold there reopens the choice.
- **Latency.** Competition takes about 15 seconds per candidate at p50, with a p95 of 77 seconds. It runs in the per-candidate Workflow, not in a user request.
- **Cost.** Rounds three and four and the diagnosis cost EUR 0.37 (USD 0.4092 in the gateway logs, by benchmark ID). WP4 has cost EUR 2.70 in all, of the EUR 8 the owner approved.
