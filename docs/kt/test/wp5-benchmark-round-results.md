---
title: WP5 benchmark round results
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-22
related: [REQ-AGENT-005, REQ-AGENT-015, REQ-NFR-011, REQ-TEST-005]
---

# WP5 benchmark round: results

The Startup Generator ran on 22 December 2026 on its two candidates ([ADR 0138](../decisions/0138-startup-generator-evals-on-code-checks.md)). [ADR 0188](../decisions/0188-wp5-round-selects-the-startup-generator-model.md) draws the conclusions. This page holds the report summary; the raw responses are not committed.

## How it ran

- Prompt `startup-generator@1`, temperature 0, `json-schema` output, the 33 confirmed entries, three runs, three attempts per call, gateway `roi-evals`, price table `2026-11-28`.
- From a cloud session on the code of #337, as one process per candidate, side by side. The settings match the eval job of pull requests.
- The report-only judge was skipped (`--no-judge`): the gateway's Anthropic route has no credit (ADR 0138).
- A smoke run of one entry per candidate came first (`bench-2026-12-22T15-40-25-392Z`, EUR 0.005).

| Benchmark ID | Candidate |
|---|---|
| `bench-2026-12-22T15-41-25-965Z` | `gemma-4-26b-a4b-it`, thinking off |
| `bench-2026-12-22T15-41-25-976Z` | `deepseek-v4.1-flash-1017` |

## Results

The threshold is 0.70 with a tolerance of 0.05.

| Candidate | Pass rate per run | Mean | Every run meets 0.70 | Stability | First attempt valid | p50 / p95 latency | Cost per item | Cost of the round |
|---|---|---|---|---|---|---|---|---|
| Gemma, thinking off | 81.8 / 84.8 / 84.8 % | 83.8 % | yes | 97.0 % | 100.0 % | 19.4 / 31.9 s | EUR 0.00033 | EUR 0.03 |
| DeepSeek | 90.9 / 87.9 / 90.9 % | 89.9 % | yes | 90.9 % | 92.9 % | 33.9 / 46.9 s | EUR 0.00644 | EUR 0.64 |

No item failed after its last attempt, and there was no provider error. The [eval job of the same day](https://github.com/SolarnodeCC/didactic-octo-barnacle/actions/runs/51020989067) scored DeepSeek at 84.8 / 84.8 / 90.9 %, a mean of 86.9 %, on the same prompt and set (`bench-2026-12-22T09-26-35-466Z`).

## Failed checks

The stored answers were graded again with the code checks; every verdict matched the round.

| Check | Gemma, runs 1 / 2 / 3 | DeepSeek, runs 1 / 2 / 3 |
|---|---|---|
| `opportunity-type` | 5 / 5 / 5 | 3 / 4 / 3 |
| `usp` | 1 / 0 / 0 | 0 / 0 / 0 |

The checks on the business model, price, customer, constraints, WhyNow, and claims of validation failed for neither candidate.

| Entry | Gemma fails in runs | DeepSeek fails in runs |
|---|---|---|
| 002 | 1, 2, 3 | 2 |
| 005 | 1, 2, 3 | 1, 2, 3 |
| 007 | none | 2 |
| 008 | 1, 2, 3 | none |
| 019 | 1, 2, 3 | 1, 3 |
| 022 | 1, 2, 3 | 1, 2, 3 |
| 032 | 1 | none |

- **The type of the product.** In the answers of run 1, Gemma named `enterprise-software` on 002, 005, and 019, where the labels allow `saas` and `digital-service`, and `ai-solution` on 008 and 022. DeepSeek named `enterprise-software` on 005, 019, and 022.
- **032, run 1.** Gemma's USP says "locally" and "sensitive data", and the labels ask for terms such as "local" or "privacy".

## What the round does not show

The code checks do not grade how good the value proposition, the next steps, or the kill questions are. The rubric judge would, but it did not run and has no calibration.
