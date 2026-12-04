---
title: "0130: Blind cross-check of the market golden sets"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-04
related: [REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013, REQ-TEST-005]
---

# 0130: Blind cross-check of the market golden sets

- Decision status: Accepted
- Date: 2026-12-04
- Builds on: [ADR 0072](0072-one-owner-reviews-the-golden-sets-with-agents.md), [ADR 0129](0129-market-and-competition-search-in-two-steps.md)
- Changes: 17 entries in `agents/market/evals/competition/`, the Competition example in [golden sets](../test/golden-sets.md), and the snippet cut of the search tool. No prompt and no requirement changes.

## Context

Claude drafted the 66 labels of the Market Analysis and Competition golden sets from the recorded search results (ADR 0129). ADR 0072 asks for a second labeler from another model family before the owner confirms the entries.

`@cf/meta/llama-3.3-70b-instruct-fp8-fast` labeled every entry blind on 2026-12-04. It is another family than Claude and not a benchmark candidate. It read the same frozen context and numbered results as the agents, never the labels. There were 67 calls through `roi-staging` with metadata `Step: label-review`, one of them a retry after the fix below.

The two labelers agreed fully on 9 of 33 Market Analysis entries and 12 of 33 Competition entries. The disagreements were systematic, not scattered:

- **SAM.** The blind labeler was above the range on 24 entries and below on none. It reported the closest category software market, for example all aviation MRO software in the EU. The `market-analysis@1` prompt defines SAM as the part of that market this product could serve. On 13 of the 24, the blind figure was within three times the upper bound.
- **CAGR and geography.** CAGR disagreed on 2 entries and geography on 2.
- **Saturation.** The blind labeler was one level above the range on 17 entries and two above on 1, never below. It counted every vendor in the results; the draft scored the established tools for this specific problem.
- **Required competitors.** 7 entries missed one or two. The blind labeler listed about six names per entry, and every missed competitor appears in that entry's results. On 018, TOGAF and ITIL are the candidate's stated current alternative, which the Competition prompt asks to list.

## Decision

The owner decided on 2026-12-04:

- **SAM keeps the narrow reading** of the prompt. All 33 ranges stay. A model that reports the whole category fails `sam`, and the benchmark shows whether the candidates narrow.
- **Saturation widens up by one** where the blind score was one above. On 17 entries `[2, 3]` becomes `[2, 4]` and `[3, 4]` becomes `[3, 5]`, still at most two wide. Entry 005 (blind 4, range `[1, 2]`) stays.
- **Every required competitor stays.**

The search tool also changes. The first run failed on one entry because a snippet cut at 500 UTF-16 units split a surrogate pair, and Workers AI refused the request body as invalid JSON. A live agent run on such a result would have failed the same way. `cut` in `agents/market/src/search/tavily.ts` now never splits a pair, and it replaces a lone surrogate from the provider with U+FFFD (REQ-AGENT-013 AC1). The recordings are unchanged, because they store the raw body.

## Consequences

- The entries still wait for the owner's confirmation; their `notes` say so.
- The benchmark round of WP4 waits for that confirmation and for the `roi-evals` AI Gateway.
- If every candidate fails `sam` on the same entries, the SAM reading is the first thing to revisit, not the threshold.
