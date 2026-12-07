---
title: Analysis agent requirements
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
---

# Analysis agent requirements

The six agents that read a candidate and its publication. The conventions of the [index](README.md) apply.

### REQ-AGENT-001: Research Analyst Agent

Analyzes a publication for novelty, industry, technology, and confidence.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: README Multi-Agent Framework
- Depends on: REQ-PROC-003, REQ-PROC-004
- Acceptance criteria:
  1. The output matches the contract, including Novelty, Industry, Technology, and Confidence.
  2. Novelty is judged against the nearest publications from semantic search, which are listed in the output.
  3. The agent meets its eval threshold on the golden set.
- Verification: contract test and eval

### REQ-AGENT-002: Problem Discovery Agent

Identifies the problem, customer, and pain level behind a candidate opportunity.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: README Multi-Agent Framework
- Depends on: REQ-AGENT-001, REQ-PROC-004
- Acceptance criteria:
  1. The output matches the contract, including Problem, Customer, and PainLevel.
  2. PainLevel follows the rubric in the agent document.
  3. The agent meets its eval threshold on the golden set.
- Verification: contract test and eval

### REQ-AGENT-003: Market Analysis Agent

Estimates market size and growth for an opportunity.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: README Multi-Agent Framework and roadmap phase 3 (Market Analyzer), ADR 0129
- Depends on: REQ-AGENT-002
- Acceptance criteria:
  1. The output matches the contract, including TAM, SAM, and GrowthRate as ranges with currency, year, geography, and basis.
  2. A figure without a source is marked as an estimate. A figure with `Basis: sourced` cites a search result as `external-url` evidence (REQ-AGENT-013).
  3. The agent meets its eval threshold on the golden set.
- Verification: contract test and eval

### REQ-AGENT-004: Competition Agent

Finds competitors and assesses the gap, saturation, and differentiation of an opportunity.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: README Multi-Agent Framework and roadmap phase 3 (Competitor Scanner), ADR 0129
- Depends on: REQ-AGENT-002
- Acceptance criteria:
  1. The output matches the contract, including Competitors, Saturation, Gap, GapStrength, and Differentiation.
  2. Each competitor states whether it was verified against an external source; `Verified: true` requires a search result (REQ-AGENT-013).
  3. The agent meets its eval threshold on the golden set.
- Verification: contract test and eval

### REQ-AGENT-005: Startup Generator Agent

Generates a startup concept and a short business case for an opportunity.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: README Multi-Agent Framework, roadmap phase 3 (Startup Generator), Core Workflow (Business Case Creation), and ADR 0138
- Depends on: REQ-AGENT-002, REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-006
- Acceptance criteria:
  1. The output matches the contract, including StartupName, BusinessModel, Pricing, USP, NextSteps, and BusinessCase.
  2. NextSteps holds three to five concrete actions and reflects Relevance constraints and effort when present.
  3. The agent meets its eval threshold on the golden set.
- Verification: contract test and eval

### REQ-AGENT-006: Relevance Agent

Scores strategic relevance for the eight target industries, technical feasibility, and implementation effort.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: README Multi-Agent Framework
- Depends on: REQ-AGENT-001, REQ-AGENT-002
- Acceptance criteria:
  1. The output matches the contract, including StrategicRelevanceScore, IndustryFit for all eight target industries, TechnicalFeasibility, and ImplementationEffort.
  2. The agent meets its eval threshold on the golden set.
- Verification: contract test and eval
