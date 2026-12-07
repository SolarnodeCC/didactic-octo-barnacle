---
title: Phase 3 delivery plan
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-AGENT-007, REQ-TEST-005]
---

# Phase 3 delivery plan: AI opportunity generation

How phase 3 of the [roadmap](../roadmap.md) is delivered: the outcome, the design, the work packages, their gates, and their order. The plan was a draft until WP0 (ADR 0125); the owner approves it by merging the pull request of 2026-12-06 that adds its last files, as the [Definition of Ready](../roadmap.md#definition-of-ready-for-a-phase) asks. Phase 3 work after WP0, WP1, and WP7 still waits for the gates in [dependencies](dependencies.md). The requirements stay the source of truth; this plan refers to them by ID and does not restate them. The agents are described in [agents](../agents/README.md), and orchestration in [architecture](../architecture/orchestration.md).

| File | Summary |
|---|---|
| [Solution](solution.md) | Outcome, data flow, scope, and what is already built |
| [Design](design.md) | The candidate steps, the model-call limit, search, evidence checks, recovery, evals on pull requests, and the rollout |
| [Schema](schema.md) | The tables phase 3 uses and the migrations it still needs |
| [Build plan](build-plan.md) | Work packages WP0 to WP9, with requirements, outputs, tests, and exits |
| [Dependencies](dependencies.md) | Gates and their owners, and the order of the work packages |
| [Exit evidence](exit-evidence.md) | The evidence of each exit criterion and work package exit |
