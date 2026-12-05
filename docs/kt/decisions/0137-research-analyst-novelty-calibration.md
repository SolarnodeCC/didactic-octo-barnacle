---
title: "0137: Research Analyst Novelty calibration (research-analyst@3)"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-05
related: [REQ-AGENT-001, REQ-TEST-005]
---

# 0137: Research Analyst Novelty calibration (`research-analyst@3`)

- Decision status: Proposed
- Date: 2026-12-05
- Changes: the prompt `research-analyst@3`; the Rules of the [Research Analyst Agent](../agents/research-analyst.md). No label, threshold, or requirement changes.

## Context

The first WP3 eval in `evals` ([results](../test/analysis-evals-wp3-results.md)) ran DeepSeek on `research-analyst@2` and scored 69.7 / 72.7 / 72.7 %. A run passes at 0.70, so run 1 is one entry short. Of the 27 Novelty failures, 24 are scores above the range, the same pattern as round six ([ADR 0107](0107-analysis-round-six-research-analyst-provisional.md)).

The rationales on the failing entries show two habits:

- **Combining known parts is read as a new method.**
  - 009: a rule engine with LLM symptom extraction, 68 against [20, 50].
  - 018: a governance operating model, 60 against [20, 50].
  - 023: an agentic supply-chain framework, 62 against [30, 60].
  - 017: an AML serving pipeline, 76 against [40, 70].
- **A gap in the related list is read as novelty, and operational results raise the score.**
  - 025: "No related publication directly addresses…", then 23 A/B tests and 6 % more profit; 65 against [20, 50].
  - 027: the neighbours are unrelated; 68 against [30, 60].

## Options considered

1. **A new prompt version with general Novelty rules.** Chosen by the owner on 2026-12-05.
2. **Review the Novelty ranges of the entries again.** Not chosen: ADR 0107 declined a second review, because it would come close to tuning the labels to the model.

## Decision

`research-analyst@3` keeps the four Novelty bands and adds three rules:

1. **Judge Novelty by what is new in the method or the finding, not by a gap in the related publications.** That none of them reports the same combination, domain, scale, or deployment does not by itself make the work new. With few or unrelated related publications, the agent judges from the abstract and says so.
2. **A system, pipeline, or framework that combines known methods or components is incremental (20-49),** even when the combination is new. It goes in the upper half of that band when the combination is non-trivial. 50-79 needs a new technique among its parts, or a finding not known before.
3. **Deployment, scale, latency, A/B gains, and other operational results bear on Maturity, not on Novelty.**

The rule for adopting it was fixed before the run:

- If every run of three reaches 0.70, `@3` is adopted, and Research Analyst meets the WP3 exit on DeepSeek.
- If not, `@3` stays only when both its mean and its lowest run beat `@2`, and the owner decides. Otherwise `@2` is restored and `@3` is recorded as tried. A version number is not reused.

## Results

Pending the run of 2026-12-05.

## Consequences

- The rules are tuned on the same golden set that scores them. This is accepted because they are general, not tied to an entry, and were written before the run. The review on live output that ADR 0107 asks for stays.
