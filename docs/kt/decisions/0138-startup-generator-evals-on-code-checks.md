---
title: "0138: Startup Generator evals on code checks, with a report-only judge"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-05
related: [REQ-AGENT-005, REQ-AGENT-015, REQ-TEST-005]
---

# 0138: Startup Generator evals on code checks, with a report-only judge

- Decision status: Accepted
- Date: 2026-12-05
- Answers: OQ-020 for the Startup Generator, until its judge is calibrated
- Changes: the prompt `startup-generator@1`; the golden set, rubric, and README in `agents/startup/evals`; the eval runner and the benchmark step `startup-generator`; the `startup()` pass of `scripts/check-golden-sets.py`. No threshold or contract changes.

## Context

WP5 of the [phase 3 build plan](../phase-3/build-plan.md) needs the Startup Generator to meet its threshold (0.70 ± 0.05, tier 3). The [golden-set tiers](../test/golden-sets.md) say that tier 3 is free text graded by a model judge with a rubric, and REQ-AGENT-015 AC5 asks for a rubric for the kill question and the stop criterion.

A judge has not been calibrated for any agent yet. The Problem Discovery fact judge stayed below 90 % agreement with the owner in three calibrations ([ADR 0110](0110-fact-judge-round-three-not-calibrated.md)), and Problem Discovery is decided on code checks ([ADR 0111](0111-problem-discovery-settled-on-the-code-checks.md)).

The agent reads the outputs of five earlier agents. The golden sets of those agents hold labels, not full outputs. The gap and the differentiation of Competition and the constraints of Relevance are in no label.

## Options considered

1. **Code checks decide, and the judge reports.** Chosen by the owner on 2026-12-05.
2. **The judge decides from the start.** Not chosen: no judge has met the 90 % agreement yet, so its verdicts would make the eval depend on an untested grader.
3. **Code checks only, no judge.** Not chosen: REQ-AGENT-015 AC5 asks for a judged rubric, and the judge's reports are the material for its calibration.

For the inputs, the owner chose to build them from the existing labels of the 33 shared candidates (as the market sets do), with a `handoff` block per entry for what no label holds, over recording live outputs of the earlier agents.

## Decision

- **Frozen input.** Each of the 33 entries (001 to 035 without 004 and 020) references the analysis and market entries of the same number. The eval builds one input from their labels and the entry's `handoff`, as `agents/startup/evals/README.md` describes, so every model answers the same input.
- **Code checks decide.** An entry passes when:
  - the output passes the contract after repair;
  - `OpportunityType` and `BusinessModel` are among the allowed values;
  - the price is in EUR and above zero;
  - `TargetCustomer`, `USP`, and `KeyRisks` or `NextSteps` name one of their expected terms, matched as whole words as in the Competition eval;
  - when the candidate names a why-now trigger, the WhyNow brief entry names one of `whyNowTerms` (REQ-AGENT-015 AC3);
  - no brief sentence states that an element was validated, proven, or confirmed outside a question, a condition, or a negation (REQ-AGENT-015 AC2).
- **The judge reports.** `claude-haiku-5-5` grades seven criteria of `agents/startup/evals/startup-generator.rubric.md` (`sg-brief@1`): the value proposition, the next steps, and the kill question and stop criterion of each brief entry. Its calls share the round's budget, through the Anthropic route of the gateway, like the fact judge ([ADR 0094](0094-judge-calls-paid-through-unified-billing.md)). Its verdicts and errors are listed per entry and do not decide (`STARTUP_JUDGE_GATE = false`).
- **When the judge may decide.** After the owner grades the same criteria on at least 20 outputs and the judge agrees on at least 90 % of them. That is a new ADR.
- **Labels.** Claude drafted the handoff and every term list on 2026-12-05. They count as labels only after the owner's review ([ADR 0072](0072-one-owner-reviews-the-golden-sets-with-agents.md)). An output built from each entry's own labels passes every entry, which shows that the labels and the checks agree.
- **Benchmark.** The step `startup-generator` runs the same two candidates as the analysis round: Gemma with thinking off and DeepSeek. The round that picks the model (OQ-036) follows the label review.

## Consequences

- REQ-AGENT-005 and REQ-AGENT-015 move to in-progress. Their eval criteria are met when a model passes the threshold in the `evals` environment.
- The code checks test that the concept names the right customer, gap, constraints, and trigger, and that the brief makes no claim of validation. They do not test whether a kill question would show its element false; until the judge is calibrated, that rests on the prompt and on the owner's reading of the reports.
- A term list that is too narrow fails good outputs. The owner's review of the labels and the first benchmark round show whether the lists need widening; a change to a list after the round is recorded with its reason, as for the other sets.
