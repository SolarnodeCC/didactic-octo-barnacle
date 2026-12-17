---
title: Agents index
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
---

# Multi-agent framework

The multi-agent engine runs agents as plain TypeScript steps inside Cloudflare Workflows with Workers AI models called through AI Gateway (ADR 0003, ADR 0049). Each agent has one responsibility, receives fixed inputs, and returns a typed output contract. How the agents are chained is described in [orchestration](../architecture/orchestration.md).

- [Contract conventions](contract-conventions.md): type notation, the envelope every output carries, evidence, and failure rules that apply to all agents.

| Agent | Document | Requirement | Feeds score category |
|---|---|---|---|
| Research Analyst | [research-analyst.md](research-analyst.md) | REQ-AGENT-001 | Scientific Novelty |
| Problem Discovery | [problem-discovery.md](problem-discovery.md) | REQ-AGENT-002 | Market Potential (pain level) |
| Market Analysis | [market-analysis.md](market-analysis.md) | REQ-AGENT-003 | Market Potential |
| Competition | [competition.md](competition.md) | REQ-AGENT-004 | Competitive Gap |
| Startup Generator | [startup-generator.md](startup-generator.md) | REQ-AGENT-005 | none (concept and business case) |
| Relevance | [relevance.md](relevance.md) | REQ-AGENT-006 | Strategic Relevance, Technical Feasibility |

Triage (REQ-PROC-006) and opportunity extraction (REQ-PROC-004) are model-backed steps before the agents. They follow the same contract conventions; the extraction output contract is in [opportunity-extraction.md](opportunity-extraction.md). How it sits in the pipeline is in [orchestration](../architecture/orchestration.md).

| Step | Document | Requirement | Feeds score category |
|---|---|---|---|
| Triage | [triage.md](triage.md) | REQ-PROC-005, REQ-PROC-006 | none (admits publications) |
| Opportunity extraction | [opportunity-extraction.md](opportunity-extraction.md) | REQ-PROC-004 | none (produces candidates) |

## Every agent document holds

1. **Responsible for**: what the agent decides, and what it leaves to other agents.
2. **Inputs**: the fields it receives. Nothing else is passed in.
3. **Output contract**: fields, types, ranges, and which fields need evidence.
4. **Rules**: rubrics and constraints the output must follow.
5. **Evals**: what the golden set checks for this agent.

## Models, prompts, and thresholds

The configured model of each step is in [defaults](../architecture/defaults.md) and `ProcessingConfig` (`apps/pipeline/src/processing-config.ts`); the threshold is stored with the golden set (REQ-TEST-005). An eval run fails below the minimum minus the tolerance ([golden sets](../test/golden-sets.md)). State on 2026-12-06:

| Step | Model | Prompt | Threshold (minimum, tolerance) | State |
|---|---|---|---|---|
| Triage | `@cf/google/gemma-4-26b-a4b-it`, thinking off | `triage@2` | 0.85, 0.05 (`agents/extraction/evals/triage.threshold.json`) | chosen (ADR 0088) |
| Opportunity extraction | `@cf/deepseek-ai/deepseek-v4.1-flash-1017` | `extraction@4` | 0.85, 0.05 (`agents/extraction/evals/extraction.threshold.json`) | chosen (ADR 0091) |
| Research Analyst | `@cf/deepseek-ai/deepseek-v4.1-flash-1017` | `research-analyst@3` | 0.75, 0.05 (`agents/analysis/evals/research-analyst.threshold.json`) | chosen (ADR 0137) |
| Problem Discovery | `@cf/google/gemma-4-26b-a4b-it`, thinking off | `problem-discovery@1` | 0.75, 0.05 (`agents/analysis/evals/problem-discovery.threshold.json`) | chosen (ADR 0111); fact judge report-only |
| Relevance | `@cf/deepseek-ai/deepseek-v4.1-flash-1017` | `relevance@5` | 0.75, 0.05 (`agents/analysis/evals/relevance.threshold.json`) | chosen (ADR 0106) |
| Market Analysis | `@cf/deepseek-ai/deepseek-v4.1-flash-1017` | `search-queries@1`, `market-analysis@2` | 0.75, 0.05 (`agents/market/evals/market-analysis.threshold.json`) | chosen (ADR 0180); no judge (ADR 0129) |
| Competition | `@cf/google/gemma-4-26b-a4b-it`, thinking off | `search-queries@1`, `competition@2` | 0.75, 0.05 (`agents/market/evals/competition.threshold.json`) | provisional: no candidate met the threshold in either WP4 round (ADR 0180, ADR 0181); no judge (ADR 0129) |
| Startup Generator | `@cf/deepseek-ai/deepseek-v4.1-flash-1017` | `startup-generator@1` | 0.70, 0.05 (`agents/startup/evals/startup-generator.threshold.json`) | provisional until the WP5 round; judge report-only (ADR 0138) |
