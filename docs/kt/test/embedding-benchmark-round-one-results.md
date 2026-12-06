---
title: Embedding benchmark round one results
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-PROC-001, REQ-PROC-002, REQ-PROC-003, REQ-NFR-003]
---

# Embedding benchmark round one: results

The first run of the embedding benchmark of [ADR 0010](../decisions/0010-embedding-model-benchmark.md) (OQ-005), on 6 December 2026, on the recall corpus of [ADR 0057](../decisions/0057-recall-at-10-fixture-corpus.md). No candidate meets the minimum recall, and the candidates hardly differ, so the model stays `bge-base-en-v1.5` and OQ-005 stays open. This page holds the summary; the per-query reports are not committed.

## How it ran

- The recall command of [AI evals](ai-evals.md#search-recall) with `--model`, one run per candidate: 34 queries over 356 publications, 9 embedding calls each, through the AI Gateway `roi-evals`.
- Prices from the Workers AI pricing page on 6 December 2026 in a local copy of the price table with the candidates added (`--prices`). The committed price tables hold `bge-base-en-v1.5` only.
- `embeddinggemma-300m` is deprecated (ADR 0062) and its successor is not on Workers AI yet, so it did not run.

## Results

| Model | Dimensions | Recall at 10 | USD per million input tokens | Cost of the run (EUR) |
| --- | --- | --- | --- | --- |
| `@cf/baai/bge-base-en-v1.5` (reference) | 768 | 0.600 | 0.0666 | 0.00980 |
| `@cf/qwen/qwen3-embedding-0.6b` | 1024 | 0.600 | 0.0118 | 0.00119 |
| `@cf/baai/bge-large-en-v1.5` | 1024 | 0.595 | 0.204 | 0.03000 |
| `@cf/baai/bge-small-en-v1.5` | 384 | 0.583 | 0.0202 | 0.00297 |
| `@cf/baai/bge-m3` | 1024 | 0.517 | 0.0118 | 0.00160 |

The minimum is 0.8 (`recall.threshold.json`). Every candidate misses it.

## Reading

- Four models of different size and family land between 0.583 and 0.600, and the largest (`bge-large-en-v1.5`) does no better than the reference. A better model does not move recall, so the ceiling is in the labels. The relevant publications of each query are arXiv search results ranked by word overlap (`agents/analysis/evals/README.md`), not publications a reader judged related by meaning.
- `qwen3-embedding-0.6b` matches the reference at about one eighth of its cost per run. Embedding was EUR 0.77 of EUR 4.55 in the eight staging days ([ingestion scope](../data-sources/ingestion-scope.md#measured-cost-in-phase-2)), so a switch would save about EUR 0.08 a day. The switch also needs a new 1024-dimension index and a backfill (ADR 0010). That is not worth doing on labels that cannot tell the models apart.
- Latency, storage, and re-index time (criteria 2, 4, and 5 of ADR 0010) were not measured, because recall did not separate the candidates.

## Next step

The corpus is relabelled by meaning: for each query, the publications of the corpus that a reader judges related, reviewed by the owner (ADR 0057, ADR 0072). Then the benchmark runs again with `bge-base-en-v1.5` and `qwen3-embedding-0.6b`. An ADR that names the chosen model then closes OQ-005, as ADR 0010 asks. The WP5 row of the [phase 2 exit evidence](../phase-2/exit-evidence.md) stays open until then.
