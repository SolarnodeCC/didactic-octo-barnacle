---
title: Phase 3 solution
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-AGENT-001, REQ-AGENT-002, REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-005, REQ-AGENT-006, REQ-AGENT-007, REQ-AGENT-008, REQ-AGENT-009, REQ-AGENT-010, REQ-AGENT-011, REQ-AGENT-012, REQ-AGENT-013, REQ-AGENT-014, REQ-AGENT-015, REQ-AGENT-016, REQ-NFR-006, REQ-NFR-008, REQ-TEST-002, REQ-TEST-004, REQ-TEST-005, REQ-REV-009, REQ-REV-010, REQ-REV-011, REQ-REV-012, REQ-REV-013, REQ-REV-014, REQ-REV-015, REQ-REV-016]
---

# Phase 3 solution

## Outcome

Phase 2 turns publications into quoted candidates. Phase 3 turns each candidate into a complete opportunity: six agents read it in turn, each returns a typed, evidence-backed output, and the pipeline stores the outputs and their evidence so that phase 4 can score and show them. Every agent is measured against a golden set that the owner confirmed, and a pull request that changes a prompt or a model runs those evals before it can merge.

Phase 3 is done when the [exit criteria](../roadmap.md#exit-criteria) hold: every agent meets the eval threshold fixed before its first run, and the pipeline produces complete, evidence-backed outputs for the golden set within the cost per complete opportunity of the [overview](../overview.md#success-measures) (at most EUR 2 until the budget is calibrated, ADR 0023).

## Data flow

```mermaid
flowchart LR
  C[Candidate from extraction] --> Q[candidate.run message]
  Q --> W[CandidateWorkflow, one instance per pipeline run]
  W --> RA[Research Analyst]
  RA --> PD[Problem Discovery]
  PD --> MA[Market Analysis]
  PD --> CO[Competition]
  PD --> RE[Relevance]
  MA --> SG[Startup Generator]
  CO --> SG
  RE --> SG
  SG --> S[Score, model v1 from phase 4 WP1]
  S --> O[(opportunity, agent_output, evidence)]
```

- One `CandidateWorkflow` instance runs per pipeline run, with one durable step per agent (ADR 0003, ADR 0134). Market Analysis, Competition, and Relevance run in parallel after Problem Discovery; the Startup Generator reads the five earlier outputs.
- Every model call goes through `callModel`, AI Gateway, the global model-call limit (ADR 0135), and the daily budget (REQ-NFR-005). Market Analysis and Competition search through the Tavily tool in two steps (ADR 0129).
- A failed step stops the run as `incomplete`; the daily admission cron re-drives it within the limits of REQ-PROC-010 (ADR 0136).
- Scoring used the placeholder model `placeholder-0` until phase 4 WP1 wired in the scoring engine with score model `v1` (ADR 0151).

## Scope

| Area | Requirements | What is built |
|---|---|---|
| Analysis agents | REQ-AGENT-001, REQ-AGENT-002, REQ-AGENT-006 | Research Analyst, Problem Discovery, and Relevance on their chosen models (ADR 0106, ADR 0111, ADR 0137) |
| Market agents and search | REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-013 | Market Analysis and Competition on the Tavily search tool, sourced figures and verified competitors (ADR 0126, ADR 0129) |
| Startup Generator | REQ-AGENT-005, REQ-AGENT-015 | The concept, the business case, and the validation brief (ADR 0040, ADR 0138) |
| Orchestration | REQ-AGENT-007, REQ-AGENT-009, REQ-AGENT-010, REQ-AGENT-011, REQ-AGENT-014 | The real `CandidateWorkflow` steps, contract-failure handling, structured output and repair, pinned models (ADR 0134) |
| Concurrency | REQ-AGENT-012 | The `ModelLimiter` Durable Object and the concurrency section of the run report (ADR 0135) |
| Recovery | REQ-AGENT-016 | Re-drive of failed and budget-deferred candidate runs (ADR 0136) |
| Evidence and untrusted input | REQ-AGENT-008, REQ-NFR-006 | Evidence rules for every claim, the hard checks and the adversarial set on every agent (ADR 0122) |
| Golden sets and evals | REQ-TEST-002, REQ-TEST-004, REQ-TEST-005 | Contract tests per agent, confirmed golden sets, and evals on pull requests (ADR 0006) |
| Review tool extensions | REQ-REV-009 to REQ-REV-016 | Quotes in context, review insights, golden-set drafts from reviewed output (ADR 0125), verdicts on agent output (ADR 0208), a live judge with daily review cases (ADR 0209), one issue per error pattern (ADR 0210), a weekly pull request with confirmed cases (ADR 0211) |
| Exit | REQ-NFR-008 | The opportunity ID in log lines, and the golden-set run with its cost |

## Out of scope

- The scoring engine, the data API, accounts and the admin API, and the dashboard: phase 4. The admin rerun of a candidate (REQ-AGENT-016 AC4) waits for the admin tools.
- Semantic Scholar enrichment and SPECTER2 embeddings (REQ-DATA-003): `Phase: later`.
- A calibrated budget: the cost target of the overview holds until phase 4 calibrates it (ADR 0023).

## What is already built

The build ran ahead of the gates; the [build plan](build-plan.md) records it per work package. On 2026-12-06:

- WP1 (search tool), WP2 (real orchestration, three pull requests), and WP3 (three agents at their thresholds) are built.
- WP4 has met its exit (ADR 0183 to ADR 0185). The WP5 benchmark round ran on 2026-12-22, and ADR 0192 proposes its model.
- WP6, WP7, WP8, and WP9 are open. WP6 is built on 2026-12-14 up to its benchmark round with `--injection` (ADR 0150).
- The real steps run locally, in preview, and in staging, where the admission cron starts at most 20 candidate runs a day ([ADR 0196](../decisions/0196-daily-candidate-runs-in-staging.md), [design](design.md#rollout)). Production has no candidate runs yet.
