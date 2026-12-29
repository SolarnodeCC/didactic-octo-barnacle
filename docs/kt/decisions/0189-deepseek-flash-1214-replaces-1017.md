---
title: "0189: DeepSeek V4.1 Flash 1214 replaces 1017 before Workers AI aliases it"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-AGENT-014, REQ-TEST-004, REQ-NFR-011]
---

# 0189: DeepSeek V4.1 Flash 1214 replaces 1017 before Workers AI aliases it

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-22
- Changes: the model of extraction (ADR 0091), Research Analyst (ADR 0137), Relevance (ADR 0106), and Market Analysis (ADR 0183)

## Context

Five steps were pinned to `@cf/deepseek-ai/deepseek-v4.1-flash-1017`. Cloudflare released `@cf/deepseek-ai/deepseek-v4.1-flash-1214` on 2026-12-14 and announced that from 2026-12-28 requests to `1017` are served by `1214` ([changelog](https://developers.cloudflare.com/changelog/post/2026-12-14-deepseek-v4.1-flash-1214-workers-ai/)). The model catalog lists 2026-12-28 as the planned deprecation date of `1017`.

Calls would not fail. The model behind the pinned name would change without an eval, and the envelope would store a version that did not answer. REQ-AGENT-014 excludes both: a version change goes through the evals (AC2), and a retired model is replaced before its date (AC4).

## Options considered

1. **Pin `1214` now, through the evals of a pull request.** The change is measured before the date, and `1017` still answers if it has to be undone until then.
2. **Wait for the alias.** No work, but an unmeasured change and wrong version records.
3. **Move the five steps to `gemma-4-26b-a4b-it`.** It is already configured for three steps, but it lost to DeepSeek in the rounds that chose these models.

## Decision

Option 1.

- Extraction, Research Analyst, Relevance, and Market Analysis use `@cf/deepseek-ai/deepseek-v4.1-flash-1214` with the same prompts, reasoning, and output mode. The benchmark candidates change with them. The fifth step, the Startup Generator, moves to Gemma in the same pull request ([ADR 0192](0192-wp5-round-selects-the-startup-generator-model.md)).
- Price table `2026-12-22` adds `1214` at the prices of `1017` and keeps every other row, so old records keep their cost basis.
- The eval job of the pull request (ADR 0143) runs every step. A step below its threshold minus its tolerance blocks the merge. That step then needs its own decision before 2026-12-28.

## Consequences

- Until the pull request merges, staging runs on `1017`. From 2026-12-28 it runs on `1214` under the old name.
- Eval results recorded before this change were measured on `1017` and are not evidence for `1214`.
- The rate limit of 20 requests per minute is the same for both releases, so the pacing of extraction does not change.

## Results of the eval job

The eval job of the pull request ran on 2026-12-22 ([run](https://github.com/SolarnodeCC/didactic-octo-barnacle/actions/runs/51139378115), commit `e790192`). Every run of every step met its threshold minus its tolerance. The eight steps cost EUR 1.11 together.

| Step on `1214` | Pass rate per run |
|---|---|
| Extraction | 92.3 / 87.2 / 84.6 % |
| Research Analyst | 78.8 / 81.8 / 72.7 % |
| Relevance | 81.8 / 81.8 / 81.8 % |
| Market Analysis | 78.8 / 84.8 / 84.8 % |
