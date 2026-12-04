---
title: "0134: Real agent steps in the candidate Workflow"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-04
related: [REQ-AGENT-001, REQ-AGENT-002, REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-006, REQ-AGENT-007, REQ-AGENT-009, REQ-AGENT-013, REQ-AGENT-014, REQ-AGENT-016, REQ-PROC-007, REQ-PROC-010]
---

# 0134: Real agent steps in the candidate Workflow

- Decision status: Accepted
- Date: 2026-12-04
- Builds on: [ADR 0117](0117-thin-slice-runs-in-process.md), [ADR 0129](0129-market-and-competition-search-in-two-steps.md), [ADR 0063](0063-automatic-recovery-without-an-admin.md)
- Changes: `apps/pipeline/src/candidate/agents/`, `ProcessingConfig.AgentModels`, the price table version, and the Worker wiring. This is the first of three WP2 pull requests; the concurrency limit (REQ-AGENT-012) and the candidate re-drive (REQ-AGENT-016) follow.

## Context

The thin slice runs the candidate Workflow on stub steps (ADR 0117). The prompts of five agents exist in `packages/prompts`, and Problem Discovery, Relevance, and Research Analyst have a chosen model. Market Analysis and Competition have golden sets but no benchmark round yet. The Startup Generator has no prompt.

## Decision

- **Real steps where Workers AI is bound.** `createAgentSteps` builds Research Analyst, Problem Discovery, Market Analysis, Competition, and Relevance on `callModel`. The registry has the stubs' shape, so the pipeline does not change (REQ-PROC-007 AC4). Without the `AI` binding, the Worker keeps the stub steps. The Startup Generator stays a stub until WP5.
- **Inputs.** Each agent reads what its document lists (REQ-AGENT-007 AC1):
  - Research Analyst gets the ten nearest publications from the current embedding index, never the publication itself. A related ID it was not given fails the attempt with a retry message.
  - Problem Discovery cites the candidate's evidence quote, which extraction already checked.
  - Market Analysis and Competition run the two steps of ADR 0129 with the same model: `search-queries@1`, at most three searches, then the answer. A `Source` beyond the results given fails the attempt. A cited result becomes `external-url` evidence with its URL and retrieval time.
  - A competitor's `Url` is model text drawn from live web content. The contract accepts only an `https` address of at most 2048 characters. The step also fails the attempt, with a retry message, when the address is not in the results given, as a result's URL or verbatim in its title or snippet. A link the model invents, or one an injected result plants, is never stored.
- **Provisional models.** Market Analysis and Competition run on `@cf/deepseek-ai/deepseek-v4.1-flash-1017` until the WP4 benchmark replaces it (owner, 2026-12-04), as Research Analyst does (ADR 0107).
- **Pinned models.** A configuration check rejects a model that is not an exact `@cf/<provider>/<name>` ID, ends in a floating suffix such as `-latest`, or has no price in the configured price table (REQ-AGENT-014 AC1). The price table moves to `2026-11-28`, which has the search prices.
- **No Workflow step retries.** Each `step.do` sets `retries.limit` to 0. `callModel` already makes its attempts, and a Workflow retry would repeat paid calls. A step that ends without an output throws a `StepFailure` with its reason. The pipeline stores the failed step and, in the same batch, a `redrive` row for the candidate. `invalid-output` is a content failure, and any other reason is transient. Any other error, such as a failed database write or an envelope that fails its check, is also recorded as transient, without a model or prompt, so no failed candidate is left without a re-drive. `recovery.max_redrives` still bounds it. The daily re-drive (REQ-AGENT-016) reads those rows in the third pull request. A failed neighbour search is transient too: it is an embedding fault, not the Research Analyst's answer.
- **Parallel steps finish together.** Market Analysis, Competition, and Relevance run with `Promise.allSettled`. A failure ends the run only after its siblings have stored their outputs, so a re-drive repeats only the failed step's calls.
- **Search failures.** No search key, or every query failing, fails the step as a provider error. A spent budget fails it as `budget-exhausted`. A single failed query is skipped.

## Consequences

- `SEARCH_PROVIDER_API_KEY` must be set wherever the candidate Workflow runs with Workers AI, or Market Analysis and Competition fail.
- The envelope records the output mode and repairs of the call instead of fixed values. For Market Analysis and Competition, `Attempts` counts the answer call only, not the `search-queries` call, whose attempts are in its usage records.
- A failed candidate stays incomplete and unscored until the re-drive of the third pull request runs it again.
