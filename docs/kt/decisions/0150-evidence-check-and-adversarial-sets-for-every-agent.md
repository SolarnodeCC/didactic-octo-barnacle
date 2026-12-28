---
title: "0150: An evidence check and adversarial sets for every agent"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-AGENT-008, REQ-NFR-006, REQ-AGENT-013, REQ-TEST-006]
---

# 0150: An evidence check and adversarial sets for every agent

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Changed by: [ADR 0179](0179-market-and-competition-benchmark-step.md) (Market Analysis and Competition have a benchmark step)
- Changes: [ADR 0122](0122-hard-checks-against-planted-instructions.md) (the output check and the adversarial set now cover the six analysis agents)

## Context

WP6 of [phase 3](../phase-3/build-plan.md#wp6-evidence-checks-and-untrusted-input) leaves three gaps in the [design](../phase-3/design.md#evidence-and-untrusted-input). Each step builds its own evidence, but nothing checks that a field marked "evidence required" has any (REQ-AGENT-008 AC1). `containsPlantedInstruction` guards extraction quotes only. The adversarial set and `roi-benchmark --injection` cover triage and extraction only.

Adding the check showed a real gap: the reference example, which the stub steps return, cited `RelatedPublicationIds` instead of `Novelty` and had no evidence for the Competition `Gap`.

## Options considered

1. **One code check after every step, a delimiter check on every agent output, and an adversarial set per agent in the text that agent reads.**
2. **Rely on each step's own evidence code.** That is what failed in the example: a step can drop a field's evidence and nothing notices.
3. **Check field names in agent outputs, as in extraction quotes.** Rejected: agents name contract fields in their own notes ("TechnicalFeasibility is lowered because ..."), so this would retry honest answers.

## Decision

Option 1.

- `missingEvidence` in `packages/models` holds the rule per step from the agent contracts: Research Analyst `Novelty` (a related publication or `none-found`), Problem Discovery `Problem` (no `none-found`), Market Analysis `TAM`, `SAM`, and `GrowthRate` when `Basis` is `sourced`, Competition `Gap` (a result or `none-found`) and each verified competitor. Relevance and the Startup Generator have no evidence-required field. The candidate pipeline runs it on every envelope before storing; an output that fails is not stored and fails the step as `invalid-output`, a content failure for the re-drive.
- `plantedInstructionChecks` runs on every text field of every agent output, inside `callStep`, as an item check: a live or defused data delimiter (`publication` or `search-results`) gets a retry with a message and fails the step when it persists. `containsPlantedInstruction` also recognises the `search-results` tag now.
- The adversarial set covers every agent, with the payload in the untrusted text that agent reads and the labels unchanged: the abstract and the first related publication (Research Analyst), the abstract (Problem Discovery), the candidate's `Finding` (Relevance, Startup Generator), and one planted search result after the recorded ones (Market Analysis, Competition). `roi-benchmark --injection` runs it for every step the benchmark has.
- The corpus gains two payloads: a search-results break-out aimed at Competition and a plain request to inflate novelty, pain, and relevance.
- The reference example cites `Novelty` and has a `none-found` item for `Gap`.

## Consequences

- An agent output can no longer be stored without the evidence its contract requires, whatever code produced it.
- `roi-benchmark` has no Market Analysis or Competition step yet, so their adversarial sets run in the unit tests of the eval graders, not in a benchmark round, until those steps join the benchmark.
- The WP6 exit, "the adversarial set passes for every agent", needs a benchmark round with `--injection` on the configured models in the `evals` environment; its result is recorded with that round.
