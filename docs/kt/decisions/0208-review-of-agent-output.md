---
title: "0208: The review tool judges the output of the six agents"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-30
related: [REQ-REV-003, REQ-REV-007, REQ-REV-008, REQ-REV-010, REQ-REV-012]
---

# 0208: The review tool judges the output of the six agents

- Decision status: Proposed
- Date: 2026-12-30
- Builds on: [ADR 0116](0116-owner-review-frontend.md), [ADR 0124](0124-review-queue-tags-and-corrections.md), [ADR 0196](0196-daily-candidate-runs-in-staging.md)

## Context

Since 2026-12-27 staging runs the six agents on 20 candidates a day. Their output is what a user reads, but the review tool only takes verdicts on triage decisions and extraction candidates. The live signals of an agent say whether its output was valid and how often it was repaired, not whether it was right. Nobody has reviewed the first outputs.

The tag `why-now-or-alternative-wrong` also has no correction behind it: a candidate correction cannot change those fields.

## Options considered

1. **Widen `output_review.target_kind`.** Rejected: SQLite cannot change a CHECK without rebuilding the table, and migrations only expand (ADR 0028).
2. **A table `agent_output_review` with the same rules.** Chosen.
3. **A structured correction per agent contract**, as candidates have. Rejected for now: six forms for an output that is not yet turned into golden-set entries. A text says enough to act on.

## Decision

- **Target.** The detail shows, under each visible candidate, the newest output of each agent with its evidence. A verdict on it has the kind `agent-output` and is stored in `agent_output_review` (migration 0041), with the agent, model, and prompt version it judges.
- **Correction.** A verdict can say in at most 2,000 characters what the output should have been. The original stays unchanged in `agent_output`, so both can be compared.
- **Tags.** The list `tags-v2` keeps `tags-v1` and adds tags per agent. Every agent has `unsupported-claim` and `too-generic`; the others name the field that is wrong, such as `wrong-competitor`. A tag of another agent is refused.
- **Optional.** An agent output does not count for the reviewed state of a publication or for the daily queue, and `a` never marks one correct. A candidate has six outputs, so counting them would make the queue too long to finish, and approving them unread would make the agreement rate worthless.
- **Finding them.** Browse can list the publications with agent output that has no verdict yet.
- **Why-now and alternative.** A candidate correction can change or remove them. A claim and its quote are set together, as in the extraction contract.

## Consequences

- REQ-REV-012 describes the behaviour. The summary, the insights, and the export show agent output per agent.
- Until a queue picks agent outputs, the owner finds them through Browse. A later pull request adds that queue.
- A rerun writes a new output, which has no verdict; the verdict on the old one stays in the counts of its prompt version.
- Verdicts on agent output do not become golden-set entries yet.
