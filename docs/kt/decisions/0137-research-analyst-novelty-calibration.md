---
title: "0137: Research Analyst Novelty calibration (research-analyst@3)"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-05
related: [REQ-AGENT-001, REQ-TEST-005]
---

# 0137: Research Analyst Novelty calibration (`research-analyst@3`)

- Decision status: Accepted
- Date: 2026-12-05
- Answers: OQ-036 for Research Analyst; ends the provisional status of [ADR 0107](0107-analysis-round-six-research-analyst-provisional.md)
- Changes: the prompt `research-analyst@3`; the Rules of the [Research Analyst Agent](../agents/research-analyst.md); `model.research_analyst` in [defaults](../architecture/defaults.md). No label, threshold, or requirement changes.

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

The rule was applied as fixed. The eval ran on 2026-12-05 as `bench-2026-12-05T09-17-26-456Z`: DeepSeek on `research-analyst@3`, 33 entries, three runs, through `roi-evals`, for EUR 0.245.

| Prompt | Pass rate per run | Mean | Lowest run | Every run at 0.70 | Stability | p50 latency |
|---|---|---|---|---|---|---|
| `research-analyst@2` | 69.7 / 72.7 / 72.7 % | 71.7 % | 69.7 % | no | 75.8 % | 11.9 s |
| `research-analyst@3` | 81.8 / 90.9 / 78.8 % | 83.8 % | 78.8 % | yes | 81.8 % | 15.3 s |

`@3` is adopted.

- **Novelty failures fell from 27 to 10.** None of the entries that scored above the range under `@2` (009, 017, 018, 023, 025, 027) fails Novelty under `@3`.
- **Some entries are now scored too low.** 001 (45 against [50, 80]) and 031 (32 to 35 against [40, 70]) fail Novelty in every run. 021 (35 to 38 against [40, 70]) fails in every run, against one run under `@2`. 005 fails once.
  - These three are where the combination rule pulls a score below a range that starts at 40 or 50.
  - They are watched in the live review; they are not a reason to change the labels.
- **Maturity fails 6 times, against 4 under `@2`.** The failures are on boundary entries (007, 008, 017, 029, 035). Industries fail once (001).

## Consequences

- Research Analyst meets the WP3 exit on DeepSeek. `model.research_analyst` is no longer provisional.
- The rules are tuned on the same golden set that scores them. This is accepted because they are general, not tied to an entry, and were written before the run. The review on live output that ADR 0107 asks for stays.
