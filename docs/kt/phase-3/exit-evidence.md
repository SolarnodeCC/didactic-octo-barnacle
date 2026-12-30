---
title: Phase 3 exit evidence
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-AGENT-001, REQ-AGENT-002, REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-005, REQ-AGENT-006, REQ-AGENT-007, REQ-AGENT-008, REQ-AGENT-012, REQ-AGENT-013, REQ-AGENT-016, REQ-NFR-006, REQ-NFR-008, REQ-TEST-004, REQ-TEST-005]
---

# Phase 3 exit evidence

Where the evidence of the phase 3 exit is collected (WP9 of the [build plan](build-plan.md)). The exit criteria are those of the [roadmap](../roadmap.md#exit-criteria): every agent meets the eval threshold fixed before its first run, and the pipeline produces complete, evidence-backed outputs for the golden set within the cost per complete opportunity target of the [overview](../overview.md#success-measures). Each row is filled in by the pull request that adds its evidence.

## Exit criteria and work package exits

| Item | Evidence | Where it runs | Status |
|---|---|---|---|
| Search tool without live calls in tests (WP1) | The search tool's tests (REQ-AGENT-013, REQ-TEST-003) | CI | done: built on 2026-11-28 (ADR 0126); WP4 uses it (ADR 0129) |
| Real steps and re-drive (WP2) | A candidate through every real step on stubbed models, and a failed step re-driven within its limits | CI | open: built in three pull requests (ADR 0134 to ADR 0136); the exit test is recorded here once reviewed. In staging both ran for real: see [the first candidate day](#first-candidate-day-in-staging) |
| Research Analyst, Problem Discovery, Relevance at threshold (WP3) | Eval in `evals` on the configured models and prompts | `evals` | done: [WP3 results](../test/analysis-evals-wp3-results.md) and ADR 0137 (`research-analyst@3` at 81.8 / 90.9 / 78.8 %) |
| Market Analysis and Competition at threshold (WP4) | Benchmark round on the confirmed golden sets; the chosen models (OQ-036) | `evals` | done: ADR 0183 to ADR 0185 accepted by [#328](https://github.com/SolarnodeCC/didactic-octo-barnacle/pull/328). Market Analysis is `@cf/deepseek-ai/deepseek-v4.1-flash-1017` on `market-analysis@2`; Competition is `@cf/google/gemma-4-26b-a4b-it` with thinking off on `competition@4`. The eval job of #328 on 2026-12-21 met the threshold in every run ([evals](https://github.com/SolarnodeCC/didactic-octo-barnacle/actions/runs/50868685553)): Market Analysis 78.8 / 81.8 / 84.8 %, Competition 78.8 % in all three, both against a bar of 0.70. The recorded searches were replayed from `roi-search-fixtures-staging` (ADR 0179) |
| Startup Generator at threshold (WP5) | Benchmark round on the confirmed golden set (OQ-036) | `evals` | open: the owner confirmed the golden set on 2026-12-14 without changes (all 33 entries), so the benchmark round can run (ADR 0138). The configured model meets the bar of 0.70: 84.8 / 84.8 / 90.9 % for EUR 0.64 in the [eval job of 2026-12-22](https://github.com/SolarnodeCC/didactic-octo-barnacle/actions/runs/51020989067). The round with both candidates ran the same day ([results](../test/wp5-benchmark-round-results.md)): Gemma 81.8 / 84.8 / 84.8 %, DeepSeek 90.9 / 87.9 / 90.9 %. ADR 0192 proposes Gemma, the cheapest that qualifies. Open: the owner accepts ADR 0192 and the eval job of its pull request passes |
| Evidence and adversarial set on every agent (WP6) | The evidence check of REQ-AGENT-008 AC1 and the adversarial set for the six agents | CI, `evals` | open: built on 2026-12-14 (ADR 0150), with the evidence check and the delimiter check in CI; the round with `--injection` on the configured models is still to run, with `Benchmark round` (ADR 0187, [design](design.md#evidence-and-untrusted-input)) |
| Evals on pull requests (WP7) | A pull request that changes a prompt runs the evals of the affected agents (REQ-TEST-004) | CI, `evals` | done: on 2026-12-07 the pull request of ADR 0143 ran six steps on their configured models after the owner approved the `evals` deployment, and every run met its threshold: triage 86.8 / 86.8 / 87.9 %, extraction 87.2 % in all three, Research Analyst 90.9 / 84.8 / 90.9 %, Problem Discovery 78.8 / 78.8 / 75.8 %, Relevance 81.8 / 84.8 / 78.8 %, Startup Generator 90.9 / 87.9 / 90.9 %, for EUR 1.40 in all ([AI evals](../test/ai-evals.md#when-evals-run)). `eval-gate` is a required check of `main` since 2026-12-07 |
| Golden sets confirmed by the owner (WP7) | Each entry of the six sets confirmed (REQ-TEST-005 AC2) | repository | done: Research Analyst and Relevance confirmed on 2026-11-13 (ADR 0099) and Problem Discovery on 2026-11-14 (ADR 0108), recorded as `confirmedBy` and `confirmedOn` on all 99 entries on 2026-12-14; Market Analysis, Competition, and Startup Generator confirmed by the owner on 2026-12-14 without changes and recorded on all 99 entries. `scripts/check-golden-sets.py` counts 31/31 for each of the six sets, after [ADR 0195](../decisions/0195-owner-review-of-the-triage-and-extraction-labels.md) removed two entries from each |
| Review of agent output (WP8) | A corrected review exports a draft entry that passes `scripts/check-golden-sets.py` | staging | built on 2026-12-14 (REQ-REV-010 insights, REQ-REV-011 drafts; an integration test runs the check on a draft); open until a staging review exports one, and REQ-REV-009 is open |
| Opportunity ID in log lines (WP9) | Log lines of the candidate pipeline carry the opportunity ID (REQ-NFR-008 AC1) | staging | built on 2026-12-14: `candidate.step_done`, `candidate.step_failed`, and `candidate.pipeline_done` carry the pipeline run, candidate, publication, and opportunity IDs (integration test in `apps/pipeline/src/candidate/pipeline.int.test.ts`); open until the log lines of a staging run are read; the first runs were on 2026-12-27 |
| Complete outputs for the golden set within the cost target (WP9) | The pipeline on the golden set in staging; the cost per complete opportunity against at most EUR 2 | staging | open: the run on the golden set. The daily rollout (ADR 0196) runs in staging since 2026-12-27: its first 20 opportunities are complete at EUR 0.057 each on average and EUR 0.078 at most, against EUR 2 ([first candidate day](#first-candidate-day-in-staging)). Those candidates came from the daily selection, not from the golden set |

## First candidate day in staging

Read from staging D1 on 2026-12-28 at 11:30 UTC. The admission of 2026-12-27 queued 20 candidates, the daily limit of [ADR 0196](../decisions/0196-daily-candidate-runs-in-staging.md), and they ran from 11:25 to 11:46 UTC.

| Measure | Result |
|---|---|
| Complete on the day itself | 18 of 20 |
| Incomplete | 2, both on Competition: every attempt gave a competitor address that is not in the search results ([ADR 0201](../decisions/0201-competitor-address-from-the-cited-result.md)) |
| Re-driven on 2026-12-28 (REQ-AGENT-016 AC1) | 2, from Competition on; the four steps before it kept their output of 2026-12-27. Both were complete at 11:02 UTC |
| Complete after the re-drive | 20 of 20, each with the output of all six agents and a score |
| Cost per complete opportunity | EUR 0.057 on average, from EUR 0.052 to EUR 0.078, refused attempts and the re-drive included |
| Scores | 12 Medium (41 to 59) and 8 Low (18 to 39); none High |

This does not show the quality of the outputs: nobody has reviewed them yet. The review tool can take verdicts on them since REQ-REV-012 (ADR 0208).

## Phase 3 requirements

Every phase 3 requirement stays `planned` or `in-progress` until the evidence above closes its last acceptance criterion; it is then set to `done` in the pull request that adds that evidence, as in [phase 2](../phase-2/exit-evidence.md#phase-2-requirements).

| Requirement | Closed by |
|---|---|
| REQ-AGENT-001, REQ-AGENT-002, REQ-AGENT-006 | WP3 eval, and the golden-set run of WP9 |
| REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013 | The WP4 benchmark round |
| REQ-AGENT-005, REQ-AGENT-015 | The WP5 benchmark round |
| REQ-AGENT-007, REQ-AGENT-009, REQ-AGENT-010, REQ-AGENT-011, REQ-AGENT-014 | The WP2 exit and the golden-set run of WP9 |
| REQ-AGENT-012 | The WP2 exit and the concurrency section of a staging run report |
| REQ-AGENT-016 | The WP2 exit test; AC4 (admin rerun) is tested in `apps/pipeline/src/recovery/candidate-redrive.int.test.ts` |
| REQ-AGENT-008, REQ-NFR-006 | The WP6 exit |
| REQ-TEST-004, REQ-TEST-005 | The WP7 exit |
| REQ-REV-009, REQ-REV-010, REQ-REV-011 | The WP8 exit |
| REQ-REV-012 | A verdict on an agent output in the staging review tool |
| REQ-REV-013, REQ-REV-014 | A week of judged samples on staging within the judge budget, and verdicts on their cases |
| REQ-REV-015 | The first error pattern on staging opens one issue |
| REQ-REV-016 | The first confirmed case on staging arrives in a draft pull request |
| REQ-NFR-008 | WP9 log lines |
