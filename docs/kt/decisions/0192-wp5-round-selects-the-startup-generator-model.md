---
title: "0192: The WP5 round selects Gemma for the Startup Generator"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-22
related: [REQ-AGENT-005, REQ-AGENT-015, REQ-TEST-005, REQ-NFR-011]
---

# 0192: The WP5 round selects Gemma for the Startup Generator

- Decision status: Proposed
- Date: 2026-12-22
- Answers: OQ-036 for the Startup Generator, the last open step
- Changes:
  - `model.startup_generator` in [defaults](../architecture/defaults.md) and the pipeline configuration;
  - the row of OQ-036 in [open questions](../open-questions.md).
- Builds on: [ADR 0138](0138-startup-generator-evals-on-code-checks.md), [ADR 0187](0187-manual-benchmark-round-in-evals.md)

## Context

The Startup Generator ran on DeepSeek provisionally until a benchmark round. That round ran on 2026-12-22 on `startup-generator@1` and the 33 confirmed entries ([results](../test/wp5-benchmark-round-results.md)):

| Candidate | Pass rate per run | Threshold 0.70 | p50 latency | Cost per item |
|---|---|---|---|---|
| `gemma-4-26b-a4b-it`, thinking off | 81.8 / 84.8 / 84.8 % | met in every run | 19.4 s | EUR 0.00033 |
| `deepseek-v4.1-flash-1017` | 90.9 / 87.9 / 90.9 % | met in every run | 33.9 s | EUR 0.00644 |

Both qualify. Decision rule 2 of the [model benchmark plan](../test/model-benchmark-plan.md#decision-rules) then takes the cheapest and simplest, unless a more expensive one is clearly better on the main metric and the owner accepts the cost. Rule 3, which puts quality before price, does not name this step, and its output feeds no score category.

## Options considered

1. **Gemma with thinking off.** Chosen. It qualifies with at least 11 points to spare in every run, at about a twentieth of the cost and with a shorter latency.
2. **Keep DeepSeek.** It scored 6.1 points higher in this round, which is two entries of 33. Three facts speak against calling that clearly better:
   - DeepSeek's own mean moved by 3 points on the same day on the same input: 86.9 % in the eval job, 89.9 % in this round.
   - All but one of the failures of both candidates are the label `OpportunityType`. Gemma's extra misses come mainly from 002 and 008.
   - No candidate failed a check on the price, the customer, the constraints, or the validation brief.
3. **Wait for a calibrated judge.** The code checks do not grade the quality of the text. ADR 0138 already decided that the code checks decide until a judge is calibrated.

## Decision

Proposed for the owner, who accepts it by merging the pull request:

- **Startup Generator: `@cf/google/gemma-4-26b-a4b-it` with thinking off**, prompt `startup-generator@1`, `json-schema` output.

## Consequences

- **OQ-036** is answered for every model-backed step.
- **WP5 exit.** The agent meets its threshold in the benchmark round. The WP5 row of the [phase 3 exit evidence](../phase-3/exit-evidence.md) is met once this ADR is accepted and the eval job of the pull request passes.
- **Cost.** The step saves about EUR 0.006 per opportunity, which is small against the target of EUR 2 per complete opportunity. An owner who prefers DeepSeek for its margin can keep it at little cost; rule 2 then asks for that acceptance here.
- **Text quality is not measured.** The first live opportunities on staging need a human look at the value propositions and kill questions. If they read clearly worse than DeepSeek's, this choice is reopened.
- **A known weakness.** Gemma picks a type outside the labels on five entries in every run. A rule in the prompt that separates `saas`, `enterprise-software`, and `ai-solution` could help both candidates; it would be a new prompt version with its own eval.
- **The adversarial round of WP6** runs on configured models, so it should start after this decision.
- The round cost EUR 0.68 with its smoke run.
- The eval job of the pull request passed on 2026-12-22 with 84.8 % in each of three runs ([run](https://github.com/SolarnodeCC/didactic-octo-barnacle/actions/runs/51139378115)).
