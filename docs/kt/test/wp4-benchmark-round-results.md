---
title: WP4 benchmark round results
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-17
related: [REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013, REQ-NFR-011, REQ-TEST-005]
---

# WP4 benchmark round: results

Market Analysis and Competition ran on 16 and 17 December 2026 with the benchmark step of [ADR 0179](../decisions/0179-market-and-competition-benchmark-step.md), on the golden sets the owner confirmed on 2026-12-14. [ADR 0180](../decisions/0180-wp4-round-selects-the-market-analysis-model.md) draws the conclusions. This page holds the report summary; the raw responses and the recorded search results are not committed (ADR 0039).

## How it ran

- Prompts `search-queries@1`, `market-analysis@1`, and `competition@1`; temperature 0, `json-schema` output; 33 golden-set entries per agent, three runs each, three attempts per call. Only the answer step calls the model: the recorded searches stand in for the query step, which is not graded (ADR 0179).
- The recorded searches of every entry replayed from the private bucket `roi-search-fixtures-staging`, all 132 with matching hashes.
- Gateway `roi-evals`, from `main` at the merge of ADR 0179; one process per agent, budgets EUR 5 (Market Analysis) and EUR 3 (Competition), price table `2026-11-28`.
- The container that ran the round restarted once. Both processes resumed from their checkpoints with `--resume`; finished runs were kept, and only the runs in progress were redone.

| Benchmark ID | Step | Candidates |
|---|---|---|
| `bench-2026-12-16T23-11-15-720Z` | `market-analysis` | both |
| `bench-2026-12-16T23-46-46-503Z` | `competition` | both |

The candidates are `@cf/google/gemma-4-26b-a4b-it+reasoning=off` (Gemma) and `@cf/deepseek-ai/deepseek-v4.1-flash-1017` (DeepSeek).

## Results

A run passes at 0.70 (minimum 0.75, tolerance 0.05); every run must pass. Latency and cost are per entry.

| Step | Candidate | Pass rate per run | Passes | Stability | p50 / p95 latency | Cost per item |
|---|---|---|---|---|---|---|
| Market Analysis | Gemma | 27.3 / 24.2 / 24.2 % | no | 84.8 % | 6.9 / 13.1 s | EUR 0.00036 |
| Market Analysis | DeepSeek | 84.8 / 81.8 / 72.7 % | yes | 72.7 % | 25.8 / 42.4 s | EUR 0.00478 |
| Competition | Gemma | 57.6 / 57.6 / 51.5 % | no | 75.8 % | 15.7 / 25.8 s | EUR 0.00046 |
| Competition | DeepSeek | 36.4 / 39.4 / 45.5 % | no | 63.6 % | 19.7 / 40.6 s | EUR 0.00378 |

Every answer of both candidates matched its contract after at most three attempts; one DeepSeek call met a provider error and succeeded on retry.

## Market Analysis

Failed checks per run (an entry can fail several):

| Candidate | Failed checks per run | Entries |
|---|---|---|
| Gemma | sam 23 / 23 / 24, growth 2, geography 2, sam-currency 1 in each run | 27 of 33 fail at least once, 22 in every run |
| DeepSeek | sam 3 / 3 / 6, growth 2 / 3 / 2, geography 1 / 2 / 1 | 003, 007, and 035 in every run; 006 and 011 in two; 008, 016, 017, 019, 030, 031, and 033 once |

- **Unit of the amount.** `market-analysis@1` asks for `{Amount, Currency}` but does not say that `Amount` is in whole currency units. Gemma answers in millions in 39 of its 99 answers (for example `45.45` for EUR 45 million), which puts the SAM four to six orders of magnitude below its label. The same slip causes 9 of DeepSeek's 12 SAM misses. Of the other SAM answers, Gemma is too high 27 times and too low 7 times; DeepSeek is too low 3 times, never by more than a factor of 2.5.
- **DeepSeek's recurring misses** are the same answer each run: 003 gives a CAGR of 38.7 % against 13 to 33 %, 007 gives the SAM geography "Sweden", which the label does not list, and 035 gives a CAGR of 5.65 % against 6 to 13 %, with the SAM in millions in two runs. 006 and 011 fail on the unit of the SAM.

## Competition

Failed checks per run:

| Candidate | Failed checks per run |
|---|---|
| Gemma | evidence:Verified 8 / 8 / 9, competitor:0 4 / 5 / 4, competitor:1 2 / 3 / 4, saturation 2 / 2 / 2 |
| DeepSeek | evidence:Verified 18 / 18 / 16, competitor:0 1 / 1 / 1, competitor:1 2 / 1 / 2, saturation 2 / 3 / 2 |

- **Verified without support.** Both candidates mark competitors `Verified` and cite a result whose title and snippet neither name the competitor nor come from its site, against REQ-AGENT-013 AC4 and the prompt's own rule. Over the three runs, 40 of Gemma's 733 verified competitors fail the check and 88 of DeepSeek's 762. Of these, 26 (Gemma) and 56 (DeepSeek) are supported by none of the entry's results, and 8 and 9 cite the wrong number where another result supports them. DeepSeek fails the check on 16 to 18 entries per run, Gemma on 8 or 9.
- **Names with a qualifier.** A name such as "Avantas (AMN Healthcare)" fails the name match even when the cited result names "Avantas"; 6 of Gemma's and 23 of DeepSeek's failed claims are of this kind. Even if every entry failing only on such names passed, neither candidate would reach 0.70: at most 63.6 % for Gemma and 60.6 % for DeepSeek in their best run. The check was not changed after the round.
- **Required competitors.** DeepSeek finds the required competitors more often than Gemma (2 or 3 failed competitor checks per run against 6 to 8).

## Cost

AI Gateway logged 484 model calls, USD 1.2852, from 23:10 on 2026-12-16 to 01:09 UTC on 2026-12-17: EUR 1.15 at the rate of the price table, of the EUR 5 the owner approved. The checkpoints record EUR 0.93 for the finished runs (EUR 0.508 Market Analysis, EUR 0.420 Competition) and EUR 0.004 for a one-entry smoke test; the rest, about EUR 0.21, is the runs in progress at two container restarts, which were redone.
