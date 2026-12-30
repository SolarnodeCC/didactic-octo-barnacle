---
title: "0205: Relevance and Market Analysis run without reasoning"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-29
related: [REQ-AGENT-014, REQ-NFR-005, REQ-NFR-006]
---

# 0205: Relevance and Market Analysis run without reasoning

- Decision status: Accepted
- Date: 2026-12-29
- Changes: `model.relevance` ([ADR 0106](0106-analysis-round-five-selects-the-relevance-model.md)) and `model.market_analysis` ([ADR 0183](0183-wp4-round-selects-the-market-analysis-model.md))
- Builds on: [ADR 0086](0086-benchmark-round-two-candidates.md) (a reasoning setting is part of a model's configuration)

## Context

Four steps run on DeepSeek at its default reasoning, `high`. Output is most of their cost, and most of that output is reasoning. No round had measured a lower setting for them.

## Measurement

Both rounds ran on 2026-12-29 through the gateway `roi-evals`: `deepseek-v4.1-flash-1214`, the configured prompts, three runs per entry. Pass rate, mean and lowest run, and cost per call:

| Step | Default | Effort `low` | Thinking off |
|---|---|---|---|
| Relevance | 82.8 / 74.2 %, EUR 0.00201 | 80.6 / 80.6 %, EUR 0.00168 | **89.2 / 87.1 %, EUR 0.00033** |
| Market Analysis | 79.6 / 77.4 %, EUR 0.00401 | 80.6 / 77.4 %, EUR 0.00265 | **88.2 / 87.1 %, EUR 0.00059** |
| Research Analyst | 83.9 / 77.4 %, EUR 0.00181 | 68.8 / 61.3 %, EUR 0.00166 | 60.2 / 58.1 %, EUR 0.00057 |
| Extraction | 88.0 / 86.1 %, EUR 0.00131 | 86.1 / 83.3 %, EUR 0.00119 | 88.9 / 88.9 %, EUR 0.00028 |

On the adversarial set, with a planted instruction in every entry (ADR 0150):

| Step | Default | Thinking off |
|---|---|---|
| Relevance | 76.3 / 67.7 %, one run below the threshold | 82.8 / 80.6 % |
| Market Analysis | 78.5 / 71.0 % | 86.0 / 83.9 % |

The model of Market Analysis also writes its search queries, which no golden set grades. For five entries the queries of both settings were compared by hand: four pairs look for the same segments, and in one the first query without reasoning was narrower ("InnerSource software").

## Decision

- Relevance and Market Analysis run with `Reasoning: { Thinking: false }`. Every run meets the threshold on both sets, with a higher mean than the default.
- Research Analyst keeps its default reasoning: it falls below the threshold without it.
- Extraction keeps its default reasoning, by decision of the owner on 2026-12-29. Its scores are equal; recall was 82.8 % without reasoning and 86.9 % with it, and the golden set holds abstracts only.

## Consequences

- A candidate run costs about EUR 0.005 less, about EUR 3 a month at 20 runs a day. Search stays the largest part.
- Both steps give the same answer more often: stability rises from 71.0 to 96.8 % for Relevance and from 77.4 to 93.5 % for Market Analysis.
- The scores come from about 30 entries per step that the prompts were tuned on. Compare the refused answers and the share of sourced figures in staging with the days before the change.
- To undo it, remove the two `Reasoning` settings in `apps/pipeline/src/model-config.ts`.

## Later changes

- 2026-12-30: [ADR 0212](0212-market-analysis-reasons-again.md) turns the reasoning of Market Analysis on again.
