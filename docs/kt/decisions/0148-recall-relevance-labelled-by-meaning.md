---
title: "0148: The recall corpus labels relevance by meaning"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-PROC-003, REQ-TEST-003, REQ-DATA-010]
---

# 0148: The recall corpus labels relevance by meaning

- Decision status: Accepted by the owner on 2026-12-22
- Date: 2026-12-14
- Changes: the relevant publications of the recall corpus of [ADR 0057](0057-recall-at-10-fixture-corpus.md)
- Builds on: [ADR 0072](0072-one-owner-reviews-the-golden-sets-with-agents.md) (an agent drafts, a second model family cross-checks, the owner confirms)

## Context

The recall corpus of ADR 0057 took the relevant publications of each query from its Research Analyst neighbour file. Those neighbours are arXiv search results ranked by word overlap (`agents/analysis/evals/README.md`), not by meaning. Many share words with the query and nothing else: the retail supply chain query listed a theory of quantum jumps and a survey of medical drones, and all five neighbours of the car-workshop diagnostics query were unrelated. The first live recall measured 0.600 for `@cf/baai/bge-base-en-v1.5`, and the embedding benchmark of 2026-12-06 measured four other models between 0.517 and 0.600 ([results](../test/embedding-benchmark-round-one-results.md)). The labels capped recall, not the models, so WP5 could not pass on any model.

## Options considered

1. **Label relevance by meaning across the whole corpus,** in a file of its own, with the ADR 0072 review. Chosen.
2. **Keep the neighbour files and lower the threshold.** The gate would then measure agreement with word overlap, not search quality.
3. **Label a new corpus from staging data.** Rejected for the same reasons as in ADR 0057.

## Decision

- `packages/vector-store/fixtures/recall/relevance.json` holds, per query, the relevant publications, the basis of the label, and the blind cross-check. Its rule: a publication is relevant when it addresses the same core problem as the query (what is decided, predicted, detected, assessed, or automated) in the same or a directly comparable domain, so that someone looking for prior work on that problem would want it among the first ten results. A shared technique or a shared broad field is not enough.
- A relevant publication can be any publication of the corpus, not only one of the query's neighbours.
- `buildRecallCorpus` takes the relevant publications from `relevance.json`. It refuses a query without an entry and a label outside the corpus, and it leaves out a query labelled with none. The publications and the query texts are unchanged.
- The labels follow ADR 0072. A drafting agent proposed them; `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, which is not an embedding candidate, labelled the same queries blind (stage 1 by title over the whole corpus, stage 2 by abstract over its shortlist and the old neighbours). The owner decides where the two disagree, checks a quarter of the agreements against the abstracts, and records `ConfirmedBy` and `ConfirmedOn`. Until then the recall of the WP5 exit is not measured on these labels.

## Result of the draft

- 32 of the 34 queries keep relevant publications. Two have none in the corpus and are left out: 2605.06703 (governance of enterprise modernization programs) and 2608.26911 (vehicle diagnostics). The corpus keeps at least 30 queries.
- Of the 269 old labels, 167 are kept and 102 dropped; 61 publications outside the neighbour files are added (228 labels).
- The draft and the cross-check agree on 137 labels; 91 are only in the draft and 52 only in the cross-check. These 143 go to the owner.
- An indicative recall at 10 on the draft labels, with the same embeddings called directly on Workers AI instead of through `roi-evals`: `bge-base-en-v1.5` 0.820 (old labels 0.603), `qwen3-embedding-0.6b` 0.842, `bge-large-en-v1.5` 0.854, `bge-small-en-v1.5` 0.790, `bge-m3` 0.653. On the labels both agree on, `bge-base-en-v1.5` measures 0.875. These numbers are not the exit evidence.

## Consequences

- WP5 is measured again with `pnpm --filter @roi/agent-extraction run recall` in the `evals` environment once the owner has confirmed the labels. The embedding benchmark of ADR 0010 is measured again on the same labels.
- The labels were drafted with knowledge of the corpus, not of any model's ranking. The cross-check and the owner's review are the guard against labels that favour a model.
- The neighbour files stay as they are: the Research Analyst golden set uses them.
