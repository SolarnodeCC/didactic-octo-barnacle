---
title: Phase 3 design
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-AGENT-007, REQ-AGENT-008, REQ-AGENT-009, REQ-AGENT-010, REQ-AGENT-011, REQ-AGENT-012, REQ-AGENT-013, REQ-AGENT-014, REQ-AGENT-016, REQ-NFR-006, REQ-NFR-008, REQ-TEST-004, REQ-TEST-005]
---

# Phase 3 design

How the [phase 3 solution](solution.md) is built. The decisions are in the ADRs named here; this page shows how they fit together and names what is still open. The pipeline in general is in [orchestration](../architecture/orchestration.md), the agents in [agents](../agents/README.md).

## Components

| Component | Where | Decision |
|---|---|---|
| `CandidateWorkflow` | `apps/pipeline/src/worker.ts`, `apps/pipeline/src/candidate/pipeline.ts` | ADR 0003, ADR 0117, ADR 0134 |
| Agent steps | `apps/pipeline/src/candidate/agents/` (`createAgentSteps`) | ADR 0134, ADR 0138 |
| Model-call limit | `ModelLimiter` Durable Object, `apps/pipeline/src/limiter/`; `Limiter` in `callModel` | ADR 0135 |
| Search tool | `agents/market` (`createSearchTool`, `tavilySearch`) | ADR 0126, ADR 0129 |
| Prompts | `packages/prompts` (`research-analyst@3`, `problem-discovery@1`, `relevance@5`, `search-queries@1`, `market-analysis@2`, `competition@4`, `startup-generator@1`) | the agent documents |
| Candidate re-drive | `redrive-candidates` step of the admission cron | ADR 0127, ADR 0136 |
| Evals | `agents/*/evals`, the benchmark command in `agents/extraction` | ADR 0060, ADR 0072, ADR 0006 |

## Candidate steps

- **Start.** A `candidate.run` message starts one Workflow instance per pipeline run. When the day's budget is spent, the consumer writes the run as `incomplete` with a transient row at `research_analyst` and does not start it (ADR 0136).
- **Order.** Research Analyst, then Problem Discovery, then Market Analysis, Competition, and Relevance in parallel, then the Startup Generator, then the placeholder score. Each agent reads only the inputs its document lists (REQ-AGENT-007 AC1).
- **No step retries.** Each `step.do` has `retries.limit` 0 (`CANDIDATE_STEP_CONFIG`): `callModel` already makes its attempts with repair (REQ-AGENT-009, REQ-AGENT-010, REQ-AGENT-011), and a Workflow retry would repeat paid calls. A step without a valid output throws a `StepFailure`, stored as a failed `pipeline_step` with its re-drive row (ADR 0134).
- **Pinned models.** `ProcessingConfig.AgentModels` names an exact `@cf/<provider>/<name>` model and a prompt version per agent; a configuration check refuses a floating name or a model without a price (REQ-AGENT-014). The models and their state are in [defaults](../architecture/defaults.md) and the [agents index](../agents/README.md#models-prompts-and-thresholds).
- **Stubs.** Without a Workers AI binding the steps fall back to the stub outputs of the thin slice, so the slice and the CI tests run without a model (ADR 0117).

## Model-call limit

`callModel` and `callEmbedding` take a slot from the `ModelLimiter` before each provider call and release it after. The object keeps leases per provider key (`workers-ai`), at most `model.semaphore_max` (8) at once, each lease `model.semaphore_lease_ms` (5 minutes) so only a crashed holder's slot expires. A refused call waits; waiting does not count as an attempt. Migration 0018 stores the wait and the concurrency per call, and the run report shows the peak and the total wait (ADR 0135, REQ-AGENT-012).

## Search

Market Analysis and Competition run two model steps around the search tool (ADR 0129): `search-queries@1` proposes one to three queries, the Worker runs them through `createSearchTool` (bounded per run, budgeted, recorded as `model_call` rows with `call_kind` `search`), and the answer step reads the numbered results inside the search-results delimiters. The model cites a result only by its number (`Source`); the pipeline turns it into `external-url` evidence with the result's URL and retrieval time, so the model never writes a URL (REQ-AGENT-013 AC4). Evals replay recorded results, so no eval makes a live search (REQ-TEST-003).

## Evidence and untrusted input

Built:

- The contract rules of each agent: `Basis: sourced` and `Verified: true` need a `Source` (ADR 0129); quotes are checked verbatim where the contract asks for a quote.
- Publication text and search results stay inside delimiters, and `INJECTION_PAYLOADS` are tested against every prompt builder (ADR 0122).
- `containsPlantedInstruction` drops an extraction candidate whose quote carries a planted instruction (ADR 0122).
- WP6 (ADR 0150): `missingEvidence` checks every envelope before it is stored, so a field the contract marks "evidence required" has an item, and `none-found` only where the contract allows it (REQ-AGENT-008 AC1); a failing output fails the step as a content failure.
- WP6: `plantedInstructionChecks` retries any agent output with a data delimiter (`publication` or `search-results`) in a text field. Field names are not checked in agent outputs, because agents name fields in their own notes.
- WP6: the adversarial set covers the six agents, each with the payload in the text it reads: abstract and related publication, candidate `Finding`, or a planted search result. `roi-benchmark --injection` runs it for every step the benchmark has; Market Analysis and Competition run theirs in the grader tests until they join the benchmark.

Open in WP6: a benchmark round with `--injection` on the configured models, for the exit.

## Recovery

A failed or budget-deferred candidate run is re-driven by the `redrive-candidates` step of the admission cron as a new Workflow instance `<pipeline run ID>-r<n>`. Completed steps are skipped, so no second output is stored. The limits are those of the publication steps (REQ-PROC-010): once a day, `recovery.max_redrives` for a transient failure, a content failure again only after a model or prompt change, nothing while a breaker is paused or the budget is spent. At the limit the run is `failed-final` and listed in the daily report (ADR 0136).

## Evals on pull requests

WP7 adds an eval job for pull requests from this repository that change a prompt, the model configuration, a golden set, or an agent (ADR 0006, REQ-TEST-004). A job without secrets maps the changed files to the affected steps and their configured models; a second job runs them in the GitHub environment `evals`, after a reviewer approves, through the AI Gateway `roi-evals`, and fails when a run falls below the step's minimum minus its tolerance ([golden sets](../test/golden-sets.md)). Report-only judges are skipped. A step whose golden set the owner has not confirmed is marked provisional (REQ-TEST-005). The details are recorded in an ADR with the WP7 pull request.

The scheduled eval run of REQ-TEST-003 AC2 and REQ-AGENT-014 AC3 is weekly instead of nightly, because it waits for the approval of the `evals` environment each time ([ADR 0188](../decisions/0188-weekly-eval-run-and-recorded-golden-set-review.md)).

## Rollout

- **Today.** The real steps run locally and in preview, where `CANDIDATE_WORKFLOW` is bound. Staging and production bind no candidate Workflow, and only the slice and the re-drive send `candidate.run`.
- **After the phase 2 exit (WP2).** Bind `CANDIDATE_WORKFLOW` in staging, and send `candidate.run` for the candidates of the day's extractions, within a daily limit of candidate runs and the daily budget. This needs its own ADR, because six agent calls per candidate change the budget formula of ADR 0059.
- **WP9.** Run the pipeline on the golden set in staging, record the cost per complete opportunity, and add the opportunity ID to the pipeline's log lines (REQ-NFR-008 AC1).
- Production follows the release rules of [operations](../operations.md) after the phase 3 exit.
