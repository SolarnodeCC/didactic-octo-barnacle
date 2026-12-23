---
title: Test strategy
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-TEST-001, REQ-TEST-002, REQ-TEST-003, REQ-TEST-004, REQ-TEST-005, REQ-TEST-006]
---

# Test strategy

## Goals

- Prove that every requirement in [requirements](../requirements/README.md) is met, with a test or a named review.
- Catch regressions in agent output, which is not deterministic, without making CI flaky.
- Keep pull request CI fast, free of secrets, and independent of external services.

## Principles

- **Requirements first.** Every test names the REQ-ID it verifies (REQ-TEST-001), for example a Vitest case named `REQ-SCORE-002: maps 69 to Medium`.
- **Deterministic where possible.** Scoring, parsing, and storage are plain code and get exact assertions. Only model output needs evals.
- **No live calls in unit, integration, and contract tests** (REQ-TEST-003). Academic APIs use recorded fixtures; model calls are stubbed. Live evals run in a separate eval job for prompt and model changes and weekly (ADR 0006, ADR 0188).
- **Contracts before quality.** Agent output must always match its contract (REQ-TEST-002). Output quality is measured with evals against thresholds (REQ-TEST-004, REQ-TEST-005, REQ-TEST-006).
- **Tests live next to the code** they test, inside each app, agent, or package.

## Documents

- [Test levels](levels.md): unit, integration, contract, and end-to-end tests, and the tools for each.
- [AI evals](ai-evals.md): golden sets, scoring of model output, thresholds, and prompt regression.
- [Golden sets](golden-sets.md): reviewer slots (OQ-015), sizes, item format, and threshold files.
- [Model benchmark plan](model-benchmark-plan.md): how the model of each agent is chosen by measurement (OQ-036).
- [Benchmark round one run plan](benchmark-round-one.md): calls, cost, steps, and needs of the first run for triage and extraction.
- [Benchmark round one results](benchmark-round-one-results.md): pass rates, failure patterns, and cost of round one (ADR 0082).
- [Benchmark round two results](benchmark-round-two-results.md): pass rates, failure patterns, and cost of round two (ADR 0088).
- [Benchmark round three results](benchmark-round-three-results.md): pass rates, failure patterns, and cost of round three (ADR 0091).
- [Embedding benchmark round one results](embedding-benchmark-round-one-results.md): recall at 10 of five embedding models; the labels, not the model, limit recall (ADR 0010).
- [Analysis benchmark round one results](analysis-benchmark-round-one-results.md): Research Analyst, Problem Discovery, and Relevance on two candidates (ADR 0096).
- [Analysis benchmark round two results](analysis-benchmark-round-two-results.md): Research Analyst and Relevance after the label review (ADR 0100).
- [Analysis benchmark round three results](analysis-benchmark-round-three-results.md): Research Analyst and Relevance on `research-analyst@2` and `relevance@3` (ADR 0101).
- [Analysis benchmark round four results](analysis-benchmark-round-four-results.md): Relevance on `relevance@4`, with the effort check scored within one level (ADR 0103).
- [Analysis benchmark round five results](analysis-benchmark-round-five-results.md): Relevance on `relevance@5`; DeepSeek is chosen (ADR 0106).
- [Analysis benchmark round six results](analysis-benchmark-round-six-results.md): Research Analyst on `research-analyst@2`; DeepSeek is chosen provisionally (ADR 0107).
- [Analysis evals for WP3](analysis-evals-wp3-results.md): the configured analysis models in `evals` through `roi-evals`; Problem Discovery and Relevance meet their thresholds, Research Analyst is one entry short.
- [WP4 benchmark round results](wp4-benchmark-round-results.md): Market Analysis and Competition on their recorded searches; DeepSeek is chosen for Market Analysis, Competition stays open (ADR 0183).
- [WP4 benchmark round two results](wp4-benchmark-round-two-results.md): both agents on `market-analysis@2` and `competition@2`; Competition is one entry short on Gemma (ADR 0184).
- [WP4 Competition rounds three and four results](wp4-competition-rounds-three-and-four-results.md): Competition on `competition@3` and `competition@4`; Gemma is chosen (ADR 0185). The eval job of #328 then met both thresholds in every run.
- [WP5 benchmark round results](wp5-benchmark-round-results.md): Startup Generator on two candidates; both meet the threshold and Gemma is proposed (ADR 0192).
- [Running a model benchmark round](model-benchmark-run.md): the `roi-benchmark` command, its credentials, budget, and output.
- [Test data](test-data.md): fixtures, golden sets, and privacy rules.
- [CI gates](ci-gates.md): which checks block a merge in each roadmap phase.
- [Named reviews](named-reviews.md): requirements verified by a named review or CI script (REQ-TEST-001).

## Beyond functional tests

| Concern | How it is tested | Requirement |
|---|---|---|
| Prompt injection | Fixtures with instructions hidden in abstracts and full text, in contract tests | REQ-NFR-006 |
| Evidence | Quotes are checked against the input text in contract tests and evals | REQ-AGENT-008 |
| Data quality | Ingestion run reports count incomplete records, duplicates flagged for review, and failed PDFs | REQ-NFR-008 |
| Live output quality | The daily quality section is built from seeded rows, and a drift alert is checked against a seeded 14-day baseline | REQ-NFR-023 |
| Cost | Budget stop tested with a stubbed gateway; eval runs report cost | REQ-NFR-005 |
| Usage records | Model call records checked against stubbed gateway totals | REQ-NFR-011 |
| Output repair | Unit tests of the repair function and contract tests with malformed responses | REQ-AGENT-011 |
| Concurrency | A stubbed gateway records concurrent calls and checks the limit | REQ-AGENT-012 |
| Throughput | Load test of a generated day on the real consumers with stubbed models on a virtual clock (ADR 0118) | REQ-NFR-010 |
| Accessibility | Automated accessibility check in the end-to-end tests | REQ-DASH-006 |
| Access control | End-to-end test of unauthenticated requests | REQ-NFR-007 |
| Accounts | End-to-end tests of the invitation, create-account, settings, and sign-in flows with a stubbed Resend, including a link opened by a mail scanner; integration tests of token expiry, reuse, and rate limits | REQ-ACC-001 to REQ-ACC-011 |

## Responsibilities

| Role | Responsibility |
|---|---|
| Author of a pull request | Adds or updates tests for the requirements it touches and names the REQ-IDs in the pull request. |
| Reviewer | Checks that the named requirements are met and that the tests prove the acceptance criteria. |
| Code owner of `docs/kt` | Approves changes to requirements, eval thresholds, and golden sets. |

## Current state

`packages/models`, `apps/pipeline`, and `infrastructure/cloudflare` have unit tests (`*.test.ts`). `apps/pipeline` and `infrastructure/cloudflare` also have integration tests (`*.int.test.ts`) that run in Node with in-memory stand-ins. Every Vitest project loads the network guard `test-support/no-network.ts`. `agents/*/evals` holds golden sets and thresholds, and `agents/extraction` has a model-free eval runner for triage and extraction; live eval runs wait for the model-call helper (WP2 of the [phase 2 build plan](../phase-2/build-plan.md)). CI runs the configuration, KT, golden-set, and hardening checks; the unit tests, the integration tests, and a coverage report; the tests of the check scripts; and the traceability check (see [CI gates](ci-gates.md)). The test tools are decided in ADR 0008 and ADR 0043.
