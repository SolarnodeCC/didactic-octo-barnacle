---
title: Open questions
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-03
---

# Open questions

Questions that block or shape the build. Each has a proposal and the phase by which it must be answered. An answered question becomes an ADR or a change to a KT document, and its row is removed in the same pull request. IDs are never reused.

## Models

| ID | Question | Proposal | Decide before |
|---|---|---|---|
| OQ-036 | Which model runs each model-backed step? | Workers AI models only (ADR 0049). Round one of the [model benchmark plan](test/model-benchmark-plan.md) covers triage and extraction only, two candidates each (ADR 0062 replaced the candidates deprecated on 2026-11-20), three runs per item, as the [run plan](test/benchmark-round-one.md) sets out; pick the cheapest model that meets each step's threshold and record the result in an ADR. Round one (2026-11-10) qualified no candidate ([ADR 0082](decisions/0082-benchmark-round-one-selects-no-model.md)). Round two (2026-11-11) answered triage: `gemma-4-26b-a4b-it` with thinking off, under the pass rule of [ADR 0087](decisions/0087-triage-passes-on-the-decision-with-a-signal-floor.md) ([ADR 0088](decisions/0088-benchmark-round-two-selects-the-triage-model.md), [results](test/benchmark-round-two-results.md)). Round three (2026-11-11) answered extraction: `deepseek-v4.1-flash-1017` on `extraction@4`, 87.2 / 87.2 / 89.7 % ([ADR 0091](decisions/0091-benchmark-round-three-selects-the-extraction-model.md), [results](test/benchmark-round-three-results.md)). Problem Discovery is answered with `gemma-4-26b-a4b-it` with thinking off, on the code checks, the fact judge staying report-only ([ADR 0096](decisions/0096-analysis-round-one-results.md), [ADR 0111](decisions/0111-problem-discovery-settled-on-the-code-checks.md)). Relevance is answered by analysis round five: `deepseek-v4.1-flash-1017` on `relevance@5`, 87.9 / 81.8 / 93.9 % ([ADR 0106](decisions/0106-analysis-round-five-selects-the-relevance-model.md), [results](test/analysis-benchmark-round-five-results.md)), after the label and prompt reviews of [ADR 0099](decisions/0099-research-analyst-and-relevance-label-review.md) to [ADR 0105](decisions/0105-relevance-threshold-aligned-with-the-analysis-agents.md). Research Analyst is answered with `deepseek-v4.1-flash-1017` on `research-analyst@3`, 81.8 / 90.9 / 78.8 % in `evals` ([ADR 0137](decisions/0137-research-analyst-novelty-calibration.md), [results](test/analysis-evals-wp3-results.md)), after the provisional choice on `research-analyst@2` ([ADR 0107](decisions/0107-analysis-round-six-research-analyst-provisional.md)). Market Analysis is answered by the WP4 round (2026-12-17): `deepseek-v4.1-flash-1017` on `market-analysis@1`, 84.8 / 81.8 / 72.7 %; Competition stays open, because neither candidate met its threshold on `competition@1` ([ADR 0183](decisions/0183-wp4-round-selects-the-market-analysis-model.md), [results](test/wp4-benchmark-round-results.md)) nor on `competition@2`, where Gemma was one entry short in one run, 75.8 / 81.8 / 69.7 % ([ADR 0184](decisions/0184-wp4-round-two-on-the-second-prompts.md), [results](test/wp4-benchmark-round-two-results.md)); Competition is then answered: `gemma-4-26b-a4b-it` with thinking off on `competition@4`, 75.8 / 84.8 / 81.8 % ([ADR 0185](decisions/0185-wp4-competition-selects-gemma-on-competition-four.md), [results](test/wp4-competition-rounds-three-and-four-results.md)); Startup Generator is answered by the WP5 round (2026-12-22): `gemma-4-26b-a4b-it` with thinking off on `startup-generator@1`, 81.8 / 84.8 / 84.8 % ([ADR 0188](decisions/0188-wp5-round-selects-the-startup-generator-model.md), [results](test/wp5-benchmark-round-results.md)) | the six analysis agents before phase 3 |

## Ownership

| ID | Question | Proposal | Decide before |
|---|---|---|---|
| OQ-035 | Which hostnames do preview and production use under `wispel.cc`, and does the API or admin area get its own subdomain? | Keep one site per environment on one registrable domain (ADR 0016). Staging is answered: the product is `staging.wispel.cc`, and the API has no separate hostname ([ADR 0182](decisions/0182-staging-product-site.md)). The staging review tool uses `review.wispel.cc` (ADR 0116). Preview and production stay open | before phase 4 launch checklist |

## Answered

| ID | Answer | Record |
|---|---|---|
| OQ-001 | Plain TypeScript agents as Workflow steps; LangGraph and CrewAI dropped | ADR 0003 |
| OQ-002 | Layer-to-service mapping, with Durable Objects added | ADR 0004, ADR 0017 |
| OQ-003 | Category derivation rules, geometric mean of SAM, no uniform penalty for estimates | ADR 0005 |
| OQ-007 | Market figures are sourced through the search tool where possible, else labeled estimates | ADR 0013 |
| OQ-008 | Competitors are verified through the search tool | ADR 0013 |
| OQ-009 | Dashboard on Workers with the OpenNext adapter | ADR 0012 |
| OQ-012 | Narrow pilot scope with a topic map; daily volume is measured in phase 1 | [Ingestion scope](data-sources/ingestion-scope.md) |
| OQ-023 | Global model-call limit in a Durable Object semaphore | ADR 0017 |
| OQ-013 | Provisional phase 2 budget = daily limit × cost per publication × 1.5 (formula replaced by OQ-043), where phase 1 estimates the cost per publication from real data (ADR 0032) and the first model calls of phase 2 replace the estimate; phase 2 does not start without the estimate | REQ-NFR-005 |
| OQ-016 | Thin end-to-end slice first: one publication through every layer with stubbed agents by the end of phase 2 | REQ-PROC-007, [roadmap](roadmap.md) |
| OQ-019 | Single owner `@SolarnodeCC` for the MVP; splitting by role is OQ-034 | [KT README](README.md#ownership) |
| OQ-020 | Benchmark two or three models per agent on the golden set in phase 3; the eval judge uses a different provider than the agent it grades. The judge of the Problem Discovery facts is `claude-haiku-5-5` ([ADR 0093](decisions/0093-analysis-agents-benchmark.md)); three calibrations against the owner stayed below 90 %, so its verdicts are reported only and Problem Discovery is decided on the code checks ([ADR 0095](decisions/0095-fact-judge-not-calibrated.md), [ADR 0110](decisions/0110-fact-judge-round-three-not-calibrated.md), [ADR 0111](decisions/0111-problem-discovery-settled-on-the-code-checks.md)); Market Analysis and Competition need no judge, because their evals use code checks only ([ADR 0129](decisions/0129-market-and-competition-search-in-two-steps.md)); the Startup Generator judge is `claude-haiku-5-5` with a rubric, report-only until calibrated, and code checks decide ([ADR 0138](decisions/0138-startup-generator-evals-on-code-checks.md)) | [AI evals](test/ai-evals.md) |
| OQ-029 | Build the invitation and magic-link flow directly, no authentication library | ADR 0011 |
| OQ-031 | Superseded by OQ-033, which names the benchmark | ADR 0013 |
| OQ-032 | Provisional success targets accepted for phase 1; Precision/Explainability/Time saved/Cost reviewed at end of phase 3; Agreement in phase 4 | [Overview](overview.md) |
| OQ-004 | Live evals run only for branches in this repository, in the `evals` environment with required reviewer approval | ADR 0006 |
| OQ-025 | Thresholds 60 and 60, quadrants Pursue now, Needs technology, Quick win, Monitor, as configuration tuned on the calibration set | REQ-DASH-010 |
| OQ-026 | The MVP brief is a print-ready HTML page; a PDF renderer is a later change | REQ-DASH-009, ADR 0025 |
| OQ-028 | Admins only invite; pending cap of 50 by default; optional allowlist of email domains per environment | REQ-ACC-002 |
| OQ-011 | Default currency EUR and geography EU; global figures allowed when stated | [Market Analysis](agents/market-analysis.md) |
| OQ-027 | Opportunity status and decision note move into phase 4; organization profiles stay later | REQ-DASH-004 |
| OQ-030 | Audit log and sign-in records are kept 6 months, then deleted | [Privacy](architecture/privacy.md) |
| OQ-010 | One organization shares the research corpus in the MVP; user-owned records carry an organization key from the start | ADR 0019, REQ-NFR-018 |
| OQ-022 | Provider tool-use or JSON-schema mode through AI Gateway where available, always validated, mode recorded per agent | REQ-AGENT-010 |
| OQ-024 | Roles are chosen on the invitation and changed by an admin without a deployment | REQ-ACC-002, REQ-ACC-006, REQ-NFR-012 |
| OQ-006 | unpdf in the document-processing Queue consumer, with size and page caps and an abstract fallback | ADR 0009 |
| OQ-018 | Node 24, pnpm workspaces, TypeScript, Zod, Vitest with `@cloudflare/vitest-plugin`, Playwright | ADR 0008 |
| OQ-005 | Build against `bge-base-en-v1.5`; run the ADR 0010 benchmark at the start of phase 2 | ADR 0010, [defaults](architecture/defaults.md) |
| OQ-033 | Tavily is the only search provider, chosen by the owner without a benchmark; Brave is dropped | ADR 0126 (supersedes ADR 0022) |
| OQ-021 | Daily budget = expected daily complete opportunities × measured cost × 1.25, locked before phase 4 scoring | ADR 0023 |
| OQ-037 | Option B of ADR 0036: one analyst sets E3, `validated` needs all four elements at E3, the Startup Generator writes the brief, the label shows on the detail page only | ADR 0040, [evidence levels](evidence-and-readiness.md) |
| OQ-017 | Organization profiles and organization-wide feedback come after the MVP | REQ-DASH-005 |
| OQ-040 | Workers AI models for every pipeline step; Anthropic only as the eval judge; OpenAI not used | ADR 0049 |
| OQ-038 | A burden of a population or sector with no named customer that can act yields no candidate | ADR 0050, REQ-PROC-009 |
| OQ-041 | REQ-TEST-005 is split: triage and extraction golden sets are a phase 2 requirement, the six analysis agents stay in phase 3 | ADR 0060, REQ-TEST-006 |
| OQ-042 | The weekly retraction check looks back 30 days | ADR 0061 |
| OQ-043 | Phase 2 budget is built per cost component: triage, extraction, and embeddings, times 1.5, with the full-text input priced in | ADR 0059, REQ-NFR-005 |
| OQ-015 | One owner reviews every golden-set entry; agents draft and cross-check, and never confirm a label; outside expert review is not planned (ADR 0080) | ADR 0072, ADR 0080, [golden sets](test/golden-sets.md) |
| OQ-034 | Single owner `@SolarnodeCC` accepted for the MVP, confirmed by the owner on 2026-11-10. A review cannot be independent of the author until a second person joins (ADR 0074). The compensating controls are the CI gates with `check-hardening`, CodeQL, and the soak time of the weekly production release. Revisit when anyone else joins | ADR 0074, ADR 0044, [KT README](README.md#ownership) |
| OQ-044 | No outside expert review of the golden sets or the calibration set; the product makes no claim of independent validation | ADR 0080 |
| OQ-045 | A separate Workers AI model judges a small daily sample of live triage and extraction output, report-only, with its own budget line (this question was first numbered OQ-044 as well) | ADR 0081 |
| OQ-014 | Closed as an open question at the owner's request on 2026-11-10. The phase-2 gate questions 1 to 5 of the legal review brief were approved on 2026-11-06. Launch questions 6 to 12 stay obligations, now an item of the launch checklist in operations, and the platform stays abstract-first (ADR 0014) until the question on transient processing of non-redistributable full text is answered | [Legal review brief](legal/review-brief.md), [Operations](operations.md#launch-checklist-planned) |
