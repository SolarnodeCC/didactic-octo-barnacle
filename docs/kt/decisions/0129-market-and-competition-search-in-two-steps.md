---
title: "0129: Market Analysis and Competition search in two steps"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-03
related: [REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013, REQ-NFR-006, REQ-TEST-003, REQ-TEST-005]
---

# 0129: Market Analysis and Competition search in two steps

- Decision status: Accepted
- Date: 2026-12-03
- Builds on: [ADR 0013](0013-search-tool-for-market-and-competitor-evidence.md), [ADR 0039](0039-private-search-fixtures-from-tavily.md), [ADR 0126](0126-tavily-is-the-search-provider.md)

## Context

WP4 of the [phase 3 build plan](../phase-3/build-plan.md) builds Market Analysis (REQ-AGENT-003) and Competition (REQ-AGENT-004) on the Tavily search tool of WP1. It starts with the golden sets, then runs a benchmark round that picks each agent's model (OQ-036) and, where one is needed, its judge (OQ-020). Before the sets could be written, four questions needed an answer:

- How the agent reaches the search tool. Workers AI models differ in how well they call tools, and the benchmark must compare models on the same footing.
- How an output points at the result that supports a figure or a competitor (REQ-AGENT-013 AC4), when the model must not copy URLs it could invent.
- Where the recorded results that evals replay live (REQ-AGENT-013 AC5, REQ-TEST-003).
- Whether free-text fields need a model judge.

The owner decided all four on 2026-12-03.

## Options considered

1. **Native tool calling.** The model calls the tool in a loop. Support and quality differ between Workers AI models, and an eval would have to freeze each model's own queries, so no two models see the same results.
2. **Two steps, frozen in evals.** A query step proposes searches in JSON; the Worker runs them; an answer step reads the numbered results and answers in the contract. Evals freeze the queries and results per entry, so every model answers the same input. Chosen.

## Decision

### Two steps

- The query step `search-queries@1` reads the candidate, the Research Analyst handoff, and the Problem Discovery output, and returns `{Queries: string[1..3]}`, each 3 to 300 characters. One prompt serves both agents; a purpose line asks for market size and growth or for vendors and products. Three queries fit `search.max_calls_per_agent_run` (REQ-AGENT-013 AC2).
- The Worker runs the queries through `createSearchTool` and numbers the results in order, from 1.
- The answer steps `market-analysis@1` and `competition@1` read the same context and the results inside the search-results block, delimited as untrusted data (REQ-NFR-006). They cite a result only by its number.
- The contract gains `Source: integer 1..50 | null` on `MarketFigure`, `GrowthRate`, and `Competitor`. `Basis: sourced` requires `Source`, and so does `Verified: true`. The pipeline turns a `Source` into `external-url` evidence with the result's `Url` and `RetrievedAt`, so the model never writes a URL as evidence (REQ-AGENT-013 AC4).
- The contract refuses `Confidence` above 0.5 when TAM, SAM, and growth are all estimated, and `GapStrength` 5 next to a `direct` competitor. Both rules were in the agent documents; the schema now enforces them.

### Recordings

- 132 basic Tavily searches were recorded on 2026-12-03: two market queries and two competitor queries for each of the 33 candidates of the analysis golden sets. They used 132 API credits, about USD 1.06.
- The raw responses sit in the private R2 bucket `roi-search-fixtures-staging` under `tavily/rec-NNNN.json`. The repository holds only one manifest per recording in `agents/market/evals/recordings/`: query, date, provider, parameters, result count, SHA-256 of the stored body, and object key. No result text and no key (ADR 0039).
- Replay reads the body from a local cache (`~/.cache/roi-search-fixtures`) or from R2 through the Cloudflare API, refuses a body whose hash differs, and maps it with the same parser as a live call. `RetrievedAt` is the recording date.
- `pnpm --filter @roi/agent-market run record -- <queries.json>` records new searches and skips a query that already has a manifest.

### Evals: code checks only

The two golden sets (33 entries each, in `agents/market/evals`) freeze the context and the recorded results. The query step is contract-tested but not graded in this round. Both sets use the tier 2 threshold already in place: entry pass rate 0.75 ± 0.05.

A Market Analysis entry passes when all of these hold:

- The output passes the contract after repair.
- The SAM is in EUR, and its midpoint lies within `samRangeEur`. The range spans at most two decades: an estimate is allowed to be one order of magnitude off either way, as the agent document says.
- The CAGR lies within `cagrRange`, at most 20 points wide.
- The SAM geography is one of `geographies`, compared without case. The list holds the EU spellings. Where the customer is national, it also or instead holds that country, and `global` where the search results give only world figures.
- Every `Source` names a result that was given.

A Competition entry passes when all of these hold:

- The output passes the contract after repair.
- Every competitor in `competitorsInclude` (1 to 3) is listed. A name matches on whole words, an alias, or the competitor's site; a short name never matches inside another word.
- `Saturation` lies within `saturationRange`, at most 2 wide.
- Every `Source` names a result that was given, and a `Verified` competitor's result is on its site or names it.

There is no model judge for Gap, Differentiation, or Assumptions. This answers OQ-020 for Market Analysis and Competition. The judge of Startup Generator stays open.

### Labels

- Claude drafted the labels from the recorded results on 2026-12-03. Every required competitor appears in the results of its entry. Each entry's `notes` says the label is pending review by the owner.
- `scripts/check-golden-sets.py` checks the references, that every search has a manifest, the range widths, and that the eight industries are covered through the Research Analyst handoff.
- An output built from each entry's own labels passed both sets on the recorded results, which shows that labels and checks agree.

## Consequences

- The benchmark round of WP4 can compare models on identical inputs without live searches. It waits for the owner's label review ([ADR 0072](0072-one-owner-reviews-the-golden-sets-with-agents.md)) and for the `roi-evals` AI Gateway, which does not exist yet.
- A live run makes up to three search calls per agent, within the budget of REQ-NFR-005. Each step is a model call of its own (REQ-NFR-011).
- A new recording costs one credit and needs the Cloudflare and Tavily credentials of a recording session. Replay needs only read access to the bucket, or a filled cache.
- Legal brief item 11 (Tavily's written confirmation about private evaluation fixtures) stays open; the recordings stay private until it is answered.
