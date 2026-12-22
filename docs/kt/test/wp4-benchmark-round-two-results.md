---
title: WP4 benchmark round two results
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-17
related: [REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013, REQ-NFR-011, REQ-TEST-005]
---

# WP4 benchmark round two: results

Market Analysis and Competition ran again on 17 December 2026 on `market-analysis@2` and `competition@2` ([ADR 0184](../decisions/0184-wp4-round-two-on-the-second-prompts.md)), the prompts written for the failure patterns of [round one](wp4-benchmark-round-results.md) ([ADR 0183](../decisions/0183-wp4-round-selects-the-market-analysis-model.md)). This page holds the report summary; the raw responses and the recorded search results are not committed (ADR 0039).

## How it ran

- As in round one: temperature 0, `json-schema` output, 33 entries per agent, three runs each, three attempts per call, the 132 recorded searches replayed from `roi-search-fixtures-staging`, only the answer step calling the model.
- Gateway `roi-evals`, from the branch at the commit of the two prompts; one process per agent, budgets EUR 1.50 each, price table `2026-11-28`. Both processes stopped once at a time limit of the machine and resumed from their checkpoints; only the runs in progress were redone.

| Benchmark ID | Step |
|---|---|
| `bench-2026-12-17T01-23-21-372Z` | `market-analysis` |
| `bench-2026-12-17T01-23-21-370Z` | `competition` |

## Results

A run passes at 0.70 (minimum 0.75, tolerance 0.05), that is 24 of 33 entries; every run must pass.

| Step | Candidate | Round one | Round two | Passes | Stability | p50 / p95 latency | Cost per item |
|---|---|---|---|---|---|---|---|
| Market Analysis | Gemma | 27.3 / 24.2 / 24.2 % | 39.4 / 48.5 / 42.4 % | no | 78.8 % | 9.1 / 15.2 s | EUR 0.00037 |
| Market Analysis | DeepSeek | 84.8 / 81.8 / 72.7 % | 84.8 / 84.8 / 72.7 % | yes | 72.7 % | 27.1 / 46.5 s | EUR 0.00461 |
| Competition | Gemma | 57.6 / 57.6 / 51.5 % | 75.8 / 81.8 / 69.7 % | no, by one entry in run 3 | 87.9 % | 16.2 / 26.1 s | EUR 0.00048 |
| Competition | DeepSeek | 36.4 / 39.4 / 45.5 % | 69.7 / 66.7 / 66.7 % | no | 66.7 % | 23.5 / 47.9 s | EUR 0.00499 |

Gemma's third Competition run includes one answer that still broke the contract after three attempts, on entry 011, which passed in the other two runs; had it passed again, the run would have reached 24 of 33. Two Gemma Market Analysis calls met a provider error and succeeded on retry.

## Market Analysis

| Candidate | Failed checks per run | Entries |
|---|---|---|
| Gemma | sam 17 / 13 / 16, growth 2, geography 2 in each run | 22 of 33 fail at least once, 15 in every run |
| DeepSeek | sam 3 / 1 / 4, growth 2 / 3 / 2, geography 1 / 1 / 4 | 003, 007, and 035 in every run; 006 in two; 005, 008, 009, 016, 017, 019, 025, and 032 once |

- **The unit of the amount is fixed.** No answer of either candidate gives the SAM in millions any more (39 of Gemma's and 9 of DeepSeek's answers in round one).
- **Gemma now overshoots.** Of its SAM answers, 43 are above the label and 3 below: it reports the wider category market, the reading the owner rejected in ADR 0130. DeepSeek's 8 SAM misses are all below the label.
- **DeepSeek's recurring misses** are the same three entries as in round one (003 growth, 007 geography, 035 growth).

## Competition

| Candidate | Failed checks per run |
|---|---|
| Gemma | evidence:Verified 3 / 2 / 2, competitor:0 2 / 2 / 3, competitor:1 4 / 4 / 4, saturation 2 / 2 / 2, schema 0 / 0 / 1 |
| DeepSeek | evidence:Verified 6 / 6 / 6, competitor:0 1 / 1 / 1, competitor:1 2 / 2 / 3, saturation 2 / 3 / 2 |

- **Verified without support falls by two thirds.** Gemma from 8 or 9 entries per run to 2 or 3, DeepSeek from 16 to 18 to 6. It is still DeepSeek's largest failure.
- **Four entries fail for both candidates in every run**, mostly on the same answer each time:
  - 002 and 005: Saturation 3 (Gemma once 4) against the label `[1, 2]`. The blind labeler of ADR 0130 also scored 005 at 4; the owner kept the range.
  - 016: neither lists Fraud.net, although its own article is result 4 and names it in the snippet.
  - 035: Datacreds is missing from all of Gemma's answers and two of DeepSeek's three, although result 4 is on its site; the DeepSeek answer that lists it fails another check.
- **Gemma** also misses a required competitor on 006 (Sherpa.ai) and on 018 (TOGAF and ITIL, the candidate's current alternative) in every run; DeepSeek lists TOGAF and ITIL in every run and Sherpa.ai in two.

## Cost

AI Gateway logged 477 model calls, USD 1.3247, from 01:23 to 02:57 UTC on 2026-12-17: EUR 1.18 at the rate of the price table. The checkpoints record EUR 1.03 for the finished runs (EUR 0.493 Market Analysis, EUR 0.541 Competition); the rest is the runs redone after the time limit. With round one, WP4 has cost EUR 2.33.
