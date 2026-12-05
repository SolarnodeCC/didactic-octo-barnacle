---
title: Analysis evals for WP3
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-05
related: [REQ-AGENT-001, REQ-NFR-011, REQ-TEST-005]
---

# Analysis evals for WP3: results

The WP3 exit of the [phase 3 build plan](../phase-3/build-plan.md#wp3-research-analyst-problem-discovery-relevance) needs each analysis agent to meet its threshold in the `evals` environment. This page records the first run on the configured models of [defaults](../architecture/defaults.md), through the AI Gateway `roi-evals`, on 5 December 2026. Only the report summaries are kept; the raw responses are not committed.

## How it ran

- The configured model and prompt per agent:
  - Research Analyst: `deepseek-v4.1-flash-1017` on `research-analyst@2`, provisional ([ADR 0107](../decisions/0107-analysis-round-six-research-analyst-provisional.md)).
  - Problem Discovery: `gemma-4-26b-a4b-it` with thinking off, on `problem-discovery@1` ([ADR 0111](../decisions/0111-problem-discovery-settled-on-the-code-checks.md)).
  - Relevance: `deepseek-v4.1-flash-1017` on `relevance@5` ([ADR 0106](../decisions/0106-analysis-round-five-selects-the-relevance-model.md)).
- Each agent ran its 33 golden-set entries three times, with three attempts per call and `json-schema` output.
- The command was the [benchmark run](model-benchmark-run.md) with `--step <agent> --models <model> --gateway roi-evals`.
- Runs were one process per agent, from `main` at the merge of #226, 07:57 to 08:36 UTC.
- Budgets were EUR 1.50 (DeepSeek) and EUR 1 (Gemma). The price table was `2026-11-11`.

| Benchmark ID | Agent |
|---|---|
| `bench-2026-12-05T07-56-59-242Z` | Research Analyst |
| `bench-2026-12-05T07-57-43-801Z` | Problem Discovery |
| `bench-2026-12-05T07-57-43-824Z` | Relevance |

## Results

Each agent's threshold is a minimum entry pass rate of 0.75 with a tolerance of 0.05. A run passes at 0.70, which is 24 of the 33 entries, and every run must pass.

| Agent | Pass rate per run | Meets threshold | Stability | First-attempt valid | Provider errors | p50 latency | Cost |
|---|---|---|---|---|---|---|---|
| Research Analyst | 69.7 / 72.7 / 72.7 % | no: run 1 is one entry short | 75.8 % | 100 % | 0 | 11.9 s | EUR 0.196 |
| Problem Discovery | 81.8 / 81.8 / 78.8 % | yes | 90.9 % | 96.0 % | 0 | 4.4 s | EUR 0.024 |
| Relevance | 78.8 / 90.9 / 81.8 % | yes | 72.7 % | 98.0 % | 2 | 22.1 s | EUR 0.293 |

The total cost was EUR 0.51.

### Research Analyst

The failures over the three runs, where one entry can fail more than one check: Novelty 27, Maturity 4, industries 0.

- **Novelty.**
  - Nearly every Novelty failure is a score above the range.
  - Entries 009, 018, 023, 025, and 027 failed in all three runs, and 017 failed in two.
  - 009, 017, 018, 023, and 025 are the entries where at least two model families scored above the range in the label review of [ADR 0099](../decisions/0099-research-analyst-and-relevance-label-review.md). That review kept the ranges.
  - This is the pattern of round six ([round six results](analysis-benchmark-round-six-results.md)).
- **Maturity.** Entry 017 is answered prototype instead of lab-result in every run, and 027 once lab-result instead of prototype.
- Run 1 passed 23 of 33 entries, so the model is one entry from the floor.

### Problem Discovery and Relevance

- **Problem Discovery** fails the same entries from run to run: 002, 010, 013, 014, and 031 in all three runs, and 001 in two.
- **Relevance** is less stable. Entry 018 fails in all three runs, and 007, 014, 016, and 028 in two.
- **The fact judge of Problem Discovery** stays report-only (ADR 0095, ADR 0111). All 99 judge calls ended in a provider error through `roi-evals`, so no verdicts were reported. The pass rates do not depend on the judge.

## `research-analyst@3`

Research Analyst ran again on 2026-12-05 on `research-analyst@3`, which adds three Novelty rules ([ADR 0137](../decisions/0137-research-analyst-novelty-calibration.md)). The setup was the same: `bench-2026-12-05T09-17-26-456Z`, 09:17 to 09:44 UTC, EUR 0.245.

| Prompt | Pass rate per run | Meets threshold | Stability | p50 latency | Cost |
|---|---|---|---|---|---|
| `research-analyst@3` | 81.8 / 90.9 / 78.8 % | yes | 81.8 % | 15.3 s | EUR 0.245 |

The failures over the three runs: Novelty 10, Maturity 6, industries 1.

- Novelty now misses below the range: 001, 021, and 031 in every run, and 005 once.
- The entries that `@2` scored above the range all pass Novelty.

## What follows

- Every analysis agent meets its threshold, so the WP3 exit is met. Research Analyst is on `research-analyst@3`, chosen by ADR 0137.
- The live review that ADR 0107 asks for stays, and it watches the entries that `@3` now scores below the range.
- **The judge errors** need either Unified Billing credit on `roi-evals` or `EVAL_AI_GATEWAY_TOKEN` for it before a judged round ([ADR 0094](../decisions/0094-judge-calls-paid-through-unified-billing.md)).
