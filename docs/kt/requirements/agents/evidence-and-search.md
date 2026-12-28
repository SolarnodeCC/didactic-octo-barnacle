---
title: Evidence and search requirements
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-14
---

# Evidence and search requirements

Evidence for claims, the search tool, and the validation brief. The conventions of the [index](README.md) apply.

### REQ-AGENT-008: Evidence for claims

Agent claims can be traced to a source.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: overview principle Reliability, ADR 0150
- Acceptance criteria:
  1. Every field marked "evidence required" in a contract has at least one evidence item. An item of kind `none-found` records that a search or comparison found nothing; it satisfies the requirement only for the fields whose contract allows it. The pipeline checks this in code on every agent output before storing it (`missingEvidence`, ADR 0150).
  2. An evidence quote from the publication is checked to occur in the publication text the agent received, after both are normalised as in [contract conventions](../../agents/contract-conventions.md) (ADR 0064); an output with a quote that does not occur is rejected. The stored quote is the exact span of the source text that matched.
  3. External sources are stored as URLs with the date they were retrieved.
- Verification: contract test and eval

### REQ-AGENT-013: Search tool for Market Analysis and Competition

Market Analysis and Competition can search the web for sources, under bounds and as untrusted input.

- Phase: 3
- Priority: must
- Status: done
- Source: ADR 0013, ADR 0126, ADR 0129, ADR 0201
- Depends on: REQ-AGENT-003, REQ-AGENT-004, REQ-NFR-006, REQ-NFR-005
- Acceptance criteria:
  1. Only these two agents have the tool. It returns titles, URLs, and snippets through a Worker; the model never calls the search provider directly.
  2. A step makes at most the configured number of tool calls and then answers in the contract. Search calls are recorded as model calls and count toward the daily budget (REQ-NFR-011, REQ-NFR-005).
  3. Tool results are delimited as untrusted data. Fixtures with injected instructions in a search result do not change the output beyond the contract (REQ-NFR-006).
  4. A competitor is `Verified: true` only when a result supports it. A figure is `Basis: sourced` only when it cites a result as `external-url` evidence with the retrieval date.
  5. Eval and contract tests use recorded search results and make no live search calls (REQ-TEST-003).
  6. A competitor's `Url` is stored only when it is in the search results. Any other address is replaced, without a retry, by the address of the cited result when both are on the same site, and by null otherwise (ADR 0201).
- Verification: contract tests with recorded tool results and injection fixtures, and eval

### REQ-AGENT-015: Validation brief

The Startup Generator writes a validation brief for each opportunity (ADR 0040).

- Phase: 3
- Priority: should
- Status: in-progress
- Source: ADR 0036 option B, ADR 0040, ADR 0138, and [evidence levels](../../evidence-and-readiness.md)
- Depends on: REQ-AGENT-005
- Acceptance criteria:
  1. The Startup Generator contract holds a `ValidationBrief` with one entry for each of problem, customer, market, reason to win, and why now. Each entry has a `KillQuestion` and a `StopCriterion`.
  2. The brief is generated text with no evidence. It is labeled as such, is not scored, and is not read by any score category or by the readiness label (REQ-SCORE-008).
  3. A brief entry for an element is consistent with the Problem Discovery, Market Analysis, Competition, and Relevance outputs it was given.
  4. No new agent or pipeline step is added; the brief is part of the Startup Generator call (REQ-AGENT-007).
  5. The golden set for the Startup Generator holds a rubric for the kill question and the stop criterion, graded by a model judge (REQ-TEST-005).
- Verification: contract test and eval
