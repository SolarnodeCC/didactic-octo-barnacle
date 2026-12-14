---
title: Phase 3 dependencies
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-14
related: [REQ-AGENT-013, REQ-TEST-005]
---

# Phase 3 dependencies

## Gates

Phase 3 starts only when every gate below is closed ([Definition of Ready](../roadmap.md#definition-of-ready-for-a-phase)). WP0, WP1, and WP7 of the [build plan](build-plan.md) may run before then, because the gates need them.

| Gate | State on 2026-12-06 | Owner | Target | Evidence that closes it |
|---|---|---|---|---|
| Phase 2 exit | Open. Done: the staging days 2026-11-28 to 12-05, the measured cost, the eval reruns, the slice, and 26 phase 2 requirements. Open: seven clean staging days after the deploy of ADRs 0139 to 0142, recall at 10 (the corpus needs labels by meaning), and the owner's label review ([exit evidence](../phase-2/exit-evidence.md)) | Lead engineer | 2026-12-14 at the earliest: seven days after the deploy | The [phase 2 exit evidence](../phase-2/exit-evidence.md) complete, and the phase 2 requirements `done` |
| OQ-033: search provider | Closed: Tavily, without a benchmark (ADR 0126) | `@SolarnodeCC` | closed 2026-11-28 | ADR 0126 |
| OQ-036: models for the remaining agents | Answered for Relevance (ADR 0106), Problem Discovery (ADR 0111), and Research Analyst (ADR 0137). Market Analysis, Competition, and Startup Generator run on DeepSeek provisionally (ADR 0134) until their benchmark rounds, which wait for the owner's label review | AI engineering lead | one week after the label review | Benchmark ADRs on the golden sets |
| OQ-020: judges | Closed: Problem Discovery and Startup Generator have report-only judges and pass on code checks (ADR 0111, ADR 0138); Market Analysis and Competition have no judge (ADR 0129) | AI engineering lead | closed 2026-12-05 | ADR 0111, ADR 0129, ADR 0138 |
| Golden sets and thresholds | All six sets and thresholds are written. Research Analyst, Problem Discovery, and Relevance are confirmed (ADR 0099, ADR 0108); Market Analysis, Competition (ADR 0129, ADR 0130), and Startup Generator (ADR 0138), drafted by Claude, were confirmed by the owner on 2026-12-14 without changes | `@SolarnodeCC` | 2026-12-11 | Entries confirmed by the owner, with thresholds written before the first run (REQ-TEST-005) |
| Requirement and agent documents approved | The agent requirements are split by topic (2026-12-06); the six analysis agent documents and the phase 3 plan files are re-reviewed against ADRs 0093 to 0138 in WP0 | Product owner | 2026-12-09 | WP0: the plan and agent documents `approved` |
| Cost target | At most EUR 2 per complete opportunity until the calibrated budget ([overview](../overview.md#success-measures), ADR 0023). Phase 2 measured EUR 0.0073 per candidate ([ingestion scope](../data-sources/ingestion-scope.md#measured-cost-in-phase-2)); the six agents are not measured yet | Lead engineer | the WP9 run | The measured phase 2 cost and the WP9 run |

The targets are proposals for the owner to confirm; a target that slips is changed in this table with the reason.

## Order of the work packages

```mermaid
flowchart TD
  WP0[WP0 Readiness] --> G{Phase 3 gates}
  WP1[WP1 Search tool on Tavily] --> G
  WP7[WP7 Golden sets and evals in PRs] --> G
  G --> WP2[WP2 Real orchestration]
  G --> WP3[WP3 Research Analyst, Problem Discovery, Relevance]
  G --> WP6[WP6 Evidence and untrusted input]
  G --> WP8[WP8 Review tool extensions]
  WP1 --> WP4[WP4 Market Analysis and Competition]
  WP3 --> WP4
  WP4 --> WP5[WP5 Startup Generator]
  WP2 --> WP9[WP9 Exit]
  WP5 --> WP9
  WP6 --> WP9
  WP8 --> WP9
```

- WP4 needs the Research Analyst and Problem Discovery output of WP3 as its input, and the search tool of WP1.
- WP2 and WP3 can run in parallel: WP2 works on stubbed models, and WP3 on the golden sets.
