---
title: "0179: Market Analysis and Competition get a benchmark step on their recorded searches"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013, REQ-TEST-004, REQ-TEST-005, REQ-NFR-006]
---

# 0179: Market Analysis and Competition get a benchmark step on their recorded searches

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-16
- Changed by: [ADR 0189](0189-deepseek-flash-1214-replaces-1017.md) (the DeepSeek candidate is `deepseek-v4.1-flash-1214`)
- Builds on: [ADR 0129](0129-market-and-competition-search-in-two-steps.md), [ADR 0134](0134-real-candidate-steps.md), [ADR 0138](0138-startup-generator-evals-on-code-checks.md), [ADR 0143](0143-eval-job-on-pull-requests.md), [ADR 0150](0150-evidence-check-and-adversarial-sets-for-every-agent.md)

## Context

ADR 0129 built the golden sets, the recorded searches, and the code checks of Market Analysis and Competition, and the owner confirmed all 66 entries on 2026-12-14. The benchmark command `roi-benchmark` could still not run either agent: it had no step for them, so the eval job of pull requests listed both as "no runner yet (WP4)" and ran neither (ADR 0143). The WP4 round that picks their model (OQ-036) and the phase 3 exit therefore had no way to start, and both agents still run on the provisional model of ADR 0134.

## Decision

1. **Two steps.** `roi-benchmark` gets the steps `market-analysis` and `competition`, and `--step market` runs both. Each entry is graded with the existing checks of ADR 0129 (`runMarketAnalysisEval`, `runCompetitionEval`) on the answer step only; the query step is not graded.
2. **Candidates.** The default candidates are the two of the analysis round, as for the Startup Generator (ADR 0138): `@cf/google/gemma-4-26b-a4b-it` with thinking off and `@cf/deepseek-ai/deepseek-v4.1-flash-1017`. `--models` names others.
3. **Recorded results.** A live run replays the recorded searches of each entry from the local cache, or from the private bucket `roi-search-fixtures-staging` when `CLOUDFLARE_ACCOUNT_ID` is set; the token then needs R2 read on that bucket. A missing or changed recording stops the round before any model call, with a message that names the setting. A dry run replays no recording: it answers with an output built from each entry's labels, which cites no result, so it needs no credentials, like the other steps.
4. **Failed checks in the report.** Each run of the two steps stores how many entries failed each check (`sam`, `growth`, `geography`, `competitor:N`, `saturation`, `evidence:Source`, `evidence:Verified`, `schema`), and the report shows them, so a round shows why a model falls short.
5. **Adversarial set.** `--injection` adds the planted page of ADR 0150 after the recorded results of each entry, for both steps.
6. **Eval job.** The eval planner marks both steps runnable, so a pull request that changes their prompts, golden sets, or the benchmark runs them on their configured model, three runs at most EUR 3 per step, like the other six (ADR 0143).

## Consequences

- The WP4 benchmark round can run: `pnpm --filter @roi/agent-extraction benchmark --step market --budget-eur 5 --gateway roi-evals`. Its result and the chosen models are recorded in a later ADR that closes OQ-036 for both agents; until then their models stay provisional.
- The `evals` environment's `CLOUDFLARE_API_TOKEN` needs R2 read on `roi-search-fixtures-staging` in addition to Workers AI Read. Without it the two market steps fail the eval job with the message of decision 3; the other steps are not affected.
- The recordings stay private (ADR 0039): the benchmark keeps them in the cache outside the repository and writes no result text into the report.

## Not changed

- The golden sets, the thresholds (entry pass rate 0.75 with a tolerance of 0.05), the checks of ADR 0129, and the configured models of `ProcessingConfig`.
