---
title: Agent requirements index
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
---

# Agent requirements

Each agent is described in [agents](../../agents/README.md), with the shared rules in [contract conventions](../../agents/contract-conventions.md) and the pipeline in [orchestration](../../architecture/orchestration.md). In every agent requirement, "the contract" means the typed output contract in the agent's document, and "the eval threshold" means the threshold stored with the agent's golden set (see [AI evals](../../test/ai-evals.md)).

Requirement IDs `REQ-AGENT-NNN` are unchanged by the split of the former single file (2026-12-06); only the topic files differ.

- [Analysis agents](analysis-agents.md): REQ-AGENT-001, REQ-AGENT-002, REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-005, REQ-AGENT-006.
- [Orchestration](orchestration.md): REQ-AGENT-007, REQ-AGENT-009, REQ-AGENT-010, REQ-AGENT-011, REQ-AGENT-012, REQ-AGENT-014, REQ-AGENT-016.
- [Evidence and search](evidence-and-search.md): REQ-AGENT-008, REQ-AGENT-013, REQ-AGENT-015.
