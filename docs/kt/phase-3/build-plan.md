---
title: Phase 3 build plan
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-AGENT-001, REQ-AGENT-002, REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-005, REQ-AGENT-006, REQ-AGENT-007, REQ-AGENT-008, REQ-AGENT-009, REQ-AGENT-010, REQ-AGENT-011, REQ-AGENT-012, REQ-AGENT-013, REQ-AGENT-014, REQ-AGENT-015, REQ-AGENT-016, REQ-NFR-006, REQ-NFR-008, REQ-TEST-002, REQ-TEST-004, REQ-TEST-005, REQ-REV-009, REQ-REV-010, REQ-REV-011, REQ-REV-012, REQ-REV-013, REQ-REV-014, REQ-REV-015, REQ-REV-016]
---

# Phase 3 build plan

Ten work packages. Each one is a pull request or a short series, and names its REQ-IDs. The gates and the order are in [dependencies](dependencies.md). Tests are named after the requirement they verify (`check:traceability`). Each agent follows the same pattern as triage and extraction in phase 2: first a prompt, a contract test on stubbed output, and a golden set with its threshold fixed in advance, and only then a live run in the `evals` environment.

| WP | Name | Requirements | Gate |
|---|---|---|---|
| WP0 | Readiness | (documents) | none |
| WP1 | Search tool on Tavily | REQ-AGENT-013 | none: gate-enabling |
| WP2 | Real orchestration | REQ-AGENT-007, REQ-AGENT-009, REQ-AGENT-010, REQ-AGENT-011, REQ-AGENT-012, REQ-AGENT-014, REQ-AGENT-016 | phase 2 exit |
| WP3 | Research Analyst, Problem Discovery, Relevance | REQ-AGENT-001, REQ-AGENT-002, REQ-AGENT-006 | phase 2 exit |
| WP4 | Market Analysis and Competition | REQ-AGENT-003, REQ-AGENT-004 | WP1, OQ-036 for both agents |
| WP5 | Startup Generator and validation brief | REQ-AGENT-005, REQ-AGENT-015 | WP4, OQ-036 for the agent |
| WP6 | Evidence checks and untrusted input | REQ-AGENT-008, REQ-NFR-006 | phase 2 exit |
| WP7 | Golden sets and evals in pull requests | REQ-TEST-004, REQ-TEST-005, REQ-TEST-002 | none: gate-enabling |
| WP8 | Review tool extensions | REQ-REV-009, REQ-REV-010, REQ-REV-011, REQ-REV-012, REQ-REV-013, REQ-REV-014, REQ-REV-015, REQ-REV-016 | phase 2 exit |
| WP9 | Exit | REQ-NFR-008, phase 3 exit | all of the above |

## WP0: Readiness

- Write the missing plan files (solution, design, schema, exit evidence), then approve this plan.
- Re-review the [agent requirements](../requirements/agents/README.md), `requirements/testing.md`, and the six agent documents in `agents/` against the models chosen since 2026-11-07 (ADR 0096 to ADR 0111).
- Split the agent requirements into a directory by topic: done on 2026-12-06.
- Done on 2026-12-06: the [solution](solution.md), [design](design.md), [schema](schema.md), and [exit evidence](exit-evidence.md); the six agent documents re-reviewed against ADRs 0093 to 0138, with the models, prompts, and thresholds in the [agents index](../agents/README.md#models-prompts-and-thresholds); the gate table with an owner and a target per gate.
- **Exit:** every phase 3 document is `approved`, and the gates in [dependencies](dependencies.md) have an owner and a date.

## WP1: Search tool on Tavily

- Tavily is the provider, chosen without a comparison (ADR 0126, closes OQ-033).
- `agents/market` holds the search tool: `tavilySearch` calls the Tavily REST API with `fetch`, and `createSearchTool` bounds the calls per run, checks the budget, and records each call as a `model_call` row with `call_kind` `search`. `delimitSearchResults` in `packages/prompts` marks the results as untrusted data.
- Built on 2026-11-28 for REQ-AGENT-013 AC1, AC2, AC3, and AC5. AC4 (a competitor `Verified` only when a result supports it) is checked by the Competition agent in WP4.
- **Exit:** the tool passes its tests with no live calls (REQ-TEST-003), and WP4 uses it.

## WP2: Real orchestration

- Replace the stub steps of the thin slice's `CandidateWorkflow` with real agent steps, keeping the step interface that REQ-PROC-007 AC4 tests.
- Add contract-failure handling, structured output and repair through `callModel`, pinned model versions, and the global concurrency limit (ADR 0017).
- Add automatic recovery of candidate runs, using the limits of REQ-PROC-010.
- Three pull requests (owner, 2026-12-04). The first, on 2026-12-04, builds the real steps of every agent with a prompt, the pinned agent models and their check, step retries off, and the re-drive record of a failed step ([ADR 0134](../decisions/0134-real-candidate-steps.md)). Market Analysis and Competition run on the Research Analyst model, provisional until the WP4 benchmark.
- The second adds the global model-call limit: the `ModelLimiter` Durable Object, a slot per provider call in `callModel`, and the peak concurrency and wait in the run report ([ADR 0135](../decisions/0135-model-call-limit-in-a-durable-object.md)).
- The third re-drives failed and budget-deferred candidate runs from the daily cron, as a new Workflow instance of the same run, within the REQ-PROC-010 limits, and adds the exit test ([ADR 0136](../decisions/0136-candidate-redrive.md)). The admin rerun (REQ-AGENT-016 AC4) waits for the admin tools.
- **Exit:** a candidate runs through every real step on stubbed models, and a failed step is re-driven within its limits.

## WP3: Research Analyst, Problem Discovery, Relevance

- Prompts and models from the analysis benchmark rounds: Problem Discovery (ADR 0111), Relevance (ADR 0106), and Research Analyst, which is provisional (ADR 0107) and is rerun to confirm it.
- The golden sets in `agents/analysis/evals` (33 entries each) and their thresholds are already in place.
- First run in `evals` on 2026-12-05, through the AI Gateway `roi-evals` ([results](../test/analysis-evals-wp3-results.md)). Problem Discovery and Relevance meet their thresholds. Research Analyst was one entry short in one run of three on `research-analyst@2`. On `research-analyst@3`, with three Novelty rules, it passes 81.8 / 90.9 / 78.8 % ([ADR 0137](../decisions/0137-research-analyst-novelty-calibration.md)). Every analysis agent meets its threshold, so the WP3 exit is met.
- **Exit:** each agent meets its threshold in the `evals` environment.

## WP4: Market Analysis and Competition

- Golden sets and thresholds first (REQ-TEST-005), then a benchmark round that picks the model of each agent (OQ-036) and the judge where one is needed (OQ-020).
- Both agents use the search tool of WP1 for sourced figures and verified competitors (ADR 0013).
- Built on 2026-12-03 ([ADR 0129](../decisions/0129-market-and-competition-search-in-two-steps.md)): the two-step search flow and its prompts, the `Source` field and its contract rules, 132 recorded searches, golden sets of 33 entries each with labels drafted by Claude, and the eval runner on code checks only, which answers OQ-020 for both agents. REQ-AGENT-013 AC4 is checked by both evals.
- Labels cross-checked blind on 2026-12-04, and the owner decided the SAM, Saturation, and competitor readings ([ADR 0130](../decisions/0130-market-golden-set-blind-cross-check.md)).
- The owner confirmed all 66 entries on 2026-12-14 without changes.
- The benchmark step of both agents, built on 2026-12-16 ([ADR 0179](../decisions/0179-market-and-competition-benchmark-step.md)): `roi-benchmark --step market` replays the recorded searches and reports the failed checks per run; the eval job of pull requests runs both. Next: the round on the AI Gateway `roi-evals` picks each agent's model (OQ-036).
- The round ran on 2026-12-16 and 2026-12-17 ([ADR 0183](../decisions/0183-wp4-round-selects-the-market-analysis-model.md), [results](../test/wp4-benchmark-round-results.md)): Market Analysis meets its threshold on DeepSeek, which is now its chosen model; Competition does not on either candidate, because both mark competitors `Verified` that the cited result does not support, so it keeps its provisional model.
- Round two ran on 2026-12-17 on `market-analysis@2` and `competition@2` ([ADR 0184](../decisions/0184-wp4-round-two-on-the-second-prompts.md), [results](../test/wp4-benchmark-round-two-results.md)): Market Analysis still passes on DeepSeek; on Competition, Gemma passes two runs and is one entry short in the third, and DeepSeek passes none. The owner kept the labels and made Gemma Competition's provisional model.
- Rounds three and four ran on 2026-12-17 on `competition@3` and `competition@4` ([ADR 0185](../decisions/0185-wp4-competition-selects-gemma-on-competition-four.md), [results](../test/wp4-competition-rounds-three-and-four-results.md)): Gemma meets the threshold on `competition@4` in every run (75.8 / 84.8 / 81.8 %) and is Competition's chosen model. The eval job of [#328](https://github.com/SolarnodeCC/didactic-octo-barnacle/pull/328) on 2026-12-21 met the threshold in every run: Market Analysis 78.8 / 81.8 / 84.8 %, Competition 78.8 % in all three. ADR 0183 to ADR 0185 were accepted by that merge, so the WP4 exit is met ([exit evidence](exit-evidence.md)).
- **Exit:** each agent meets its threshold.

## WP5: Startup Generator and validation brief

- Same pattern as WP4. The agent writes the brief of the evidence-level design (ADR 0040).
- Built on 2026-12-05 ([ADR 0138](../decisions/0138-startup-generator-evals-on-code-checks.md)): the prompt `startup-generator@1`, a golden set of 33 entries on frozen inputs from the analysis and market labels with a handoff drafted by Claude, the eval runner on code checks with a report-only rubric judge, and the benchmark step `startup-generator`.
- The candidate pipeline runs the real `startup_generator` step since 2026-12-05, on DeepSeek, provisional until the round as for WP4 ([defaults](../architecture/defaults.md)). The step reads the five earlier outputs and stores no evidence for the brief (REQ-AGENT-015 AC2).
- A live smoke run on 2026-12-05 (3 entries, 1 run, DeepSeek, AI Gateway `roi-evals`) passed 3 of 3 entries for EUR 0.019, at about 38 s per call. The three judge calls failed with a provider error, because the gateway's Anthropic route has no Unified Billing credit; they are reported only (ADR 0138).
- The owner confirmed all 33 entries on 2026-12-14 without changes. Next: a benchmark round on the AI Gateway `roi-evals` picks the model (OQ-036).
- The round ran on 2026-12-22 ([ADR 0192](../decisions/0192-wp5-round-selects-the-startup-generator-model.md), [results](../test/wp5-benchmark-round-results.md)): both candidates meet the threshold in every run, and the ADR proposes Gemma with thinking off, the cheapest.
- **Exit:** the agent meets its threshold.

## WP6: Evidence checks and untrusted input

- Every claim carries the evidence that REQ-AGENT-008 asks for. Publication and search text stays delimited and treated as untrusted. The hard checks and the adversarial set of ADR 0122 run on every agent.
- Built on 2026-12-14 ([ADR 0150](../decisions/0150-evidence-check-and-adversarial-sets-for-every-agent.md)): the evidence check on every envelope, the delimiter check on every agent output, and the adversarial sets of the six agents with two new payloads. The reference example now cites `Novelty` and has evidence for `Gap`.
- **Exit:** the adversarial set passes for every agent.

## WP7: Golden sets and evals in pull requests

- A golden set of at least 20 entries per analysis agent, covering the eight industries, with each entry confirmed by the owner (ADR 0072). Extend `scripts/check-golden-sets.py` to cover them.
- An evals CI job for pull requests from this repository that change prompts, model configuration, or an agent, in the `evals` environment (ADR 0006). The job blocks a merge below threshold.
- Contract tests for every analysis agent (REQ-TEST-002 AC3).
- Built on 2026-12-06 ([ADR 0143](../decisions/0143-eval-job-on-pull-requests.md)): `.github/workflows/evals.yml` runs the affected steps on their configured models with `roi-benchmark --gate --no-judge`, and the `eval-gate` check blocks a merge below threshold. Golden entries take `confirmedBy` and `confirmedOn`, which `scripts/check-golden-sets.py` checks and counts. The owner creates the `evals` environment and makes `eval-gate` required.
- **Exit:** a pull request that changes a prompt runs the evals of the affected agents.

## WP8: Review tool extensions

- Quotes shown in full-text context, review insights, and golden-set drafts from reviewed output. These moved from phase 2 by ADR 0125.
- Review insights (REQ-REV-010) built on 2026-12-14: `GET /api/review/insights` gives agreement per week, step, prompt version, and stratum, and error tags per step and prompt version with up to three example publications; the Stats page shows both.
- Golden-set drafts (REQ-REV-011) built on 2026-12-14: once every target of an arXiv publication has a verdict, `GET /api/review/publications/{id}/golden-draft?triage=N&extraction=M` returns its fixture and its triage and extraction entries with the corrected values, or refuses with every problem. Candidates judged incorrect without a correction are left out; the entries carry no `confirmedBy`. An integration test runs `scripts/check-golden-sets.py` on a draft. Quotes in full-text context (REQ-REV-009) stay open: they need the stored text in the review Worker.
- Confirmed cases (REQ-REV-016, ADR 0211) built on 2026-12-30: the owner confirms the labels of a reviewed publication in the review tool, and the weekly workflow `Golden cases` proposes at most five in one draft pull request.
- Review of agent output (REQ-REV-012) built on 2026-12-30 ([ADR 0208](../decisions/0208-review-of-agent-output.md)): verdicts, tags per agent, and a corrected text on the output of the six agents, stored in `agent_output_review`.
- Live judge and daily cases (REQ-REV-013, REQ-REV-014) built on 2026-12-30 ([ADR 0209](../decisions/0209-live-judge-and-daily-cases.md)): a Workers AI model judges about 50 outputs a day, and Today shows five cases picked from user signals, the judge, checks, and one at random.
- Error patterns (REQ-REV-015) built on 2026-12-30 ([ADR 0210](../decisions/0210-error-pattern-opens-one-issue.md)): the same error on three publications opens one issue.
- **Exit:** a corrected review exports a draft entry that passes `scripts/check-golden-sets.py`.

## WP9: Exit

- Log lines of the candidate pipeline carry the opportunity ID. This closes REQ-NFR-008 AC1 (ADR 0125). Built on 2026-12-14: each step logs `candidate.step_done` or `candidate.step_failed`, and the run `candidate.pipeline_done`, with the pipeline run, candidate, publication, and opportunity IDs and never publication text.
- Run the pipeline on the golden set. Record the cost per complete opportunity against the target of the [overview](../overview.md#success-measures).
- **Exit:** the phase 3 exit criteria of the [roadmap](../roadmap.md#exit-criteria) are met.
