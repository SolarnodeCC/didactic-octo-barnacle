---
title: Research Analyst Agent
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-AGENT-001]
---

# Research Analyst Agent

Requirement: REQ-AGENT-001. Feeds the Scientific Novelty category (see [scoring](../scoring.md)).

## Responsible for

- understanding what the publication found and how mature the result is
- judging novelty against related publications in the corpus
- naming the industries and technologies involved

Trend discovery across many publications is not part of this agent; it is part of the dashboard (REQ-DASH-003).

## Inputs

- Publication metadata: title, abstract, publication date, source, topics, citation count.
- Full text when available (REQ-DATA-006).
- The candidate opportunity from extraction (REQ-PROC-004).
- The ten nearest publications from semantic search (REQ-PROC-003): title, abstract, and date.

## Output contract

```yaml
Novelty: integer 0..100                      # evidence required
NoveltyRationale: string(max 600)
RelatedPublicationIds: list<string> (0..10)  # publications compared against
Maturity: enum [theoretical, lab-result, prototype, field-tested]
Industry: list<Industry> (1..4)              # most relevant first
Technology: list<string(max 60)> (1..5)
Confidence: number 0..1
Notes: string(max 400)?
```

## Rules

| Novelty | Meaning |
|---|---|
| 0-19 | Repeats known results; the nearest publications report the same finding. |
| 20-49 | Incremental: a known method applied to a new setting or with better numbers. |
| 50-79 | A new method or a clearly new finding for this field. |
| 80-100 | A new direction with few or no comparable publications. |

- Novelty is judged by what is new in the method or the finding, not by a gap in the related publications. That none of them reports the same combination, domain, scale, or deployment does not by itself make the work new; with few or unrelated related publications the agent judges from the abstract and says so ([ADR 0137](../decisions/0137-research-analyst-novelty-calibration.md)).
- A system, pipeline, or framework that combines known methods or components is incremental (20-49), even when the combination is new, in the upper half when it is non-trivial. 50-79 needs a new technique among its parts or a finding not known before.
- Deployment, scale, latency, A/B gains, and other operational results bear on Maturity, not on Novelty.
- Novelty evidence cites at least one related publication, or is a `none-found` item stating that none were found.
- Industry uses `other` only when none of the eight target industries applies. Care providers (hospitals, clinics, nurses, health systems) and software that serves organizations of every industry alike are `other` ([ADR 0100](../decisions/0100-analysis-rerun-and-industry-rules-in-the-prompts.md)).
- `RelatedPublicationIds` lists the related publications the agent compared against, each one of those it received; the pipeline turns them into `related-publication` evidence for `Novelty`, or a `none-found` item when the list is empty.

| Maturity | Meaning |
|---|---|
| theoretical | Analysis, a model, a framework, or a proposal with nothing built or run. |
| lab-result | Experiments on datasets, benchmarks, or simulations. |
| prototype | A working system built and demonstrated, or piloted on realistic data or with a few users. |
| field-tested | Used in real operation, or evaluated with its intended users in their own setting. |

## Prompt

`research-analyst@3` in `packages/prompts/src/research-analyst.ts` carries the rules above, the eight industries with their focus areas, and the candidate. It sends the title, the abstract, and each related publication with its ID, date, title, and abstract, without LaTeX markup, inside the `<publication>` delimiters ([ADR 0093](../decisions/0093-analysis-agents-benchmark.md)).

## Evals

Golden set entries hold an expected Novelty range, the expected Maturity, and the industries that must be included.
