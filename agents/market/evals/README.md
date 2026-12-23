# Market Analysis and Competition golden sets

Items follow the format in `docs/kt/test/golden-sets.md`, and the design is in [ADR 0129](../../../docs/kt/decisions/0129-market-and-competition-search-in-two-steps.md). The thresholds sit next to this file (`market-analysis.threshold.json`, `competition.threshold.json`): entry pass rate 0.75 ± 0.05, tier 2.

```text
market-analysis/gs-market-analysis-NNN.yaml   SAM range in EUR, CAGR range, and the SAM geographies that pass
competition/gs-competition-NNN.yaml           competitors that must be listed and the Saturation range
recordings/rec-NNNk.json                      one manifest per recorded search, without result text (ADR 0039)
```

Entry numbers follow the analysis sets in `agents/analysis/evals` (001 to 035, without 004, 020, 022, and 026). Each entry reads the candidate, the frozen Research Analyst handoff, and the Problem Discovery facts of the same number, and names two recordings: `rec-NNN1` and `rec-NNN2` hold the market searches, `rec-NNN3` and `rec-NNN4` the competitor searches. The answer step reads their results in that order, numbered from 1.

## State on 2026-12-23

| Set | Entries | Minimum (REQ-TEST-005) |
|---|---|---|
| Market Analysis | 31 | 20 |
| Competition | 31 | 20 |

- Industries come from the Research Analyst handoff, as in the analysis sets: `automotive` 1, `aerospace-defense` 3, `consumer-retail` 3, `energy-utilities` 2, `banking` 4, `insurance` 2, `public-sector` 5, `life-sciences` 2, `other` 9.
- Market Analysis: 24 entries accept only the EU spellings as the SAM geography. Four also accept the United States (015, 019, 028, 034), and three accept only a national or world market (009 and 021 India, 031 Brazil), because the customer is national. Every SAM range spans two decades and every CAGR range at most 20 points.
- Competition: 27 entries require two competitors and 4 require one. Saturation ranges: [1, 2] twice, [2, 4] 11 times, [3, 4] 10 times, [3, 5] 5 times, [4, 5] 3 times.
- 132 recordings: 131 with five results, one with four. The 8 recordings of entries 022 and 026, removed by [ADR 0195](../../../docs/kt/decisions/0195-owner-review-of-the-triage-and-extraction-labels.md), stay and are read by no entry.

## How the labels were made

Claude drafted every label on 2026-12-03 from the recorded results and the frozen inputs, and the owner reviewed and confirmed every entry without changes on 2026-12-14 (`confirmedBy`, `confirmedOn`, ADR 0072). A required competitor is a vendor named in the recorded results of its entry, never a market report or a paper. An output built from each entry's own labels passes both evals on the recorded results, so the labels and the checks agree.

On 2026-12-04 `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, another model family and not a benchmark candidate, labeled all 66 entries blind from the same context and results ([ADR 0130](../../../docs/kt/decisions/0130-market-golden-set-blind-cross-check.md)). The owner decided the three systematic splits: SAM keeps the narrow reading of the prompt (the part of the category market this product serves), 17 Saturation ranges were widened up by one, and every required competitor stays.

## Benchmark

`roi-benchmark --step market` runs both sets on the candidates of the analysis round, and `--step market-analysis` or `--step competition` one of them ([ADR 0179](../../../docs/kt/decisions/0179-market-and-competition-benchmark-step.md)). A live run replays the recordings as below and stops before any model call when one is missing; `--dry-run` replays none and answers with the labels.

```bash
pnpm --filter @roi/agent-extraction benchmark --step market --budget-eur 5 --gateway roi-evals --out "$PWD/benchmark-out"
```

## Recording and replay

The raw responses sit in the private R2 bucket `roi-search-fixtures-staging`, under the `ObjectKey` of each manifest. Replay checks the SHA-256 of the body against the manifest and refuses a mismatch. It reads from `~/.cache/roi-search-fixtures` first, and from R2 through the Cloudflare API when `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` are set (R2 read access). `SEARCH_FIXTURES_BUCKET` and `SEARCH_FIXTURES_CACHE` override the bucket and the cache.

To record new searches, write a JSON list of `{"Id": "rec-NNNN", "Query": "..."}` and run the recorder with `SEARCH_PROVIDER_API_KEY` and an R2 token with write access. One basic search costs one Tavily credit; a query whose manifest exists is skipped.

```bash
pnpm --filter @roi/agent-market run build && pnpm --filter @roi/agent-market run record -- queries.json
```
